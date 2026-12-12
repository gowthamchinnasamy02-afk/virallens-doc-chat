import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import multer from 'multer';
import { loadConfig, type AppConfig } from './config.js';
import { AppDatabase } from './db/database.js';
import { AuthService } from './services/authService.js';
import { EmbeddingService } from './services/embeddingService.js';
import { LlmService } from './services/llmService.js';
import { RetrievalService } from './services/retrievalService.js';
import { DocumentService } from './services/documentService.js';
import { RagService } from './services/ragService.js';
import { createAuthRouter } from './routes/auth.js';
import { createDocumentsRouter } from './routes/documents.js';
import { createChatRouter } from './routes/chat.js';
import { HttpError } from './errors.js';

export interface AppContext {
  app: express.Express;
  config: AppConfig;
  database: AppDatabase;
  documentService: DocumentService;
  ragService: RagService;
  authService: AuthService;
}

export function createApp(configOverrides: Partial<AppConfig> = {}): AppContext {
  const config = loadConfig(configOverrides);
  const database = new AppDatabase(config.dbPath);

  const authService = new AuthService(database, config.jwtSecret);
  const embeddingService = new EmbeddingService(config);
  const llmService = new LlmService(config);
  const retrievalService = new RetrievalService(database, embeddingService);
  const documentService = new DocumentService(
    database,
    config.storageDir,
    embeddingService,
    llmService,
  );
  const ragService = new RagService(database, retrievalService, llmService);

  const app = express();
  app.use(helmet());
  app.use(
    cors({
      origin: config.corsOrigin.split(',').map((o) => o.trim()),
      credentials: true,
    }),
  );
  app.use(cookieParser());
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      llmProvider: llmService.getProviderLabel(),
      embeddingProvider: embeddingService.resolveProviderKey(),
    });
  });

  app.use('/api/auth', createAuthRouter(authService, config.isProduction));
  app.use(
    '/api/documents',
    createDocumentsRouter(documentService, authService, config.maxUploadBytes),
  );
  app.use('/api/chat', createChatRouter(ragService, authService));

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    if (err instanceof multer.MulterError) {
      const message =
        err.code === 'LIMIT_FILE_SIZE'
          ? `File exceeds maximum allowed size (${Math.round(config.maxUploadBytes / (1024 * 1024))} MB).`
          : err.message;
      res.status(400).json({ error: message, code: 'UPLOAD_ERROR' });
      return;
    }
    console.error('[API Error]', err);
    const message = err instanceof Error ? err.message : 'Internal server error';
    res.status(500).json({ error: message, code: 'INTERNAL_ERROR' });
  });

  return { app, config, database, documentService, ragService, authService };
}
