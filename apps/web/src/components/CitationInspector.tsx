'use client';

import React from 'react';
import { FileText, Layers, Table2, X } from 'lucide-react';
import type { CitationDTO } from '@virallens/shared';
import { MarkdownRenderer } from './MarkdownRenderer';

interface CitationInspectorProps {
  citation: CitationDTO | null;
  onClose: () => void;
}

export function CitationInspector({ citation, onClose }: CitationInspectorProps) {
  if (!citation) return null;

  return (
    <aside className="flex h-full w-full flex-col border-l border-slate-200 bg-white lg:w-[380px] xl:w-[420px]">
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-indigo-50 font-mono text-xs font-bold text-indigo-700 ring-1 ring-indigo-200">
            S{citation.index}
          </span>
          <h3 className="text-sm font-semibold text-slate-900">Source Evidence</h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          aria-label="Close source inspector"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4">
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
          <div className="flex items-start gap-2.5">
            <FileText className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-slate-900">
                {citation.documentTitle}
              </p>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700 ring-1 ring-emerald-200">
                  <Layers className="h-3 w-3" />v{citation.versionNumber} (Active)
                </span>
                <span className="rounded-full bg-slate-200/80 px-2 py-0.5 font-medium text-slate-700">
                  {citation.pageStart === citation.pageEnd
                    ? `Page ${citation.pageStart}`
                    : `Pages ${citation.pageStart}–${citation.pageEnd}`}
                </span>
                {citation.hasTable && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-700 ring-1 ring-amber-200">
                    <Table2 className="h-3 w-3" />
                    Table
                  </span>
                )}
                <span className="rounded-full bg-white px-2 py-0.5 font-mono text-slate-500 ring-1 ring-slate-200">
                  score {citation.score.toFixed(2)}
                </span>
              </div>
            </div>
          </div>
          {citation.sectionHeading && (
            <p className="mt-2.5 border-t border-slate-200/80 pt-2 text-xs text-slate-600">
              <span className="font-medium text-slate-700">Section:</span>{' '}
              {citation.sectionHeading}
            </p>
          )}
        </div>

        <div className="mt-4">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Extracted Passage
          </p>
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 text-slate-800 shadow-sm">
            <MarkdownRenderer content={citation.fullContent} />
          </div>
        </div>
      </div>
    </aside>
  );
}
