# ViralLens Docs — Grounded Document Chat

A full-stack TypeScript RAG application where users create private accounts, upload multi-format documents (including table-heavy PDFs), manage document versions, inspect unfamiliar third-party files, and ask questions answered strictly from active document evidence with verifiable page-level citations.

---

## 1. Quick Start (One Command)

**Prerequisites:** Node.js `>= 22.5.0` (uses built-in `node:sqlite` + FTS5, so zero native C++ build tools or external database servers are required).

```bash
npm install
npm run dev
```

That single command starts:
- **Express API** at `http://localhost:4000`
- **Next.js Frontend** at `http://localhost:3000`

Open `http://localhost:3000`, create an account, and upload PDF, DOCX, CSV, TSV, Markdown, or TXT files.

### Optional: Connecting an External LLM Provider
Out of the box (with zero API keys configured), the app runs in **Grounded Extractive Mode** using local hybrid vector + SQLite FTS5 retrieval, calibrated abstention, and extractive sentence/table-row synthesis.

To enable generative LLM synthesis and embeddings, copy `.env.example` to `.env` and set any one provider:
```bash
cp .env.example .env
# Set OPENAI_API_KEY=..., GEMINI_API_KEY=..., ANTHROPIC_API_KEY=..., or LLM_PROVIDER=ollama
```

### Verification & Build Commands
```bash
npm test       # Runs end-to-end integration tests (isolation, PDF tables, versioning, abstention, hard delete)
npm run typecheck
npm run build
```

---

## 2. How It Works

```
Upload (PDF/DOCX/CSV/MD/TXT)
   │
   ├─► Coordinate-Aware Parser (pdfjs-dist)
   │     • Clusters text items by (y, x) into visual lines & column grids
   │     • Reconstructs tables into GFM Markdown tables (| Col | ... |)
   │     • Preserves page numbers and font-size/pattern section headings
   │
   ├─► Structure-Aware Chunker
   │     • Flushes cleanly at section headings and page-table boundaries
   │     • Splits oversized tables only on row boundaries, repeating headers
   │
   ├─► Versioning & Overview Engine (SQLite Transaction)
   │     • Normalizes document key (e.g., policy_v2.md -> policy)
   │     • Atomically supersedes prior versions (is_active = 0)
   │     • Stores overview summary, topics, headings & starter questions
   │
   └─► Dual Indexing (Strictly Scoped by user_id & is_active = 1)
         • SQLite FTS5 (BM25 lexical + exact numbers/codes)
         • Dense vector embeddings (OpenAI / Gemini / Ollama or local 384-d subword/bigram projection)

Question ──► Hybrid Retrieval (Cosine + BM25 + RRF)
                 │
                 ├─► Below confidence threshold ──► Abstain ("Insufficient evidence") + optional weak matches
                 │
                 └─► Above threshold ──► Prompt-injection-hardened context ──► LLM / Extractive Synthesis
                                             └─► Server-side citation verification ([S1], [S2]) ──► SSE Stream
```

### How Each Early-User Requirement Is Addressed
1. **"A wrong answer is worse than no answer, and I need to see where each answer came from."**
   - Two-stage abstention gate: retrieval rejects low-relevance queries before generation, and the LLM prompt + post-processor support explicit `INSUFFICIENT_EVIDENCE` abstention.
   - Server-side citation validator strips hallucinated `[S#]` tags and binds every valid tag to a clickable Source Evidence card showing document title, version, page range, section heading, and full chunk/table text.
2. **"My documents are private. Nobody else should ever see them, or anything taken from them."**
   - Salted `scrypt` password hashing + `HttpOnly` JWT sessions.
   - Every SQL query (`documents`, `document_versions`, `chunks`, `chunks_fts`, `chat_sessions`, `chat_messages`) filters by `user_id`.
   - Raw files live under per-user storage directories (`storage/<userId>/<documentId>/<versionId>/`) and are never exposed via static file middleware.
3. **"I often upload a newer version of a document. I can't have answers coming from the old one."**
   - Uploading via **New ver** or uploading a matching filename/versioned filename (`contract_v2.pdf`) atomically marks prior versions `is_active = 0` inside a SQLite transaction.
   - Retrieval strictly filters `dv.is_active = 1` across both vector scans and FTS5 joins.
4. **"My files are long PDFs full of tables, not neat text."**
   - `parserService.ts` inspects PDF text-item `(x, y)` transforms via `pdfjs-dist`, clusters horizontal lines and column x-positions, and emits GFM Markdown tables.
   - `chunkerService.ts` preserves table rows intact and repeats Markdown headers if a large table must span multiple chunks.
5. **"Half my documents were written by other people. I don't always know what's in them."**
   - Every upload generates an **Overview** (summary, key topics, detected section headings, table/page counts, and clickable starter questions).
   - Retrieved chunks are wrapped as untrusted data blocks with explicit prompt-injection defense instructions.
6. **"When I delete something, I expect it to be gone."**
   - `DELETE /api/documents/:id` atomically deletes FTS5 index entries, cascades `document_versions` and `chunks`, scrubs citation snapshots referencing that document from `chat_messages`, and recursively deletes raw files on disk.

---

## 3. Decisions & Trade-Offs

