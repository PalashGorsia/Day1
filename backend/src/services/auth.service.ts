/**
 * Email + password authentication with bcrypt hashes and stateless JWTs.
 */
import bcrypt from 'bcryptjs';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { env } from '../config/env';
import { query } from '../databases/postgres';
import { ConflictError, UnauthorizedError } from '../utils/errors';

export interface PublicUser {
  id: string;
  email: string;
  name: string;
}

export interface AuthTokenPayload {
  sub: string;
  email: string;
}

function signToken(user: PublicUser): string {
  return jwt.sign({ sub: user.id, email: user.email } satisfies AuthTokenPayload, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN as SignOptions['expiresIn'],
  });
}

export async function register(email: string, name: string, password: string) {
  const normalized = email.trim().toLowerCase();
  const existing = await query('SELECT 1 FROM users WHERE email = $1', [normalized]);
  if (existing.length) throw new ConflictError('An account with this email already exists');

  const hash = await bcrypt.hash(password, 12);
  const [user] = await query<PublicUser>(
    'INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id, email, name',
    [normalized, name.trim(), hash],
  );
  return { user: user!, token: signToken(user!) };
}

export async function login(email: string, password: string) {
  const [row] = await query<PublicUser & { password_hash: string }>(
    'SELECT id, email, name, password_hash FROM users WHERE email = $1',
    [email.trim().toLowerCase()],
  );
  // Same error for unknown email and wrong password (no account enumeration).
  if (!row || !(await bcrypt.compare(password, row.password_hash))) {
    throw new UnauthorizedError('Invalid email or password');
  }
  const user: PublicUser = { id: row.id, email: row.email, name: row.name };
  return { user, token: signToken(user) };
}

export function verifyToken(token: string): AuthTokenPayload {
  try {
    return jwt.verify(token, env.JWT_SECRET) as AuthTokenPayload;
  } catch {
    throw new UnauthorizedError('Invalid or expired token');
  }
}

export async function getUser(userId: string): Promise<PublicUser> {
  const [user] = await query<PublicUser>('SELECT id, email, name FROM users WHERE id = $1', [userId]);
  if (!user) throw new UnauthorizedError('User no longer exists');
  return user;
}
