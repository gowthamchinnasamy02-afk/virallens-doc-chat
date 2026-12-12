import type {
  ChatMessageDTO,
  ChatSessionDTO,
  ChatStreamEvent,
  DocumentDetailDTO,
  DocumentDTO,
  UserDTO,
} from '@virallens/shared';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      ...(init.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(init.headers ?? {}),
    },
  });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) message = data.error;
    } catch {
      // Keep default status message
    }
    throw new ApiError(res.status, message);
  }

  return (await res.json()) as T;
}

export const api = {
  health: () =>
    apiFetch<{ ok: boolean; llmProvider: string; embeddingProvider: string }>('/api/health'),

  me: () => apiFetch<{ user: UserDTO }>('/api/auth/me'),

  signup: (input: { name: string; email: string; password: string }) =>
    apiFetch<{ user: UserDTO }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  login: (input: { email: string; password: string }) =>
    apiFetch<{ user: UserDTO }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  logout: () => apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  listDocuments: () => apiFetch<{ documents: DocumentDTO[] }>('/api/documents'),

  getDocument: (id: string) => apiFetch<{ document: DocumentDetailDTO }>(`/api/documents/${id}`),

  uploadDocument: (file: File, targetDocumentId?: string) => {
    const form = new FormData();
    form.append('file', file);
    if (targetDocumentId) {
      form.append('targetDocumentId', targetDocumentId);
    }
    return apiFetch<{
      document: DocumentDetailDTO;
      replacedVersion: number | null;
      deduplicated: boolean;
    }>('/api/documents/upload', {
      method: 'POST',
      body: form,
    });
  },

  activateVersion: (docId: string, versionId: string) =>
    apiFetch<{ document: DocumentDetailDTO }>(
      `/api/documents/${docId}/versions/${versionId}/activate`,
      { method: 'POST' },
    ),

  deleteDocument: (id: string) =>
    apiFetch<{ deleted: boolean }>(`/api/documents/${id}`, { method: 'DELETE' }),

  downloadUrl: (docId: string, versionId?: string) =>
    `${API_URL}/api/documents/${docId}/download${versionId ? `?versionId=${encodeURIComponent(versionId)}` : ''}`,

  listSessions: () => apiFetch<{ sessions: ChatSessionDTO[] }>('/api/chat/sessions'),

  getSessionMessages: (sessionId: string) =>
    apiFetch<{ messages: ChatMessageDTO[] }>(`/api/chat/sessions/${sessionId}/messages`),

  deleteSession: (sessionId: string) =>
    apiFetch<{ deleted: boolean }>(`/api/chat/sessions/${sessionId}`, { method: 'DELETE' }),

  streamChat: async (
    payload: { question: string; sessionId?: string; documentIds?: string[] },
    onEvent: (event: ChatStreamEvent) => void,
  ): Promise<void> => {
    const res = await fetch(`${API_URL}/api/chat/stream`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!res.ok || !res.body) {
      let message = `Chat request failed (${res.status})`;
      try {
        const data = (await res.json()) as { error?: string };
        if (data.error) message = data.error;
      } catch {
        // Ignore parse error
      }
      throw new ApiError(res.status, message);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const frames = buffer.split('\n\n');
      buffer = frames.pop() ?? '';

      for (const frame of frames) {
        const line = frame
          .split('\n')
          .find((l) => l.startsWith('data:'));
        if (!line) continue;
        const json = line.slice('data:'.length).trim();
        if (!json) continue;
        onEvent(JSON.parse(json) as ChatStreamEvent);
      }
    }
  },
};
