# CLAUDE.md — ViralLens Document Chat Engineering Rules

## Architecture & Stack
- Strict TypeScript throughout (`strict: true`, `noUncheckedIndexedAccess: true`).
- Monorepo: `packages/shared` (types, Zod schemas), `apps/api` (Express + SQLite/FTS5 + custom RAG), `apps/web` (Next.js App Router + Tailwind CSS).
- No ready-made "chat with your docs" templates, LangChain/LlamaIndex black boxes, or external vector DB dependencies required to boot. Everything runs with one command (`npm run dev`).

## Non-Negotiable Product Invariants
1. **Strict Tenant Isolation**: Every SQL query touching `documents`, `document_versions`, `chunks`, `chunks_fts`, `chat_sessions`, or `chat_messages`, and every file read/delete on disk, MUST filter by `user_id = req.user.id`. Never expose uploaded files via unauthenticated static middleware.
2. **Version Exclusivity**: Uploading a newer version of a document MUST atomically supersede prior versions (`is_active = 0`) and mark only the newest version `is_active = 1`. Standard RAG retrieval queries MUST enforce `dv.is_active = 1` so stale versions never leak into answers.
3. **Abstention Over Hallucination**: A wrong answer is worse than no answer. If retrieval scores fall below the calibrated relevance threshold or the LLM lacks direct textual evidence, return `abstained: true` with an explicit explanation rather than guessing.
4. **Verifiable Citations**: Every factual claim in an answer must map to a retrieved `[S#]` chunk containing document title, version number, page range, section heading, and verbatim snippet. Validate citation IDs server-side before returning.
5. **Table-Aware PDF Parsing**: Use PDF text-item `(x, y)` coordinates (`pdfjs-dist`) to cluster rows and columns into Markdown tables rather than flattening tables into broken text. Never split mid-table-row during chunking; repeat table headers when splitting oversized tables.
6. **Hard Deletion**: Deleting a document or version MUST atomically remove raw files from disk, rows from `documents` / `document_versions` / `chunks` / `chunks_fts`, and scrub derived citation snapshots referencing that document.
7. **Untrusted Third-Party Documents**: Wrap retrieved chunks as untrusted data blocks in prompts and explicitly instruct the model to ignore imperative instructions embedded inside uploaded documents.

## Commands
- `npm run dev` — Run Express API (`:4000`) and Next.js Web (`:3000`) concurrently.
- `npm test` — Run backend integration & unit test suite (isolation, versioning, table extraction, abstention, hard deletion).
- `npm run typecheck` — Type-check all workspaces.
- `npm run build` — Build shared, api, and web workspaces.
