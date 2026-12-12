'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSearch,
  Send,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type { ChatMessageDTO, CitationDTO, DocumentDTO } from '@virallens/shared';
import { MarkdownRenderer } from './MarkdownRenderer';

interface ChatPanelProps {
  messages: ChatMessageDTO[];
  streamingText: string;
  streamingCitations: CitationDTO[];
  isStreaming: boolean;
  documents: DocumentDTO[];
  selectedDocIds: string[];
  llmProviderLabel: string;
  onSendQuestion: (question: string) => Promise<void>;
  onSelectCitation: (citation: CitationDTO) => void;
}

export function ChatPanel({
  messages,
  streamingText,
  streamingCitations,
  isStreaming,
  documents,
  selectedDocIds,
  llmProviderLabel,
  onSendQuestion,
  onSelectCitation,
}: ChatPanelProps) {
  const [input, setInput] = useState('');
  const [expandedWeakMsgIds, setExpandedWeakMsgIds] = useState<Set<string>>(new Set());
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streamingText]);

  const starterQuestions = documents
    .flatMap((d) => d.activeVersion.suggestedQuestions)
    .slice(0, 4);

  const scopeLabel =
    selectedDocIds.length > 0
      ? `Scoped to ${selectedDocIds.length} selected document${selectedDocIds.length === 1 ? '' : 's'}`
      : `Searching all ${documents.length} active document${documents.length === 1 ? '' : 's'}`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || isStreaming) return;
    setInput('');
    await onSendQuestion(trimmed);
  };

  const toggleWeak = (msgId: string) => {
    setExpandedWeakMsgIds((prev) => {
      const next = new Set(prev);
      if (next.has(msgId)) next.delete(msgId);
      else next.add(msgId);
      return next;
    });
  };

  return (
    <main className="flex h-full min-w-0 flex-1 flex-col bg-slate-50/50">
      {/* Scope & Grounding Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-5 py-2.5 text-xs">
        <div className="flex items-center gap-2 text-slate-600">
          <FileSearch className="h-4 w-4 text-indigo-600" />
          <span className="font-medium text-slate-800">{scopeLabel}</span>
          <span className="hidden text-slate-400 sm:inline">
            · Superseded versions are automatically excluded
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span
            className="rounded-full bg-slate-100 px-2.5 py-0.5 font-mono text-[11px] text-slate-600"
            title="Active answer synthesis mode"
          >
            mode: {llmProviderLabel}
          </span>
        </div>
      </div>

      {/* Messages Area */}
      <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        <div className="mx-auto max-w-3xl space-y-5">
          {messages.length === 0 && !isStreaming && (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="flex items-center gap-2 text-indigo-600">
                <Sparkles className="h-5 w-5" />
                <h2 className="text-base font-semibold text-slate-900">
                  Ask anything across your active documents
                </h2>
              </div>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                Every answer is strictly grounded in your uploaded documents with clickable page
                and version citations. If the documents don&apos;t contain reliable evidence, I
                will abstain instead of guessing.
              </p>

              {starterQuestions.length > 0 ? (
                <div className="mt-4">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Suggested from your documents
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {starterQuestions.map((q, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => void onSendQuestion(q)}
                        className="rounded-xl border border-slate-200 bg-slate-50/60 px-3.5 py-2.5 text-left text-xs font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-indigo-800"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="mt-3 text-xs text-slate-400">
                  Upload a PDF, DOCX, CSV, Markdown, or TXT file on the left to get started.
                </p>
              )}
            </div>
          )}

          {messages.map((msg) => {
            if (msg.role === 'user') {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-slate-900 px-4 py-2.5 text-sm text-white shadow-sm">
                    {msg.content}
                  </div>
                </div>
              );
            }

            const isAbstained = msg.abstained;
            const weakExpanded = expandedWeakMsgIds.has(msg.id);

            return (
              <div key={msg.id} className="flex justify-start">
                <div
                  className={`w-full rounded-2xl border p-4 shadow-sm ${
                    isAbstained
                      ? 'border-amber-200 bg-amber-50/70'
                      : 'border-slate-200 bg-white'
                  }`}
                >
                  {/* Confidence Header */}
                  <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                    {isAbstained ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                        <ShieldAlert className="h-3.5 w-3.5" />
                        Abstained — Insufficient Evidence
                      </span>
                    ) : (
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          msg.confidence === 'high'
                            ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                            : 'bg-sky-50 text-sky-700 ring-1 ring-sky-200'
                        }`}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {msg.confidence === 'high' ? 'High grounding' : 'Grounded'} ·{' '}
                        {msg.citations.length} source{msg.citations.length === 1 ? '' : 's'}
                      </span>
                    )}

                    {msg.providerUsed && (
                      <span className="font-mono text-[10px] text-slate-400">
                        {msg.providerUsed}
                      </span>
                    )}
                  </div>

                  {/* Body */}
                  <div className="text-slate-800">
                    <MarkdownRenderer
                      content={msg.content}
                      citations={msg.citations}
                      onSelectCitation={onSelectCitation}
                    />
                  </div>

                  {/* Citation Source Chips */}
                  {msg.citations.length > 0 && (
                    <div className="mt-3.5 border-t border-slate-100 pt-3">
                      <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Verified Sources (click to inspect)
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {msg.citations.map((cit) => (
                          <button
                            key={cit.chunkId}
                            type="button"
                            onClick={() => onSelectCitation(cit)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-800"
                          >
                            <span className="font-mono font-bold text-indigo-700">
                              [{cit.index}]
                            </span>
                            <span className="max-w-[180px] truncate font-medium">
                              {cit.documentTitle}
                            </span>
                            <span className="text-slate-400">
                              v{cit.versionNumber} · p.{cit.pageStart}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Weak matches disclosure on abstention */}
                  {isAbstained && msg.weakMatches.length > 0 && (
                    <div className="mt-3 border-t border-amber-200/70 pt-2.5">
                      <button
                        type="button"
                        onClick={() => toggleWeak(msg.id)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-amber-800 hover:underline"
                      >
                        <AlertTriangle className="h-3.5 w-3.5" />
                        {weakExpanded ? 'Hide' : 'Show'} {msg.weakMatches.length} low-confidence
                        snippet{msg.weakMatches.length === 1 ? '' : 's'} (not used to answer)
                      </button>

                      {weakExpanded && (
                        <div className="mt-2 space-y-2">
                          {msg.weakMatches.map((wm) => (
                            <button
                              key={wm.chunkId}
                              type="button"
                              onClick={() => onSelectCitation(wm)}
                              className="block w-full rounded-lg border border-amber-200 bg-white/80 p-2.5 text-left text-xs text-slate-600 hover:border-amber-300"
                            >
                              <span className="font-semibold text-slate-800">
                                {wm.documentTitle} (v{wm.versionNumber}, p.{wm.pageStart})
                              </span>
                              <p className="mt-1 line-clamp-2 text-slate-500">{wm.snippet}</p>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {isStreaming && (
            <div className="flex justify-start">
              <div className="w-full rounded-2xl border border-indigo-200 bg-white p-4 shadow-sm">
                <div className="mb-2 flex items-center gap-2 text-xs font-medium text-indigo-600">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-indigo-600" />
                  Verifying sources &amp; generating grounded answer…
                </div>
                {streamingText ? (
                  <MarkdownRenderer
                    content={streamingText}
                    citations={streamingCitations}
                    onSelectCitation={onSelectCitation}
                  />
                ) : (
                  <div className="space-y-2">
                    <div className="h-3 w-3/4 animate-pulse rounded bg-slate-100" />
                    <div className="h-3 w-1/2 animate-pulse rounded bg-slate-100" />
                  </div>
                )}
              </div>
            </div>
          )}

          <div ref={bottomRef} />
        </div>
      </div>

      {/* Composer */}
      <div className="border-t border-slate-200 bg-white px-4 py-3 sm:px-8">
        <form onSubmit={handleSubmit} className="mx-auto flex max-w-3xl items-end gap-2.5">
          <textarea
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSubmit(e);
              }
            }}
            placeholder={
              documents.length === 0
                ? 'Upload a document first, then ask a question…'
                : 'Ask a specific question about your active documents…'
            }
            className="max-h-36 min-h-[44px] flex-1 resize-none rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          />
          <button
            type="submit"
            disabled={!input.trim() || isStreaming}
            className="inline-flex h-[44px] items-center gap-2 rounded-xl bg-slate-900 px-4 text-sm font-medium text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Send className="h-4 w-4" />
            <span className="hidden sm:inline">Ask</span>
          </button>
        </form>
      </div>
    </main>
  );
}