| Decision | Alternative Considered | Why This Trade-Off |
| --- | --- | --- |
| **Embedded `node:sqlite` + FTS5 + JSON float vectors** | Postgres + `pgvector` or Qdrant | Zero external services or native build steps: evaluators can run `npm install && npm run dev` on one command. The trade-off is in-process cosine scanning over active user chunks, which scales comfortably to ~10k–20k chunks per user before needing an ANN index (e.g., `sqlite-vec` or `pgvector`). |
| **Custom coordinate-based PDF table parser (`pdfjs-dist`)** | `pdf-parse` or external Python `pdfplumber` sidecar | `pdf-parse` flattens multi-column tables into unreadable line soup; a Python sidecar complicates one-command Node startup. Coordinate clustering in TypeScript handles standard digital PDFs cleanly without extra runtimes, though scanned image-only PDFs without OCR are explicitly rejected with a clear 422 message. |
| **Built-in Local 384-d Vectorizer + Grounded Extractive Fallback** | Requiring `OPENAI_API_KEY` to boot | Ensures the product is 100% testable immediately with zero paid credentials, while seamlessly upgrading to OpenAI, Gemini, Anthropic, or Ollama when configured. |
| **Normalizing version keys on upload + explicit `New ver` button** | Separate unlinked files | Automatically catches `policy.pdf` -> `policy_v2.pdf` re-uploads and prevents stale answers without forcing manual archival, while still allowing users to restore an older version if needed. |

---

## 4. What We Chose Not to Build (and Why)

- **OCR for scanned image PDFs (Tesseract / Vision LLM ingestion):** Adds heavy binary/latency dependencies for v1; instead, image-only PDFs return an explicit actionable error rather than indexing garbage.
- **Cross-encoder neural reranking:** Hybrid cosine + FTS5 BM25 + lexical overlap covers exact tabular numbers and prose well within single-node latency budgets. Adding a reranker API (Cohere / BGE) is a clean single-hook extension in `retrievalService.ts`.
- **Workspace sharing / team RBAC:** Early users emphasized strict single-tenant privacy ("nobody else should ever see them"), so v1 deliberately avoids sharing links or org-wide indexes.
- **Background job queue (Redis / BullMQ):** Document parsing and chunking run synchronously during upload with clear UI progress, keeping local execution simple for documents up to 25 MB.

---

## 5. Biggest Product Risks

1. **Complex / Borderless / Merged-Cell PDF Tables:** Heuristic `(x, y)` column clustering handles standard aligned tables well, but multi-line wrapped cells or deeply nested merged headers in irregular financial PDFs can misalign columns. Mitigation: V2 should add PDF line/rect vector-path inspection (`OPS.stroke` / `OPS.rectangle`) or optional VLM table extraction for flagged complex pages.
2. **Paraphrase Recall in Offline Mode:** When no external embedding API key is set, the local 384-d subword/bigram projection excels at lexical + morphological matching but cannot bridge pure synonyms (e.g., `"remuneration"` vs `"salary"`). Mitigation: Configure `OPENAI_API_KEY` or `GEMINI_API_KEY` in production, and surface the active mode clearly in the UI.
3. **Indirect Prompt Injection in Third-Party Documents:** Users explicitly upload files written by other people. Even with `<document_sources>` delimiters and system warnings, adversarial text inside a PDF could attempt to hijack LLM phrasing. Mitigation: Server-side `[S#]` citation validation + strict low-temperature grounding + abstention gates.
4. **Hard-Delete Consistency Across Backups/Logs:** Our app wipes SQLite rows, FTS entries, citation snapshots, and raw disk files synchronously, but production deployments must also ensure request logs never print document contents and automated DB backups honor retention/purging policies.

---

## 6. AI Setup & One Place the AI Was Wrong

### AI Setup
- See [`CLAUDE.md`](./CLAUDE.md) for the repository's invariant rules (tenant isolation, version exclusivity, abstention over hallucination, table preservation, hard deletion).
- Workflow used: contract-first TypeScript monorepo (`@virallens/shared` -> `@virallens/api` -> `@virallens/web`), followed by real `pdf-lib` + `supertest` integration tests exercising every early-user requirement.

### One Place the AI Was Wrong (and How We Caught It)
During initial implementation, two subtle RAG bugs slipped past TypeScript compilation and were caught immediately when running our integration test suite (`apps/api/src/tests/rag.integration.test.ts`):

1. **RRF Rank Inflation Defeating Abstention:** In `retrievalService.ts`, Reciprocal Rank Fusion (`1 / (25 + rank) * 4.5`) assigned a high baseline score (`~0.173`) to whatever document ranked #1, even when a user had only 1–2 documents left. After hard-deleting `refund-policy.md`, querying *"How many days is the customer refund window?"* matched the single generic word `"days"` inside an unrelated `enterprise-pricing.pdf` (`45 days` termination notice), pushing the combined score just past the `0.24` abstention threshold!
   - **Fix:** Reduced RRF weight so small corpora cannot self-inflate, and required multi-token overlap (`matchedCount >= 2` for multi-word queries) plus stronger lexical/cosine thresholds before passing the abstention gate.
2. **Cross-Section Table/Prose Chunk Merging:** In `chunkerService.ts`, small section headers only flushed the chunk buffer if `bufferLength > 400`, merging Page 1's pricing table and Page 2's termination clause into a single chunk—causing extractive answers for Page 2's termination question to emit Page 1's table instead.
   - **Fix:** Always flush chunks at section headings and page-table boundaries, and check whether a table actually matches query tokens before preferring table extraction over prose sentences.
