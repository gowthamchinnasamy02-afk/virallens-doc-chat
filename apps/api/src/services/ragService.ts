import crypto from 'node:crypto';
import type {
  ChatMessageDTO,
  ChatSessionDTO,
  CitationDTO,
  GroundingConfidence,
} from '@virallens/shared';
import type { AppDatabase } from '../db/database.js';
import { HttpError } from '../errors.js';
import { RetrievalService } from './retrievalService.js';
import { LlmService, type ChatTurn } from './llmService.js';

interface SessionRow {
  id: string;
  user_id: string;
  title: string;
  document_ids_json: string;
  created_at: string;
  updated_at: string;
}

interface MessageRow {
  id: string;
  session_id: string;
  user_id: string;
  role: 'user' | 'assistant';
  content: string;
  abstained: number;
  confidence: GroundingConfidence | null;
  provider_used: string | null;
  citations_json: string;
  weak_matches_json: string;
  created_at: string;
}

function toSessionDTO(row: SessionRow): ChatSessionDTO {
  return {
    id: row.id,
    title: row.title,
    documentIds: JSON.parse(row.document_ids_json) as string[],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toMessageDTO(row: MessageRow): ChatMessageDTO {
  return {
    id: row.id,
    sessionId: row.session_id,
    role: row.role,
    content: row.content,
    abstained: Boolean(row.abstained),
    confidence: row.confidence,
    providerUsed: row.provider_used,
    citations: JSON.parse(row.citations_json) as CitationDTO[],
    weakMatches: JSON.parse(row.weak_matches_json) as CitationDTO[],
    createdAt: row.created_at,
  };
}

export class RagService {
  constructor(
    private readonly database: AppDatabase,
    private readonly retrievalService: RetrievalService,
    private readonly llmService: LlmService,
  ) {}

  public listSessions(userId: string): ChatSessionDTO[] {
    const rows = this.database.db
      .prepare('SELECT * FROM chat_sessions WHERE user_id = ? ORDER BY updated_at DESC')
      .all(userId) as unknown as SessionRow[];
    return rows.map(toSessionDTO);
  }

  public getSessionMessages(userId: string, sessionId: string): ChatMessageDTO[] {
    const session = this.database.db
      .prepare('SELECT id FROM chat_sessions WHERE id = ? AND user_id = ?')
      .get(sessionId, userId);
    if (!session) {
      throw new HttpError(404, 'Chat session not found.', 'SESSION_NOT_FOUND');
    }

    const rows = this.database.db
      .prepare('SELECT * FROM chat_messages WHERE session_id = ? AND user_id = ? ORDER BY created_at ASC')
      .all(sessionId, userId) as unknown as MessageRow[];
    return rows.map(toMessageDTO);
  }

  public deleteSession(userId: string, sessionId: string): void {
    const res = this.database.db
      .prepare('DELETE FROM chat_sessions WHERE id = ? AND user_id = ?')
      .run(sessionId, userId);
    if (res.changes === 0) {
      throw new HttpError(404, 'Chat session not found.', 'SESSION_NOT_FOUND');
    }
  }

  public async answerQuestion(params: {
    userId: string;
    question: string;
    sessionId?: string;
    documentIds?: string[];
    onMeta?: (meta: {
      sessionId: string;
      citations: CitationDTO[];
      weakMatches: CitationDTO[];
      providerUsed: string;
    }) => void;
    onToken?: (token: string) => void;
  }): Promise<{ session: ChatSessionDTO; userMessage: ChatMessageDTO; assistantMessage: ChatMessageDTO }> {
    const now = new Date().toISOString();

    // Create or verify chat session ownership
    let sessionId = params.sessionId;
    let sessionRow: SessionRow | undefined;

    if (sessionId) {
      sessionRow = this.database.db
        .prepare('SELECT * FROM chat_sessions WHERE id = ? AND user_id = ?')
        .get(sessionId, params.userId) as SessionRow | undefined;
      if (!sessionRow) {
        throw new HttpError(404, 'Chat session not found.', 'SESSION_NOT_FOUND');
      }
    } else {
      sessionId = crypto.randomUUID();
      const title =
        params.question.length > 52 ? `${params.question.slice(0, 49)}…` : params.question;
      this.database.db
        .prepare(
          'INSERT INTO chat_sessions (id, user_id, title, document_ids_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run(
          sessionId,
          params.userId,
          title,
          JSON.stringify(params.documentIds ?? []),
          now,
          now,
        );
      sessionRow = this.database.db
        .prepare('SELECT * FROM chat_sessions WHERE id = ? AND user_id = ?')
        .get(sessionId, params.userId) as unknown as SessionRow;
    }

    // Fetch short conversation history before inserting current prompt
    const prevRows = this.database.db
      .prepare(
        'SELECT role, content FROM chat_messages WHERE session_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 6',
      )
      .all(sessionId, params.userId) as Array<{ role: 'user' | 'assistant'; content: string }>;
    const history: ChatTurn[] = prevRows.reverse();

    // Save user message
    const userMsgId = crypto.randomUUID();
    this.database.db
      .prepare(
        `
        INSERT INTO chat_messages (
          id, session_id, user_id, role, content, abstained, confidence,
          provider_used, citations_json, weak_matches_json, created_at
        ) VALUES (?, ?, ?, 'user', ?, 0, NULL, NULL, '[]', '[]', ?)
        `,
      )
      .run(userMsgId, sessionId, params.userId, params.question, now);

    // Check if user has any active documents at all
    const activeDocCount = (
      this.database.db
        .prepare('SELECT COUNT(*) AS cnt FROM document_versions WHERE user_id = ? AND is_active = 1')
        .get(params.userId) as { cnt: number }
    ).cnt;

    const providerLabel = this.llmService.getProviderLabel();

    let assistantText = '';
    let abstained = false;
    let confidence: GroundingConfidence = 'high';
    let finalCitations: CitationDTO[] = [];
    let weakMatches: CitationDTO[] = [];
    let providerUsed = providerLabel;

    if (activeDocCount === 0) {
      abstained = true;
      confidence = 'abstained';
      assistantText =
        'You do not have any uploaded documents yet. Upload a PDF, DOCX, CSV, Markdown, or text file first, and I will answer strictly from its contents.';
      params.onMeta?.({ sessionId, citations: [], weakMatches: [], providerUsed });
      params.onToken?.(assistantText);
    } else {
      const retrieval = await this.retrievalService.retrieve({
        userId: params.userId,
        question: params.question,
        documentIds: params.documentIds,
        topK: 6,
      });

      if (!retrieval.hasSufficientEvidence) {
        abstained = true;
        confidence = 'abstained';
        weakMatches = retrieval.weakMatches;
        assistantText =
          'I could not find reliable supporting evidence in your active documents to answer that question. Because guessing is unsafe, I am abstaining rather than fabricating an answer.';
        params.onMeta?.({
          sessionId,
          citations: [],
          weakMatches,
          providerUsed,
        });
        params.onToken?.(assistantText);
      } else {
        params.onMeta?.({
          sessionId,
          citations: retrieval.hits,
          weakMatches: [],
          providerUsed,
        });

        const llmRes = await this.llmService.answerWithContext({
          question: params.question,
          citations: retrieval.hits,
          history,
          onToken: params.onToken,
        });

        providerUsed = llmRes.providerUsed;

        if (llmRes.abstained) {
          abstained = true;
          confidence = 'abstained';
          assistantText = llmRes.text.replace(/^INSUFFICIENT_EVIDENCE:\s*/i, '').trim() ||
            'I could not find sufficient evidence in the retrieved document passages to answer that reliably.';
          weakMatches = retrieval.hits.slice(0, 2);
          finalCitations = [];
        } else {
          abstained = false;
          // Verify citations referenced in the generated text (e.g., [S1], [S2])
          const referencedIndices = new Set<number>();
          for (const match of llmRes.text.matchAll(/\[S(\d+)\]/g)) {
            const idx = Number(match[1]);
            if (Number.isInteger(idx)) referencedIndices.add(idx);
          }

          const validHitMap = new Map(retrieval.hits.map((h) => [h.index, h]));
          // Strip hallucinated citation tags that don't exist in retrieved hits
          assistantText = llmRes.text.replace(/\[S(\d+)\]/g, (full, numStr: string) => {
            const num = Number(numStr);
            return validHitMap.has(num) ? full : '';
          });

          const citedHits = retrieval.hits.filter((h) => referencedIndices.has(h.index));
          finalCitations = citedHits.length > 0 ? citedHits : retrieval.hits.slice(0, 3);
          confidence =
            citedHits.length > 0 && retrieval.topCombinedScore >= 0.45 ? 'high' : 'medium';
        }
      }
    }

    const assistantTime = new Date().toISOString();
    const assistantMsgId = crypto.randomUUID();
    this.database.db
      .prepare(
        `
        INSERT INTO chat_messages (
          id, session_id, user_id, role, content, abstained, confidence,
          provider_used, citations_json, weak_matches_json, created_at
        ) VALUES (?, ?, ?, 'assistant', ?, ?, ?, ?, ?, ?, ?)
        `,
      )
      .run(
        assistantMsgId,
        sessionId,
        params.userId,
        assistantText,
        abstained ? 1 : 0,
        confidence,
        providerUsed,
        JSON.stringify(finalCitations),
        JSON.stringify(weakMatches),
        assistantTime,
      );

    this.database.db
      .prepare('UPDATE chat_sessions SET updated_at = ? WHERE id = ? AND user_id = ?')
      .run(assistantTime, sessionId, params.userId);

    const updatedSession = this.database.db
      .prepare('SELECT * FROM chat_sessions WHERE id = ? AND user_id = ?')
      .get(sessionId, params.userId) as unknown as SessionRow;

    const userMsgRow = this.database.db
      .prepare('SELECT * FROM chat_messages WHERE id = ?')
      .get(userMsgId) as unknown as MessageRow;
    const assistantMsgRow = this.database.db
      .prepare('SELECT * FROM chat_messages WHERE id = ?')
      .get(assistantMsgId) as unknown as MessageRow;

    return {
      session: toSessionDTO(updatedSession),
      userMessage: toMessageDTO(userMsgRow),
      assistantMessage: toMessageDTO(assistantMsgRow),
    };
  }
}
