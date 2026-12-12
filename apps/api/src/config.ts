import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import dotenv from 'dotenv';

// Load root .env if present (monorepo root is two levels up from apps/api)
const rootEnvPath = path.resolve(process.cwd(), '../../.env');
const localEnvPath = path.resolve(process.cwd(), '.env');
if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
} else if (fs.existsSync(localEnvPath)) {
  dotenv.config({ path: localEnvPath });
}

export type LlmProviderOption =
  | 'auto'
  | 'openai'
  | 'gemini'
  | 'anthropic'
  | 'ollama'
  | 'extractive';

export interface AppConfig {
  port: number;
  corsOrigin: string;
  jwtSecret: string;
  dataDir: string;
  storageDir: string;
  dbPath: string;
  maxUploadBytes: number;
  llmProvider: LlmProviderOption;
  openaiApiKey: string;
  openaiChatModel: string;
  openaiEmbedModel: string;
  geminiApiKey: string;
  geminiChatModel: string;
  geminiEmbedModel: string;
  anthropicApiKey: string;
  anthropicChatModel: string;
  ollamaBaseUrl: string;
  ollamaChatModel: string;
  ollamaEmbedModel: string;
  isProduction: boolean;
}

function resolveJwtSecret(dataDir: string, isProduction: boolean): string {
  const fromEnv = process.env.JWT_SECRET?.trim();
  if (fromEnv && fromEnv !== 'change-this-in-production-to-a-long-random-string') {
    return fromEnv;
  }
  if (isProduction) {
    throw new Error('JWT_SECRET must be set to a strong secret in production.');
  }
  fs.mkdirSync(dataDir, { recursive: true });
  const secretFile = path.join(dataDir, '.dev-jwt-secret');
  if (fs.existsSync(secretFile)) {
    return fs.readFileSync(secretFile, 'utf8').trim();
  }
  const generated = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(secretFile, generated, { encoding: 'utf8', mode: 0o600 });
  return generated;
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const isProduction = process.env.NODE_ENV === 'production';
  const defaultRoot = fs.existsSync(path.resolve(process.cwd(), 'apps/api'))
    ? process.cwd()
    : path.resolve(process.cwd(), '../..');

  const dataDir = path.resolve(
    overrides.dataDir ?? process.env.DATA_DIR ?? path.join(defaultRoot, 'data'),
  );
  const storageDir = path.resolve(
    overrides.storageDir ?? process.env.STORAGE_DIR ?? path.join(defaultRoot, 'storage'),
  );

  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(storageDir, { recursive: true });

  const dbPath = overrides.dbPath ?? path.join(dataDir, 'virallens.sqlite');
  const jwtSecret = overrides.jwtSecret ?? resolveJwtSecret(dataDir, isProduction);

  return {
    port: overrides.port ?? Number(process.env.PORT ?? 4000),
    corsOrigin: overrides.corsOrigin ?? process.env.CORS_ORIGIN ?? 'http://localhost:3000',
    jwtSecret,
    dataDir,
    storageDir,
    dbPath,
    maxUploadBytes: overrides.maxUploadBytes ?? 25 * 1024 * 1024, // 25 MB
    llmProvider:
      overrides.llmProvider ?? ((process.env.LLM_PROVIDER as LlmProviderOption) || 'auto'),
    openaiApiKey: overrides.openaiApiKey ?? process.env.OPENAI_API_KEY?.trim() ?? '',
    openaiChatModel:
      overrides.openaiChatModel ?? process.env.OPENAI_CHAT_MODEL?.trim() ?? 'gpt-4o-mini',
    openaiEmbedModel:
      overrides.openaiEmbedModel ??
      process.env.OPENAI_EMBED_MODEL?.trim() ??
      'text-embedding-3-small',
    geminiApiKey: overrides.geminiApiKey ?? process.env.GEMINI_API_KEY?.trim() ?? '',
    geminiChatModel:
      overrides.geminiChatModel ?? process.env.GEMINI_CHAT_MODEL?.trim() ?? 'gemini-2.5-flash',
    geminiEmbedModel:
      overrides.geminiEmbedModel ??
      process.env.GEMINI_EMBED_MODEL?.trim() ??
      'text-embedding-004',
    anthropicApiKey: overrides.anthropicApiKey ?? process.env.ANTHROPIC_API_KEY?.trim() ?? '',
    anthropicChatModel:
      overrides.anthropicChatModel ??
      process.env.ANTHROPIC_CHAT_MODEL?.trim() ??
      'claude-3-5-haiku-latest',
    ollamaBaseUrl:
      overrides.ollamaBaseUrl ?? process.env.OLLAMA_BASE_URL?.trim() ?? 'http://localhost:11434',
    ollamaChatModel:
      overrides.ollamaChatModel ?? process.env.OLLAMA_CHAT_MODEL?.trim() ?? 'llama3.1',
    ollamaEmbedModel:
      overrides.ollamaEmbedModel ??
      process.env.OLLAMA_EMBED_MODEL?.trim() ??
      'nomic-embed-text',
    isProduction,
  };
}
