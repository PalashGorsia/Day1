import type { RequestHandler } from 'express';
import { verifyToken } from '../services/auth.service';
import { UnauthorizedError } from '../utils/errors';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: { id: string; email: string };
    }
  }
}

/** Requires `Authorization: Bearer <jwt>`; attaches req.user. */
export const requireAuth: RequestHandler = (req, _res, next) => {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) throw new UnauthorizedError();
  const payload = verifyToken(header.slice(7));
  req.user = { id: payload.sub, email: payload.email };
  next();
};

export function currentUserId(req: Express.Request): string {
  if (!req.user) throw new UnauthorizedError();
  return req.user.id;
}
