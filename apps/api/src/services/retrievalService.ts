import type { CitationDTO } from '@virallens/shared';
import type { AppDatabase } from '../db/database.js';
import {
  cosineSimilarity,
  embedLocalText,
  EmbeddingService,
  tokenizeForSearch,
} from './embeddingService.js';

interface ActiveChunkRow {
  chunk_id: string;
  document_id: string;
  document_title: string;
  version_id: string;
  version_number: number;
  chunk_index: number;
  page_start: number;
  page_end: number;
  section_heading: string | null;
  has_table: number;
  content: string;
  embedding_json: string;
  embedding_provider: string;
}

export interface RetrievalOutcome {
  hits: CitationDTO[];
  weakMatches: CitationDTO[];
  hasSufficientEvidence: boolean;
  topCombinedScore: number;
}

function buildSnippet(content: string, queryTokens: string[], maxLen = 320): string {
  const clean = content.replace(/^\[Section:[^\]]+\]\n?/, '').trim();
  if (clean.length <= maxLen) return clean;

  // Prefer starting near the first matching query token (outside table headers if possible)
  const lower = clean.toLowerCase();
  let bestPos = 0;
  for (const tok of queryTokens) {
    const idx = lower.indexOf(tok.toLowerCase());
    if (idx !== -1) {
      bestPos = Math.max(0, idx - 60);
      break;
    }
  }

  // If chunk contains a table, keep the table header visible when snipping
  if (clean.includes('\n| ---')) {
    return `${clean.slice(0, maxLen).trim()}…`;
  }

  const start = bestPos > 0 ? clean.indexOf(' ', bestPos) + 1 || bestPos : 0;
  const slice = clean.slice(start, start + maxLen).trim();
  return `${start > 0 ? '…' : ''}${slice}${start + maxLen < clean.length ? '…' : ''}`;
}

function computeLexicalOverlap(
  content: string,
  queryTokens: string[],
): { score: number; matchedCount: number } {
  if (queryTokens.length === 0) return { score: 0, matchedCount: 0 };
  const lower = content.toLowerCase();
  let matched = 0;
  let strongMatches = 0;
  for (const tok of queryTokens) {
    if (lower.includes(tok)) {
      matched++;
      if (/\d/.test(tok) || tok.length >= 5) {
        strongMatches++;
      }
    }
  }
  const ratio = matched / queryTokens.length;
  const strongBonus = Math.min(0.2, strongMatches * 0.06);
  return { score: Math.min(1, ratio + strongBonus), matchedCount: matched };
}

export class RetrievalService {
  constructor(
    private readonly database: AppDatabase,
    private readonly embeddingService: EmbeddingService,
  ) {}

