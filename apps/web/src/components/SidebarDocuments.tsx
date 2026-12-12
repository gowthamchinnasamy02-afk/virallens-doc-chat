'use client';

import React, { useRef, useState } from 'react';
import {
  FileText,
  Info,
  Loader2,
  MessageSquare,
  Plus,
  Table2,
  Trash2,
  Upload,
} from 'lucide-react';
import type { ChatSessionDTO, DocumentDTO } from '@virallens/shared';

interface SidebarDocumentsProps {
  documents: DocumentDTO[];
  selectedDocIds: string[];
  onToggleDocSelection: (docId: string) => void;
  onClearDocSelection: () => void;
  onUploadFile: (file: File, targetDocId?: string) => Promise<void>;
  onOpenOverview: (docId: string) => Promise<void>;
  onDeleteDocument: (docId: string) => Promise<void>;
  uploading: boolean;
  sessions: ChatSessionDTO[];
  activeSessionId: string | null;
  onSelectSession: (sessionId: string) => void;
  onNewChat: () => void;
  onDeleteSession: (sessionId: string) => Promise<void>;
}

export function SidebarDocuments({
  documents,
  selectedDocIds,
  onToggleDocSelection,
  onClearDocSelection,
  onUploadFile,
  onOpenOverview,
  onDeleteDocument,
  uploading,
  sessions,
  activeSessionId,
  onSelectSession,
  onNewChat,
  onDeleteSession,
}: SidebarDocumentsProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const versionInputRef = useRef<HTMLInputElement | null>(null);
  const [targetDocForVersion, setTargetDocForVersion] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const handleFiles = async (files: FileList | null, targetDocId?: string) => {
    if (!files || files.length === 0) return;
    for (const file of Array.from(files)) {
      await onUploadFile(file, targetDocId);
    }
  };

  return (
    <aside className="flex h-full w-full flex-col border-r border-slate-200 bg-white lg:w-80 xl:w-[340px]">
      {/* Upload Dropzone */}
      <div className="border-b border-slate-200 p-4">
        <div className="mb-2.5 flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Your Private Documents ({documents.length})
          </h2>
          {selectedDocIds.length > 0 && (
            <button
              type="button"
              onClick={onClearDocSelection}
              className="text-[11px] font-medium text-indigo-600 hover:text-indigo-800"
            >
              Use all ({documents.length})
            </button>
          )}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".pdf,.docx,.csv,.tsv,.md,.markdown,.txt"
          className="hidden"
          onChange={(e) => {
            void handleFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <input
          ref={versionInputRef}
          type="file"
          accept=".pdf,.docx,.csv,.tsv,.md,.markdown,.txt"
          className="hidden"
          onChange={(e) => {
            const target = targetDocForVersion ?? undefined;
            void handleFiles(e.target.files, target);
            setTargetDocForVersion(null);
            e.target.value = '';
          }}
        />

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            void handleFiles(e.dataTransfer.files);
          }}
          onClick={() => !uploading && fileInputRef.current?.click()}
          className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-3 py-4 text-center transition ${
            isDragging
              ? 'border-indigo-500 bg-indigo-50/70'
              : 'border-slate-200 bg-slate-50/70 hover:border-indigo-300 hover:bg-slate-50'
          }`}
        >
          {uploading ? (
            <>
              <Loader2 className="h-5 w-5 animate-spin text-indigo-600" />
              <p className="mt-1.5 text-xs font-medium text-slate-700">
                Parsing tables &amp; indexing…
              </p>
            </>
          ) : (
            <>
              <Upload className="h-5 w-5 text-slate-400" />
              <p className="mt-1.5 text-xs font-medium text-slate-700">
                Drop files or click to upload
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">
                PDF (with tables), DOCX, CSV, MD, TXT
              </p>
            </>
          )}
        </div>
      </div>

      {/* Document List */}
      <div className="flex-1 space-y-2 overflow-y-auto p-3">
        {documents.length === 0 ? (
          <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-4 text-center">
            <FileText className="mx-auto h-6 w-6 text-slate-300" />
            <p className="mt-2 text-xs font-medium text-slate-600">No documents yet</p>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
              Upload a contract, manual, or report. Uploading a newer version automatically
              replaces the old one.
            </p>
          </div>
        ) : (
          documents.map((doc) => {
            const isSelected = selectedDocIds.includes(doc.id);
            const active = doc.activeVersion;
            const isConfirming = confirmDeleteId === doc.id;
            const isDeleting = deletingId === doc.id;

            return (
              <div
                key={doc.id}
                className={`group rounded-xl border p-2.5 transition ${
                  isSelected
                    ? 'border-indigo-300 bg-indigo-50/40'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() => onToggleDocSelection(doc.id)}
                    title="Filter chat to this document"
                    className="mt-1 h-3.5 w-3.5 cursor-pointer rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <p className="truncate text-xs font-semibold text-slate-900" title={doc.title}>
                        {doc.title}
                      </p>
                      <span className="shrink-0 rounded-full bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                        v{active.versionNumber}
                      </span>
                    </div>

                    <p className="mt-0.5 truncate text-[11px] text-slate-500">
                      {active.pageCount}p · {active.wordCount.toLocaleString()}w
                      {active.tableCount > 0 && (
                        <span className="ml-1.5 inline-flex items-center gap-0.5 text-amber-700">
                          · <Table2 className="inline h-3 w-3" /> {active.tableCount}
                        </span>
                      )}
                    </p>

                    {active.summary && (
                      <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-slate-500">
                        {active.summary}
                      </p>
                    )}

                    <div className="mt-2 flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void onOpenOverview(doc.id)}
                        className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-200"
                      >
                        <Info className="h-3 w-3" />
                        Overview
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTargetDocForVersion(doc.id);
                          versionInputRef.current?.click();
                        }}
                        className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-200"
                      >
                        <Upload className="h-3 w-3" />
                        New ver
                      </button>

                      {!isConfirming ? (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(doc.id)}
                          className="ml-auto rounded-md p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          title="Permanently delete document and all versions"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      ) : (
                        <div className="ml-auto flex items-center gap-1">
                          <button
                            type="button"
                            disabled={isDeleting}
                            onClick={async () => {
                              setDeletingId(doc.id);
                              try {
                                await onDeleteDocument(doc.id);
                              } finally {
                                setDeletingId(null);
                                setConfirmDeleteId(null);
                              }
                            }}
                            className="rounded bg-rose-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                          >
                            {isDeleting ? 'Deleting…' : 'Delete'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-200"
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Chat Sessions */}
      <div className="border-t border-slate-200 bg-slate-50/70 p-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Conversations
          </span>
          <button
            type="button"
            onClick={onNewChat}
            className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-1 text-[11px] font-medium text-slate-700 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50"
          >
            <Plus className="h-3 w-3" />
            New Chat
          </button>
        </div>
        <div className="max-h-36 space-y-1 overflow-y-auto">
          {sessions.length === 0 ? (
            <p className="px-1 py-1 text-[11px] text-slate-400">No past conversations</p>
          ) : (
            sessions.map((s) => (
              <div
                key={s.id}
                className={`flex items-center justify-between gap-1 rounded-lg px-2 py-1.5 text-xs ${
                  activeSessionId === s.id
                    ? 'bg-indigo-50 font-medium text-indigo-800'
                    : 'text-slate-600 hover:bg-white'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectSession(s.id)}
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                >
                  <MessageSquare className="h-3.5 w-3.5 shrink-0 opacity-60" />
                  <span className="truncate">{s.title}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void onDeleteSession(s.id)}
                  className="rounded p-0.5 text-slate-400 hover:text-rose-600"
                  title="Delete conversation"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </aside>
  );
}
