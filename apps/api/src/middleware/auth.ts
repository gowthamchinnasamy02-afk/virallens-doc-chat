import type { Request, Response, NextFunction } from 'express';
import type { UserDTO } from '@virallens/shared';
import type { AuthService } from '../services/authService.js';
import { HttpError } from '../errors.js';

export const AUTH_COOKIE_NAME = 'vl_token';

export interface AuthenticatedRequest extends Request {
  user?: UserDTO;
}

export function extractTokenFromRequest(req: Request): string | null {
  const cookieToken = req.cookies?.[AUTH_COOKIE_NAME] as string | undefined;
  if (cookieToken) {
    return cookieToken;
  }
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice('Bearer '.length).trim();
  }
  return null;
}

export function createAuthMiddleware(authService: AuthService) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction): void => {
    const token = extractTokenFromRequest(req);
    if (!token) {
      next(new HttpError(401, 'Authentication required.', 'UNAUTHORIZED'));
      return;
    }

    const payload = authService.verifyToken(token);
    const user = authService.getUserById(payload.sub);
    if (!user) {
      next(new HttpError(401, 'Account no longer exists.', 'UNAUTHORIZED'));
      return;
    }

    req.user = user;
    next();
  };
}