  public async retrieve(params: {
    userId: string;
    question: string;
    documentIds?: string[];
    topK?: number;
  }): Promise<RetrievalOutcome> {
    const topK = params.topK ?? 6;
    const docFilter =
      params.documentIds && params.documentIds.length > 0 ? new Set(params.documentIds) : null;

    // STRICT TENANT + ACTIVE VERSION ISOLATION:
    // Only chunks belonging to `user_id` and active (`is_active = 1`) versions can ever be loaded.
    const rows = this.database.db
      .prepare(
        `
        SELECT
          c.id AS chunk_id,
          c.document_id,
          d.title AS document_title,
          c.version_id,
          dv.version_number,
          c.chunk_index,
          c.page_start,
          c.page_end,
          c.section_heading,
          c.has_table,
          c.content,
          c.embedding_json,
          c.embedding_provider
        FROM chunks c
        JOIN document_versions dv ON dv.id = c.version_id
        JOIN documents d ON d.id = c.document_id
        WHERE c.user_id = ?
          AND dv.user_id = ?
          AND d.user_id = ?
          AND dv.is_active = 1
        ORDER BY d.updated_at DESC, c.chunk_index ASC
        `,
      )
      .all(params.userId, params.userId, params.userId) as unknown as ActiveChunkRow[];

    const candidateRows = docFilter ? rows.filter((r) => docFilter.has(r.document_id)) : rows;
    if (candidateRows.length === 0) {
      return {
        hits: [],
        weakMatches: [],
        hasSufficientEvidence: false,
        topCombinedScore: 0,
      };
    }

    const queryTokens = tokenizeForSearch(params.question);

    // 1. FTS5 BM25 lexical search (also strictly filtered by user_id and active version IDs)
    const ftsRankMap = new Map<string, number>();
    if (queryTokens.length > 0) {
      const ftsQuery = queryTokens
        .slice(0, 12)
        .map((t) => `"${t.replace(/"/g, '')}"`)
        .join(' OR ');
      try {
        const ftsRows = this.database.db
          .prepare(
            `
            SELECT f.chunk_id, bm25(chunks_fts) AS rank
            FROM chunks_fts f
            JOIN document_versions dv ON dv.id = f.version_id
            WHERE f.user_id = ?
              AND dv.user_id = ?
              AND dv.is_active = 1
              AND chunks_fts MATCH ?
            ORDER BY rank ASC
            LIMIT 40
            `,
          )
          .all(params.userId, params.userId, ftsQuery) as Array<{
          chunk_id: string;
          rank: number;
        }>;

        ftsRows.forEach((r, idx) => {
          ftsRankMap.set(r.chunk_id, idx + 1);
        });
      } catch {
        // Ignore malformed FTS query syntax; fallback to lexical overlap + vector similarity
      }
    }

    // 2. Dense vector similarity (aligned by chunk embedding_provider)
    const providersInSet = new Set(candidateRows.map((r) => r.embedding_provider));
    const queryEmbeddingsByProvider = new Map<string, number[]>();
    for (const providerKey of providersInSet) {
      if (providerKey === 'local:v1') {
        queryEmbeddingsByProvider.set(providerKey, embedLocalText(params.question));
      } else {
        const res = await this.embeddingService.embedTexts([params.question], providerKey);
        queryEmbeddingsByProvider.set(res.providerKey, res.vectors[0] ?? []);
      }
    }
    const localQueryVec = embedLocalText(params.question);

    interface ScoredCandidate {
      row: ActiveChunkRow;
      cosine: number;
      lexical: number;
      matchedCount: number;
      ftsRank: number | null;
      combinedScore: number;
    }

    const scored: ScoredCandidate[] = candidateRows.map((row) => {
      let cosine = 0;
      const qVec = queryEmbeddingsByProvider.get(row.embedding_provider);
      if (qVec && qVec.length > 0) {
        try {
          const chunkVec = JSON.parse(row.embedding_json) as number[];
          cosine = cosineSimilarity(qVec, chunkVec);
        } catch {
          cosine = 0;
        }
      } else if (row.embedding_provider === 'local:v1') {
        cosine = cosineSimilarity(localQueryVec, embedLocalText(row.content));
      }

      const lex = computeLexicalOverlap(row.content, queryTokens);
      const ftsRank = ftsRankMap.get(row.chunk_id) ?? null;

      return {
        row,
        cosine: Math.max(0, cosine),
        lexical: lex.score,
        matchedCount: lex.matchedCount,
        ftsRank,
        combinedScore: 0,
      };
    });

    // Rank by cosine similarity for RRF fusion
    const byCosine = [...scored].sort((a, b) => b.cosine - a.cosine);
    const cosineRankMap = new Map<string, number>();
    byCosine.forEach((item, idx) => {
      cosineRankMap.set(item.row.chunk_id, idx + 1);
    });

    const RRF_K = 25;
    for (const item of scored) {
      const cosRank = cosineRankMap.get(item.row.chunk_id) ?? 999;
      const rrfCosine = 1 / (RRF_K + cosRank);
      const rrfFts = item.ftsRank !== null ? 1 / (RRF_K + item.ftsRank) : 0;
      const tableBonus = item.row.has_table && item.lexical > 0.25 ? 0.05 : 0;

      // Blend semantic cosine, lexical overlap, and bounded RRF rank signal
      item.combinedScore =
        item.cosine * 0.48 +
        item.lexical * 0.42 +
        (rrfCosine + rrfFts) * 1.5 +
        tableBonus;
    }

    scored.sort((a, b) => b.combinedScore - a.combinedScore);

    // Relevance & abstention calibration:
    // Require genuine multi-token or strong semantic grounding so single coincidental words don't bypass abstention.
    const minTokensRequired = queryTokens.length >= 2 ? 2 : 1;
    const isStrongMatch = (c: ScoredCandidate): boolean =>
      (c.matchedCount >= minTokensRequired && c.lexical >= 0.3 && c.combinedScore >= 0.28) ||
      (c.cosine >= 0.45 && c.matchedCount >= 1) ||
      c.cosine >= 0.58;

    const strongHits = scored.filter(isStrongMatch).slice(0, topK);
    const topScore = scored[0]?.combinedScore ?? 0;

    const toCitation = (c: ScoredCandidate, index: number): CitationDTO => ({
      index,
      chunkId: c.row.chunk_id,
      documentId: c.row.document_id,
      documentTitle: c.row.document_title,
      versionId: c.row.version_id,
      versionNumber: c.row.version_number,
      pageStart: c.row.page_start,
      pageEnd: c.row.page_end,
      sectionHeading: c.row.section_heading,
      hasTable: Boolean(c.row.has_table),
      snippet: buildSnippet(c.row.content, queryTokens),
      fullContent: c.row.content,
      score: Number(c.combinedScore.toFixed(3)),
    });

    if (strongHits.length > 0) {
      return {
        hits: strongHits.map((c, idx) => toCitation(c, idx + 1)),
        weakMatches: [],
        hasSufficientEvidence: true,
        topCombinedScore: topScore,
      };
    }

    const weak = scored
      .filter((c) => c.combinedScore >= 0.1)
      .slice(0, 2)
      .map((c, idx) => toCitation(c, idx + 1));

    return {
      hits: [],
      weakMatches: weak,
      hasSufficientEvidence: false,
      topCombinedScore: topScore,
    };
  }
}
