import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import * as c from '../controllers/auth.controller';
import { requireAuth } from '../middleware/auth';
import { validateBody } from '../middleware/validate';

const authLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false });

export const authRouter = Router();
authRouter.post('/register', authLimiter, validateBody(c.RegisterSchema), c.register);
authRouter.post('/login', authLimiter, validateBody(c.LoginSchema), c.login);
authRouter.get('/me', requireAuth, c.me);
