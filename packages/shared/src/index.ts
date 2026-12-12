import { z } from 'zod';

export const SignupSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(80),
  email: z.string().trim().email('Valid email is required').max(200),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

export const LoginSchema = z.object({
  email: z.string().trim().email('Valid email is required'),
  password: z.string().min(1, 'Password is required'),
});

export const ChatQuerySchema = z.object({
  sessionId: z.string().uuid().optional(),
  question: z.string().trim().min(1, 'Question cannot be empty').max(4000),
  documentIds: z.array(z.string().uuid()).optional(),
});

export type SignupInput = z.infer<typeof SignupSchema>;
export type LoginInput = z.infer<typeof LoginSchema>;
export type ChatQueryInput = z.infer<typeof ChatQuerySchema>;

export interface UserDTO {
  id: string;
  name: string;
  email: string;
  createdAt: string;
}

export interface DocumentVersionDTO {
  id: string;
  documentId: string;
  versionNumber: number;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  checksumSha256: string;
  isActive: boolean;
  pageCount: number;
  wordCount: number;
  tableCount: number;
  chunkCount: number;
  summary: string;
  topics: string[];
  headings: string[];
  suggestedQuestions: string[];
  createdAt: string;
  supersededAt: string | null;
}

export interface DocumentDTO {
  id: string;
  title: string;
  normalizedKey: string;
  activeVersion: DocumentVersionDTO;
  versionCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentDetailDTO extends DocumentDTO {
  versions: DocumentVersionDTO[];
}

export interface CitationDTO {
  index: number; // 1-based [S1], [S2], ...
  chunkId: string;
  documentId: string;
  documentTitle: string;
  versionId: string;
  versionNumber: number;
  pageStart: number;
  pageEnd: number;
  sectionHeading: string | null;
  hasTable: boolean;
  snippet: string;
  fullContent: string;
  score: number;
}

export type GroundingConfidence = 'high' | 'medium' | 'abstained';

export interface ChatMessageDTO {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant';
  content: string;
  abstained: boolean;
  confidence: GroundingConfidence | null;
  providerUsed: string | null;
  citations: CitationDTO[];
  weakMatches: CitationDTO[];
  createdAt: string;
}

export interface ChatSessionDTO {
  id: string;
  title: string;
  documentIds: string[];
  createdAt: string;
  updatedAt: string;
}

export type ChatStreamEvent =
  | { type: 'meta'; sessionId: string; citations: CitationDTO[]; weakMatches: CitationDTO[]; providerUsed: string }
  | { type: 'token'; text: string }
  | { type: 'done'; message: ChatMessageDTO }
  | { type: 'error'; message: string };
