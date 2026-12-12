'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  FileText,
  Layers,
  Lock,
  LogOut,
  ShieldCheck,
  Table2,
  Trash2,
} from 'lucide-react';
import type {
  ChatMessageDTO,
  ChatSessionDTO,
  CitationDTO,
  DocumentDetailDTO,
  DocumentDTO,
  UserDTO,
} from '@virallens/shared';
import { api, ApiError } from '@/lib/api';
import { SidebarDocuments } from '@/components/SidebarDocuments';
import { ChatPanel } from '@/components/ChatPanel';
import { CitationInspector } from '@/components/CitationInspector';
import { DocumentOverviewModal } from '@/components/DocumentOverviewModal';

export default function HomePage() {
  const [user, setUser] = useState<UserDTO | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('signup');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);

  const [llmProviderLabel, setLlmProviderLabel] = useState('grounded-extractive');
  const [documents, setDocuments] = useState<DocumentDTO[]>([]);
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [banner, setBanner] = useState<{ type: 'info' | 'error'; text: string } | null>(null);

  const [sessions, setSessions] = useState<ChatSessionDTO[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessageDTO[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [streamingCitations, setStreamingCitations] = useState<CitationDTO[]>([]);

  const [inspectedCitation, setInspectedCitation] = useState<CitationDTO | null>(null);
  const [overviewDoc, setOverviewDoc] = useState<DocumentDetailDTO | null>(null);

  const loadWorkspaceData = useCallback(async () => {
    const [docsRes, sessionsRes, healthRes] = await Promise.all([
      api.listDocuments(),
      api.listSessions(),
      api.health().catch(() => ({ ok: true, llmProvider: 'grounded-extractive', embeddingProvider: 'local:v1' })),
    ]);
    setDocuments(docsRes.documents);
    setSessions(sessionsRes.sessions);
    setLlmProviderLabel(healthRes.llmProvider);
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const { user: me } = await api.me();
        if (!active) return;
        setUser(me);
        await loadWorkspaceData();
      } catch {
        if (active) setUser(null);
      } finally {
        if (active) setAuthLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [loadWorkspaceData]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthSubmitting(true);
    try {
      const res =
        authMode === 'signup'
          ? await api.signup({ name, email, password })
          : await api.login({ email, password });
      setUser(res.user);
      await loadWorkspaceData();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLogout = async () => {
    await api.logout();
    setUser(null);
    setDocuments([]);
    setSessions([]);
    setMessages([]);
    setActiveSessionId(null);
    setInspectedCitation(null);
    setOverviewDoc(null);
  };

  const handleUploadFile = async (file: File, targetDocId?: string) => {
    setUploading(true);
    setBanner(null);
    try {
      const res = await api.uploadDocument(file, targetDocId);
      await loadWorkspaceData();

      if (overviewDoc && overviewDoc.id === res.document.id) {
        setOverviewDoc(res.document);
      }

      if (res.deduplicated) {
        setBanner({
          type: 'info',
          text: `"${res.document.title}" matches active v${res.document.activeVersion.versionNumber} identically — no duplicate version created.`,
        });
      } else if (res.replacedVersion !== null) {
        setBanner({
          type: 'info',
          text: `Uploaded v${res.document.activeVersion.versionNumber} of "${res.document.title}". Previous v${res.replacedVersion} is superseded and excluded from answers.`,
        });
      } else {
        setBanner({
          type: 'info',
          text: `Indexed "${res.document.title}" (${res.document.activeVersion.pageCount}p, ${res.document.activeVersion.tableCount} tables).`,
        });
      }
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Upload failed',
      });
    } finally {
      setUploading(false);
    }
  };

  const handleOpenOverview = async (docId: string) => {
    const res = await api.getDocument(docId);
    setOverviewDoc(res.document);
  };

  const handleActivateVersion = async (docId: string, versionId: string) => {
    const res = await api.activateVersion(docId, versionId);
    setOverviewDoc(res.document);
    await loadWorkspaceData();
    setBanner({
      type: 'info',
      text: `Restored v${res.document.activeVersion.versionNumber} as active for "${res.document.title}".`,
    });
  };

  const handleDeleteDocument = async (docId: string) => {
    await api.deleteDocument(docId);
    setSelectedDocIds((prev) => prev.filter((id) => id !== docId));
    if (inspectedCitation?.documentId === docId) {
      setInspectedCitation(null);
    }
    if (overviewDoc?.id === docId) {
      setOverviewDoc(null);
    }
    await loadWorkspaceData();
    if (activeSessionId) {
      const msgRes = await api.getSessionMessages(activeSessionId);
      setMessages(msgRes.messages);
    }
    setBanner({
      type: 'info',
      text: 'Document, all versions, search chunks, and raw files permanently deleted.',
    });
  };

  const handleSelectSession = async (sessionId: string) => {
    setActiveSessionId(sessionId);
    setInspectedCitation(null);
    const res = await api.getSessionMessages(sessionId);
    setMessages(res.messages);
  };

  const handleNewChat = () => {
    setActiveSessionId(null);
    setMessages([]);
    setInspectedCitation(null);
  };

  const handleDeleteSession = async (sessionId: string) => {
    await api.deleteSession(sessionId);
    if (activeSessionId === sessionId) {
      handleNewChat();
    }
    const sessionsRes = await api.listSessions();
    setSessions(sessionsRes.sessions);
  };

  const handleSendQuestion = async (question: string) => {
    const tempUserMsg: ChatMessageDTO = {
      id: `temp-${Date.now()}`,
      sessionId: activeSessionId ?? 'pending',
      role: 'user',
      content: question,
      abstained: false,
      confidence: null,
      providerUsed: null,
      citations: [],
      weakMatches: [],
      createdAt: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, tempUserMsg]);
    setIsStreaming(true);
    setStreamingText('');
    setStreamingCitations([]);

    try {
      let resolvedSessionId = activeSessionId ?? undefined;
      await api.streamChat(
        {
          question,
          sessionId: resolvedSessionId,
          documentIds: selectedDocIds.length > 0 ? selectedDocIds : undefined,
        },
        (event) => {
          if (event.type === 'meta') {
            resolvedSessionId = event.sessionId;
            setActiveSessionId(event.sessionId);
            setStreamingCitations(event.citations);
          } else if (event.type === 'token') {
            setStreamingText((prev) => prev + event.text);
          } else if (event.type === 'done') {
            setMessages((prev) => [...prev, event.message]);
            if (event.message.citations[0]) {
              setInspectedCitation(event.message.citations[0]);
            }
          } else if (event.type === 'error') {
            setBanner({ type: 'error', text: event.message });
          }
        },
      );
      const sessionsRes = await api.listSessions();
      setSessions(sessionsRes.sessions);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to answer question',
      });
    } finally {
      setIsStreaming(false);
      setStreamingText('');
      setStreamingCitations([]);
    }
  };

  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
        Loading workspace…
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex min-h-screen flex-col justify-center bg-slate-50 px-4 py-12">
        <div className="mx-auto grid w-full max-w-4xl gap-8 lg:grid-cols-2 lg:items-center">
          {/* Value props matching every user requirement */}
          <div className="space-y-6">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700 ring-1 ring-indigo-200">
                <ShieldCheck className="h-3.5 w-3.5" />
                ViralLens Document Intelligence
              </span>
              <h1 className="mt-3 text-3xl font-bold tracking-tight text-slate-900">
                Chat with your documents, without the guesswork.
              </h1>
              <p className="mt-2.5 text-sm leading-relaxed text-slate-600">
                Built from scratch for contracts, policies, manuals, and table-heavy PDFs where a
                wrong answer is worse than no answer.
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                <h3 className="mt-2 text-xs font-semibold text-slate-900">
                  Cited &amp; Abstaining
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Every answer links to exact page &amp; chunk evidence—or cleanly abstains when
                  evidence is missing.
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                <Lock className="h-4 w-4 text-indigo-600" />
                <h3 className="mt-2 text-xs font-semibold text-slate-900">Strictly Private</h3>
                <p className="mt-1 text-xs text-slate-500">
                  Per-user isolated storage, FTS index, and vector retrieval. Nobody else sees your
                  files.
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                <Layers className="h-4 w-4 text-sky-600" />
                <h3 className="mt-2 text-xs font-semibold text-slate-900">Version-Aware</h3>
                <p className="mt-1 text-xs text-slate-500">
                  Upload a newer version anytime—prior versions are superseded and excluded from
                  answers.
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                <Table2 className="h-4 w-4 text-amber-600" />
                <h3 className="mt-2 text-xs font-semibold text-slate-900">
                  Table-Ready &amp; Hard Delete
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Reconstructs PDF tables structurally, and permanently wipes files + vectors on
                  delete.
                </p>
              </div>
            </div>
          </div>

          {/* Auth Card */}
          <div className="rounded-2xl border border-slate-200 bg-white p-7 shadow-sm">
            <div className="mb-5 flex rounded-xl bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => {
                  setAuthMode('signup');
                  setAuthError(null);
                }}
                className={`flex-1 rounded-lg py-2 text-xs font-semibold transition ${
                  authMode === 'signup'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Create Account
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode('login');
                  setAuthError(null);
                }}
                className={`flex-1 rounded-lg py-2 text-xs font-semibold transition ${
                  authMode === 'login'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Sign In
              </button>
            </div>

            <form onSubmit={handleAuthSubmit} className="space-y-4">
              {authMode === 'signup' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700">Name</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Alex Rivera"
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700">Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@company.com"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">Password</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 8 characters"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              {authError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
                  {authError}
                </div>
              )}

              <button
                type="submit"
                disabled={authSubmitting}
                className="w-full rounded-xl bg-slate-900 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
              >
                {authSubmitting
                  ? 'Please wait…'
                  : authMode === 'signup'
                    ? 'Create Private Workspace'
                    : 'Sign In'}
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-50">
      {/* Top Navbar */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-slate-200 bg-white px-4 sm:px-6">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-white">
            <FileText className="h-4 w-4" />
          </div>
          <div>
            <span className="text-sm font-bold tracking-tight text-slate-900">
              ViralLens Docs
            </span>
            <span className="ml-2 hidden rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200 sm:inline-flex">
              Private Workspace
            </span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <span className="hidden text-xs text-slate-500 sm:inline">
            Signed in as <strong className="text-slate-800">{user.name}</strong> ({user.email})
          </span>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>
      </header>

      {/* Notification Banner */}
      {banner && (
        <div
          className={`flex items-center justify-between border-b px-4 py-2 text-xs ${
            banner.type === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : 'border-indigo-200 bg-indigo-50 text-indigo-800'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="ml-4 rounded p-0.5 opacity-70 hover:opacity-100"
          >
            <Trash2 className="hidden" />✕
          </button>
        </div>
      )}

      {/* 3-Pane Workspace */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <SidebarDocuments
          documents={documents}
          selectedDocIds={selectedDocIds}
          onToggleDocSelection={(docId) =>
            setSelectedDocIds((prev) =>
              prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId],
            )
          }
          onClearDocSelection={() => setSelectedDocIds([])}
          onUploadFile={handleUploadFile}
          onOpenOverview={handleOpenOverview}
          onDeleteDocument={handleDeleteDocument}
          uploading={uploading}
          sessions={sessions}
          activeSessionId={activeSessionId}
          onSelectSession={(id) => void handleSelectSession(id)}
          onNewChat={handleNewChat}
          onDeleteSession={handleDeleteSession}
        />

        <ChatPanel
          messages={messages}
          streamingText={streamingText}
          streamingCitations={streamingCitations}
          isStreaming={isStreaming}
          documents={documents}
          selectedDocIds={selectedDocIds}
          llmProviderLabel={llmProviderLabel}
          onSendQuestion={handleSendQuestion}
          onSelectCitation={(cit) => setInspectedCitation(cit)}
        />

        <CitationInspector
          citation={inspectedCitation}
          onClose={() => setInspectedCitation(null)}
        />
      </div>

      <DocumentOverviewModal
        doc={overviewDoc}
        onClose={() => setOverviewDoc(null)}
        onAskQuestion={(q, docId) => {
          setSelectedDocIds([docId]);
          void handleSendQuestion(q);
        }}
        onUploadNewVersion={(docId) => {
          const input = document.createElement('input');
          input.type = 'file';
          input.accept = '.pdf,.docx,.csv,.tsv,.md,.markdown,.txt';
          input.onchange = () => {
            const file = input.files?.[0];
            if (file) void handleUploadFile(file, docId);
          };
          input.click();
        }}
        onActivateVersion={handleActivateVersion}
      />
    </div>
  );
}
