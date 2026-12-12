import { Router } from 'express';
import { LoginSchema, SignupSchema } from '@virallens/shared';
import type { AuthService } from '../services/authService.js';
import {
  AUTH_COOKIE_NAME,
  createAuthMiddleware,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import { HttpError } from '../errors.js';

export function createAuthRouter(authService: AuthService, isProduction: boolean): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(authService);

  const setAuthCookie = (res: import('express').Response, token: string): void => {
    res.cookie(AUTH_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProduction,
      maxAge: 7 * 24 * 60 * 60 * 1000,
      path: '/',
    });
  };

  router.post('/signup', (req, res, next) => {
    try {
      const parsed = SignupSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input', 'VALIDATION');
      }
      const { user, token } = authService.signup(parsed.data);
      setAuthCookie(res, token);
      res.status(201).json({ user, token });
    } catch (err) {
      next(err);
    }
  });

  router.post('/login', (req, res, next) => {
    try {
      const parsed = LoginSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input', 'VALIDATION');
      }
      const { user, token } = authService.login(parsed.data);
      setAuthCookie(res, token);
      res.json({ user, token });
    } catch (err) {
      next(err);
    }
  });

  router.post('/logout', (_req, res) => {
    res.clearCookie(AUTH_COOKIE_NAME, { path: '/' });
    res.json({ ok: true });
  });

  router.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  return router;
}
