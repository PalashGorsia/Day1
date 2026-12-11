import type { Request, Response } from 'express';
import { z } from 'zod';
import * as auth from '../services/auth.service';
import { currentUserId } from '../middleware/auth';

export const RegisterSchema = z.object({
  email: z.string().trim().email().max(200),
  name: z.string().trim().min(1).max(100),
  password: z.string().min(8, 'Password must be at least 8 characters').max(200),
});

export const LoginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

export async function register(req: Request, res: Response) {
  const { email, name, password } = req.body as z.infer<typeof RegisterSchema>;
  res.status(201).json(await auth.register(email, name, password));
}

export async function login(req: Request, res: Response) {
  const { email, password } = req.body as z.infer<typeof LoginSchema>;
  res.json(await auth.login(email, password));
}

export async function me(req: Request, res: Response) {
  res.json({ user: await auth.getUser(currentUserId(req)) });
}
