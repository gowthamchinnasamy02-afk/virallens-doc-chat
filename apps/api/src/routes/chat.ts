import { Router } from 'express';
import { ChatQuerySchema, type ChatStreamEvent } from '@virallens/shared';
import type { RagService } from '../services/ragService.js';
import type { AuthService } from '../services/authService.js';
import { createAuthMiddleware, type AuthenticatedRequest } from '../middleware/auth.js';
import { HttpError } from '../errors.js';

export function createChatRouter(ragService: RagService, authService: AuthService): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(authService);

  router.use(requireAuth);

  router.get('/sessions', (req: AuthenticatedRequest, res, next) => {
    try {
      const sessions = ragService.listSessions(req.user!.id);
      res.json({ sessions });
    } catch (err) {
      next(err);
    }
  });

  router.get('/sessions/:id/messages', (req: AuthenticatedRequest, res, next) => {
    try {
      const messages = ragService.getSessionMessages(req.user!.id, String(req.params.id));
      res.json({ messages });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/sessions/:id', (req: AuthenticatedRequest, res, next) => {
    try {
      ragService.deleteSession(req.user!.id, String(req.params.id));
      res.json({ deleted: true });
    } catch (err) {
      next(err);
    }
  });

  router.post('/query', async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = ChatQuerySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid query', 'VALIDATION');
      }
      const result = await ragService.answerQuestion({
        userId: req.user!.id,
        question: parsed.data.question,
        sessionId: parsed.data.sessionId,
        documentIds: parsed.data.documentIds,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/stream', async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = ChatQuerySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid query', 'VALIDATION');
      }

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const emit = (event: ChatStreamEvent): void => {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      };

      const result = await ragService.answerQuestion({
        userId: req.user!.id,
        question: parsed.data.question,
        sessionId: parsed.data.sessionId,
        documentIds: parsed.data.documentIds,
        onMeta: (meta) => {
          emit({ type: 'meta', ...meta });
        },
        onToken: (text) => {
          emit({ type: 'token', text });
        },
      });

      emit({ type: 'done', message: result.assistantMessage });
      res.end();
    } catch (err) {
      if (res.headersSent) {
        const message = err instanceof Error ? err.message : 'Streaming failed';
        res.write(`data: ${JSON.stringify({ type: 'error', message })}\n\n`);
        res.end();
      } else {
        next(err);
      }
    }
  });

  return router;
}
