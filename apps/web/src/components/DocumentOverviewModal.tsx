'use client';

import React from 'react';
import {
  CheckCircle2,
  Download,
  FileText,
  History,
  Sparkles,
  Table2,
  Upload,
  X,
} from 'lucide-react';
import type { DocumentDetailDTO } from '@virallens/shared';
import { api } from '@/lib/api';

interface DocumentOverviewModalProps {
  doc: DocumentDetailDTO | null;
  onClose: () => void;
  onAskQuestion: (question: string, documentId: string) => void;
  onUploadNewVersion: (documentId: string) => void;
  onActivateVersion: (documentId: string, versionId: string) => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function DocumentOverviewModal({
  doc,
  onClose,
  onAskQuestion,
  onUploadNewVersion,
  onActivateVersion,
}: DocumentOverviewModalProps) {
  if (!doc) return null;
  const active = doc.activeVersion;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-sm">
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-start gap-3">
            <div className="rounded-xl bg-indigo-50 p-2.5 text-indigo-600">
              <FileText className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">{doc.title}</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Active: <span className="font-medium text-emerald-700">v{active.versionNumber}</span>{' '}
                · {active.originalFilename} · {active.pageCount} page
                {active.pageCount === 1 ? '' : 's'} · {active.wordCount.toLocaleString()} words ·{' '}
                {active.tableCount} table{active.tableCount === 1 ? '' : 's'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {/* Summary */}
          <section>
            <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <Sparkles className="h-3.5 w-3.5 text-indigo-500" />
              What&apos;s in this document
            </h3>
            <p className="mt-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-sm leading-relaxed text-slate-700">
              {active.summary || 'No summary available.'}
            </p>
          </section>

          {/* Topics & Headings */}
          {(active.topics.length > 0 || active.headings.length > 0) && (
            <section className="grid gap-4 sm:grid-cols-2">
              {active.topics.length > 0 && (
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Key Topics
                  </h4>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {active.topics.map((t, i) => (
                      <span
                        key={i}
                        className="rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700 ring-1 ring-indigo-200/70"
                      >
                        {t}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {active.headings.length > 0 && (
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Detected Sections
                  </h4>
                  <ul className="mt-2 max-h-28 space-y-1 overflow-y-auto text-xs text-slate-600">
                    {active.headings.slice(0, 8).map((h, i) => (
                      <li key={i} className="truncate">
                        • {h}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}

          {/* Suggested Questions */}
          {active.suggestedQuestions.length > 0 && (
            <section>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Suggested Questions
              </h4>
              <div className="mt-2 flex flex-col gap-1.5">
                {active.suggestedQuestions.map((q, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => {
                      onAskQuestion(q, doc.id);
                      onClose();
                    }}
                    className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-left text-xs font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-indigo-800"
                  >
                    &ldquo;{q}&rdquo;
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Version History */}
          <section>
            <div className="flex items-center justify-between">
              <h4 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <History className="h-3.5 w-3.5" />
                Version History ({doc.versions.length})
              </h4>
              <button
                type="button"
                onClick={() => onUploadNewVersion(doc.id)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-2.5 py-1 text-xs font-medium text-white transition hover:bg-slate-800"
              >
                <Upload className="h-3 w-3" />
                Upload New Version
              </button>
            </div>

            <div className="mt-2.5 divide-y divide-slate-200 rounded-xl border border-slate-200">
              {doc.versions.map((ver) => (
                <div
                  key={ver.id}
                  className={`flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs ${
                    ver.isActive ? 'bg-emerald-50/40' : 'bg-white'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-slate-900">
                        v{ver.versionNumber}
                      </span>
                      {ver.isActive ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
                          <CheckCircle2 className="h-3 w-3" />
                          Active in RAG
                        </span>
                      ) : (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-500">
                          Superseded (excluded from answers)
                        </span>
                      )}
                      {ver.tableCount > 0 && (
                        <span className="inline-flex items-center gap-1 text-slate-500">
                          <Table2 className="h-3 w-3" />
                          {ver.tableCount}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-slate-500">
                      {ver.originalFilename} · {formatBytes(ver.sizeBytes)} ·{' '}
                      {new Date(ver.createdAt).toLocaleString()}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {!ver.isActive && (
                      <button
                        type="button"
                        onClick={() => void onActivateVersion(doc.id, ver.id)}
                        className="rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                      >
                        Restore
                      </button>
                    )}
                    <a
                      href={api.downloadUrl(doc.id, ver.id)}
                      className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
                      title="Download this version"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </a>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
