import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DocumentDetailDTO, DocumentDTO, DocumentVersionDTO } from '@virallens/shared';
import type { AppDatabase } from '../db/database.js';
import { HttpError } from '../errors.js';
import { parseUploadedDocument } from './parserService.js';
import { chunkParsedDocument } from './chunkerService.js';
import { EmbeddingService } from './embeddingService.js';
import { LlmService } from './llmService.js';

interface DocumentRow {
  id: string;
  user_id: string;
  title: string;
  normalized_key: string;
  created_at: string;
  updated_at: string;
}

interface VersionRow {
  id: string;
  document_id: string;
  user_id: string;
  version_number: number;
  original_filename: string;
  mime_type: string;
  size_bytes: number;
  checksum_sha256: string;
  storage_path: string;
  is_active: number;
  page_count: number;
  word_count: number;
  table_count: number;
  chunk_count: number;
  summary: string;
  topics_json: string;
  headings_json: string;
  suggested_questions_json: string;
  created_at: string;
  superseded_at: string | null;
}

export function normalizeDocumentKey(filename: string): string {
  const ext = path.extname(filename);
  const base = ext ? filename.slice(0, -ext.length) : filename;
  const cleaned = base
    .trim()
    .toLowerCase()
    // Strip explicit version suffixes like _v2, -v10, (2), _rev2, _final
    .replace(/(?:[\s._-]+(?:v|ver|version|rev)\s*\d+|[\s._-]*\(\d+\)|[\s._-]+final)$/i, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'untitled-document';
}

function deriveTitle(filename: string): string {
  const ext = path.extname(filename);
  const base = ext ? filename.slice(0, -ext.length) : filename;
  return (
    base
      .replace(/(?:[\s._-]+(?:v|ver|version|rev)\s*\d+|[\s._-]*\(\d+\))$/i, '')
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || filename
  );
}

function safeJsonArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function toVersionDTO(row: VersionRow): DocumentVersionDTO {
  return {
    id: row.id,
    documentId: row.document_id,
    versionNumber: row.version_number,
    originalFilename: row.original_filename,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    checksumSha256: row.checksum_sha256,
    isActive: Boolean(row.is_active),
    pageCount: row.page_count,
    wordCount: row.word_count,
    tableCount: row.table_count,
    chunkCount: row.chunk_count,
    summary: row.summary,
    topics: safeJsonArray(row.topics_json),
    headings: safeJsonArray(row.headings_json),
    suggestedQuestions: safeJsonArray(row.suggested_questions_json),
    createdAt: row.created_at,
    supersededAt: row.superseded_at,
  };
}

export class DocumentService {
  constructor(
    private readonly database: AppDatabase,
    private readonly storageDir: string,
    private readonly embeddingService: EmbeddingService,
    private readonly llmService: LlmService,
  ) {}

  public async uploadDocument(params: {
    userId: string;
    buffer: Buffer;
    originalFilename: string;
    mimeType: string;
    targetDocumentId?: string;
  }): Promise<{ document: DocumentDetailDTO; replacedVersion: number | null; deduplicated: boolean }> {
    const parsed = await parseUploadedDocument(
      params.buffer,
      params.originalFilename,
      params.mimeType,
    );

    if (parsed.wordCount === 0 && parsed.blocks.length === 0) {
      throw new HttpError(
        422,
        'No readable text or tables could be extracted from this file (scanned image-only PDFs without embedded text are not supported).',
        'EMPTY_DOCUMENT',
      );
    }

    const chunks = chunkParsedDocument(parsed);
    if (chunks.length === 0) {
      throw new HttpError(422, 'Document produced zero indexable chunks.', 'EMPTY_DOCUMENT');
    }

    const checksum = crypto.createHash('sha256').update(params.buffer).digest('hex');
    const normalizedKey = normalizeDocumentKey(params.originalFilename);
    const derivedTitle = deriveTitle(params.originalFilename);

    // Check existing document (either explicitly targeted or matched by normalized_key for this user)
    let existingDoc: DocumentRow | undefined;
    if (params.targetDocumentId) {
      existingDoc = this.database.db
        .prepare('SELECT * FROM documents WHERE id = ? AND user_id = ?')
        .get(params.targetDocumentId, params.userId) as DocumentRow | undefined;
      if (!existingDoc) {
        throw new HttpError(404, 'Target document not found.', 'DOCUMENT_NOT_FOUND');
      }
    } else {
      existingDoc = this.database.db
        .prepare('SELECT * FROM documents WHERE user_id = ? AND normalized_key = ?')
        .get(params.userId, normalizedKey) as DocumentRow | undefined;
    }

    // If identical SHA-256 checksum is already the active version, return cleanly without creating a redundant version
    if (existingDoc) {
      const activeVer = this.database.db
        .prepare(
          'SELECT * FROM document_versions WHERE document_id = ? AND user_id = ? AND is_active = 1',
        )
        .get(existingDoc.id, params.userId) as VersionRow | undefined;
      if (activeVer && activeVer.checksum_sha256 === checksum) {
        return {
          document: this.getDocumentDetail(params.userId, existingDoc.id),
          replacedVersion: null,
          deduplicated: true,
        };
      }
    }

    // Generate embeddings & document overview BEFORE entering the DB write transaction
    const embedResult = await this.embeddingService.embedTexts(chunks.map((c) => c.content));
    const overview = await this.llmService.summarizeDocument({
      title: existingDoc?.title ?? derivedTitle,
      headings: parsed.headings,
      plainText: parsed.plainText,
      tableCount: parsed.tableCount,
      pageCount: parsed.pageCount,
    });

    const now = new Date().toISOString();
    const documentId = existingDoc?.id ?? crypto.randomUUID();
    const versionId = crypto.randomUUID();
    const safeFilename = path.basename(params.originalFilename).replace(/[^a-zA-Z0-9._-]/g, '_');
    const versionDir = path.join(this.storageDir, params.userId, documentId, versionId);
    const storagePath = path.join(versionDir, safeFilename);

    fs.mkdirSync(versionDir, { recursive: true });
    fs.writeFileSync(storagePath, params.buffer);

    let replacedVersion: number | null = null;

    try {
      this.database.transaction(() => {
        let nextVersionNumber = 1;

        if (existingDoc) {
          const prevStats = this.database.db
            .prepare(
              'SELECT COALESCE(MAX(version_number), 0) AS max_ver FROM document_versions WHERE document_id = ? AND user_id = ?',
            )
            .get(documentId, params.userId) as { max_ver: number };
          nextVersionNumber = (prevStats.max_ver ?? 0) + 1;

          const activePrev = this.database.db
            .prepare(
              'SELECT version_number FROM document_versions WHERE document_id = ? AND user_id = ? AND is_active = 1',
            )
            .get(documentId, params.userId) as { version_number: number } | undefined;
          replacedVersion = activePrev?.version_number ?? null;

          // Supersede all previous versions atomically
          this.database.db
            .prepare(
              'UPDATE document_versions SET is_active = 0, superseded_at = ? WHERE document_id = ? AND user_id = ? AND is_active = 1',
            )
            .run(now, documentId, params.userId);

          this.database.db
            .prepare('UPDATE documents SET updated_at = ? WHERE id = ? AND user_id = ?')
            .run(now, documentId, params.userId);
        } else {
          this.database.db
            .prepare(
              'INSERT INTO documents (id, user_id, title, normalized_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
            )
            .run(documentId, params.userId, derivedTitle, normalizedKey, now, now);
        }

        this.database.db
          .prepare(
            `
            INSERT INTO document_versions (
              id, document_id, user_id, version_number, original_filename, mime_type,
              size_bytes, checksum_sha256, storage_path, is_active,
              page_count, word_count, table_count, chunk_count,
              summary, topics_json, headings_json, suggested_questions_json,
              created_at, superseded_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
            `,
          )
          .run(
            versionId,
            documentId,
            params.userId,
            nextVersionNumber,
            params.originalFilename,
            params.mimeType || 'application/octet-stream',
            params.buffer.byteLength,
            checksum,
            storagePath,
            parsed.pageCount,
            parsed.wordCount,
            parsed.tableCount,
            chunks.length,
            overview.summary,
            JSON.stringify(overview.topics),
            JSON.stringify(parsed.headings),
            JSON.stringify(overview.suggestedQuestions),
            now,
          );

        const insertChunk = this.database.db.prepare(
          `
          INSERT INTO chunks (
            id, user_id, document_id, version_id, chunk_index,
            page_start, page_end, section_heading, has_table,
            content, token_count, embedding_json, embedding_provider, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
        );

        const insertFts = this.database.db.prepare(
          'INSERT INTO chunks_fts (chunk_id, user_id, version_id, content) VALUES (?, ?, ?, ?)',
        );

        chunks.forEach((chunk, idx) => {
          const chunkId = crypto.randomUUID();
          const vector = embedResult.vectors[idx] ?? [];
          insertChunk.run(
            chunkId,
            params.userId,
            documentId,
            versionId,
            chunk.chunkIndex,
            chunk.pageStart,
            chunk.pageEnd,
            chunk.sectionHeading,
            chunk.hasTable ? 1 : 0,
            chunk.content,
            chunk.tokenCount,
            JSON.stringify(vector),
            embedResult.providerKey,
            now,
          );
          insertFts.run(chunkId, params.userId, versionId, chunk.content);
        });
      });
    } catch (err) {
      fs.rmSync(versionDir, { recursive: true, force: true });
      throw err;
    }

    return {
      document: this.getDocumentDetail(params.userId, documentId),
      replacedVersion,
      deduplicated: false,
    };
  }

  public listDocuments(userId: string): DocumentDTO[] {
    const docs = this.database.db
      .prepare('SELECT * FROM documents WHERE user_id = ? ORDER BY updated_at DESC')
      .all(userId) as unknown as DocumentRow[];

    const result: DocumentDTO[] = [];
    for (const doc of docs) {
      const activeVersion = this.database.db
        .prepare(
          'SELECT * FROM document_versions WHERE document_id = ? AND user_id = ? AND is_active = 1 LIMIT 1',
        )
        .get(doc.id, userId) as VersionRow | undefined;

      const countRow = this.database.db
        .prepare(
          'SELECT COUNT(*) AS cnt FROM document_versions WHERE document_id = ? AND user_id = ?',
        )
        .get(doc.id, userId) as { cnt: number };

      if (activeVersion) {
        result.push({
          id: doc.id,
          title: doc.title,
          normalizedKey: doc.normalized_key,
          activeVersion: toVersionDTO(activeVersion),
          versionCount: countRow.cnt,
          createdAt: doc.created_at,
          updatedAt: doc.updated_at,
        });
      }
    }
    return result;
  }

  public getDocumentDetail(userId: string, documentId: string): DocumentDetailDTO {
    const doc = this.database.db
      .prepare('SELECT * FROM documents WHERE id = ? AND user_id = ?')
      .get(documentId, userId) as DocumentRow | undefined;

    if (!doc) {
      throw new HttpError(404, 'Document not found.', 'DOCUMENT_NOT_FOUND');
    }

    const versions = this.database.db
      .prepare(
        'SELECT * FROM document_versions WHERE document_id = ? AND user_id = ? ORDER BY version_number DESC',
      )
      .all(documentId, userId) as unknown as VersionRow[];

    const active = versions.find((v) => v.is_active === 1) ?? versions[0];
    if (!active) {
      throw new HttpError(404, 'Document has no versions.', 'DOCUMENT_NOT_FOUND');
    }

    return {
      id: doc.id,
      title: doc.title,
      normalizedKey: doc.normalized_key,
      activeVersion: toVersionDTO(active),
      versionCount: versions.length,
      versions: versions.map(toVersionDTO),
      createdAt: doc.created_at,
      updatedAt: doc.updated_at,
    };
  }

  public getVersionFileForDownload(
    userId: string,
    documentId: string,
    versionId?: string,
  ): { filePath: string; filename: string; mimeType: string } {
    const version = versionId
      ? (this.database.db
          .prepare(
            'SELECT * FROM document_versions WHERE id = ? AND document_id = ? AND user_id = ?',
          )
          .get(versionId, documentId, userId) as VersionRow | undefined)
      : (this.database.db
          .prepare(
            'SELECT * FROM document_versions WHERE document_id = ? AND user_id = ? AND is_active = 1',
          )
          .get(documentId, userId) as VersionRow | undefined);

    if (!version || !fs.existsSync(version.storage_path)) {
      throw new HttpError(404, 'Document file not found.', 'FILE_NOT_FOUND');
    }

    return {
      filePath: version.storage_path,
      filename: version.original_filename,
      mimeType: version.mime_type,
    };
  }

  public activateVersion(userId: string, documentId: string, versionId: string): DocumentDetailDTO {
    const target = this.database.db
      .prepare(
        'SELECT * FROM document_versions WHERE id = ? AND document_id = ? AND user_id = ?',
      )
      .get(versionId, documentId, userId) as VersionRow | undefined;

    if (!target) {
      throw new HttpError(404, 'Document version not found.', 'VERSION_NOT_FOUND');
    }

    const now = new Date().toISOString();
    this.database.transaction(() => {
      this.database.db
        .prepare(
          'UPDATE document_versions SET is_active = 0, superseded_at = ? WHERE document_id = ? AND user_id = ? AND is_active = 1',
        )
        .run(now, documentId, userId);

      this.database.db
        .prepare(
          'UPDATE document_versions SET is_active = 1, superseded_at = NULL WHERE id = ? AND user_id = ?',
        )
        .run(versionId, userId);

      this.database.db
        .prepare('UPDATE documents SET updated_at = ? WHERE id = ? AND user_id = ?')
        .run(now, documentId, userId);
    });

    return this.getDocumentDetail(userId, documentId);
  }

  public deleteDocument(userId: string, documentId: string): { deleted: boolean } {
    const doc = this.database.db
      .prepare('SELECT id FROM documents WHERE id = ? AND user_id = ?')
      .get(documentId, userId) as { id: string } | undefined;

    if (!doc) {
      throw new HttpError(404, 'Document not found.', 'DOCUMENT_NOT_FOUND');
    }

    const versions = this.database.db
      .prepare('SELECT id, storage_path FROM document_versions WHERE document_id = ? AND user_id = ?')
      .all(documentId, userId) as Array<{ id: string; storage_path: string }>;

    this.database.transaction(() => {
      // Remove FTS index rows explicitly since virtual tables do not cascade foreign keys
      for (const v of versions) {
        this.database.db
          .prepare('DELETE FROM chunks_fts WHERE user_id = ? AND version_id = ?')
          .run(userId, v.id);
      }

      // Deleting document cascades document_versions and chunks
      this.database.db
        .prepare('DELETE FROM documents WHERE id = ? AND user_id = ?')
        .run(documentId, userId);

      // Scrub any stored citation excerpts & document filters referencing the deleted document
      const messages = this.database.db
        .prepare('SELECT id, citations_json, weak_matches_json FROM chat_messages WHERE user_id = ?')
        .all(userId) as Array<{
        id: string;
        citations_json: string;
        weak_matches_json: string;
      }>;

      const updateMsg = this.database.db.prepare(
        'UPDATE chat_messages SET citations_json = ?, weak_matches_json = ? WHERE id = ? AND user_id = ?',
      );

      for (const msg of messages) {
        if (msg.citations_json.includes(documentId) || msg.weak_matches_json.includes(documentId)) {
          const cleanCitations = (JSON.parse(msg.citations_json) as Array<{ documentId?: string }>).filter(
            (c) => c.documentId !== documentId,
          );
          const cleanWeak = (JSON.parse(msg.weak_matches_json) as Array<{ documentId?: string }>).filter(
            (c) => c.documentId !== documentId,
          );
          updateMsg.run(JSON.stringify(cleanCitations), JSON.stringify(cleanWeak), msg.id, userId);
        }
      }

      const sessions = this.database.db
        .prepare('SELECT id, document_ids_json FROM chat_sessions WHERE user_id = ?')
        .all(userId) as Array<{ id: string; document_ids_json: string }>;
      const updateSession = this.database.db.prepare(
        'UPDATE chat_sessions SET document_ids_json = ? WHERE id = ? AND user_id = ?',
      );
      for (const s of sessions) {
        if (s.document_ids_json.includes(documentId)) {
          const filtered = (JSON.parse(s.document_ids_json) as string[]).filter(
            (id) => id !== documentId,
          );
          updateSession.run(JSON.stringify(filtered), s.id, userId);
        }
      }
    });

    // Remove all raw uploaded files for this document from disk
    const docStorageDir = path.join(this.storageDir, userId, documentId);
    fs.rmSync(docStorageDir, { recursive: true, force: true });
    for (const v of versions) {
      if (fs.existsSync(v.storage_path)) {
        fs.rmSync(v.storage_path, { force: true });
      }
    }

    return { deleted: true };
  }
}
