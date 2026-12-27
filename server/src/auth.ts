import { createHash, randomBytes } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { q } from './db.js';
import { config } from './config.js';
import { shownName } from './services/names.js';
import { grouped } from './services/shared.js';

export interface AuthUser {
  id: number;
  email: string;
  name: string;
  role: 'fan' | 'admin';
}
declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

/** An account as everybody may see it: the name is the one other people see (services/names.ts). */
export const publicUser = (u: any): AuthUser => ({ id: u.id, email: u.email, name: shownName(u), role: u.role });
/** Every login has a token of its own (jwtid), so that logging out ends that one and no other. */
export const signToken = (u: AuthUser) =>
  jwt.sign({ sub: u.id, role: u.role }, config.jwtSecret, { expiresIn: '7d', jwtid: randomBytes(9).toString('base64url') });

/**
 * bcrypt runs on Node's four worker threads, so hashing never holds up the match. DNS
 * look-ups need those threads too (the AI, the database), so two hashes at a time at most.
 */
let hashing = 0;
const waiting: (() => void)[] = [];
async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (hashing === 2) await new Promise<void>((go) => waiting.push(go));
  else hashing++;
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else hashing--;
  }
}

export async function signup(email: string, password: string, name: string) {
  const hash = await inTurn(() => bcrypt.hash(password, 10));
  // Role is never taken from the request: every signup is a fan.
  const r = await q(
    `INSERT INTO users (email, name, password_hash, role) VALUES (lower($1), $2, $3, 'fan')
     ON CONFLICT (email) DO NOTHING RETURNING *`,
    [email, name, hash],
  );
  if (!r.rowCount) return null;
  return publicUser(r.rows[0]);
}

const NO_USER_HASH = bcrypt.hashSync('no such user', 10);

export async function login(email: string, password: string) {
  const r = await q('SELECT * FROM users WHERE email = lower($1)', [email]);
  const u = r.rows[0];
  // Always do one bcrypt compare, so the reply time doesn't reveal which emails have accounts.
  const ok = await inTurn(() => bcrypt.compare(password, u?.password_hash ?? NO_USER_HASH));
  if (!u || !ok) return null;
  return publicUser(u);
}

export async function ensureAdmin() {
  const hash = await bcrypt.hash(config.adminPassword, 10);
  await q(
    `INSERT INTO users (email, name, password_hash, role) VALUES (lower($1), 'Admin', $2, 'admin')
     ON CONFLICT (email) DO UPDATE SET role = 'admin', password_hash = EXCLUDED.password_hash`,
    [config.adminEmail, hash],
  );
}

/** What is kept of a token that was logged out: enough to know it again, not to use it. */
const markOf = (token: string) => createHash('sha256').update(token).digest('base64url');
/**
 * The accounts behind the tokens, read together when a crowd arrives together. Null if the account
 * is gone, or if this token was logged out: the others of the same account stay good.
 */
const accountOf = grouped(async (asks: { id: number; token: string }[]): Promise<(AuthUser | null)[]> => {
  const marks = asks.map((a) => markOf(a.token));
  const r = await q(
    `SELECT u.*, ARRAY(SELECT mark FROM logged_out WHERE mark = ANY($2::text[])) AS logged_out FROM users u WHERE u.id = ANY($1::int[])`,
    [asks.map((a) => a.id), marks],
  );
  const found = new Map(r.rows.map((u) => [u.id, publicUser(u)])),
    out = new Set<string>(r.rows[0]?.logged_out);
  return asks.map((a, i) => (out.has(marks[i]) ? null : (found.get(a.id) ?? null)));
});

/** From now on this token is worth nothing, wherever a copy of it may be. */
export async function logout(req: Request) {
  const token = bearer(req),
    until = (jwt.decode(token) as { exp?: number } | null)?.exp ?? Date.now() / 1000 + 7 * 86_400;
  await q('INSERT INTO logged_out (mark, until) VALUES ($1, to_timestamp($2)) ON CONFLICT DO NOTHING', [markOf(token), until]);
}
export const forgetOldLogouts = () => q('DELETE FROM logged_out WHERE until < now()');

/** The token of an Authorization header. The word before it is "Bearer" in any case (RFC 7235). */
const bearer = (req: Request) => /^bearer +(\S+)$/i.exec(req.headers.authorization?.trim() ?? '')?.[1] ?? '';

/** Whose valid token this is, or null. Enough for reading what is public anyway; anything else uses requireAuth. */
export function tokenUserId(req: Request): number | null {
  try {
    const token = bearer(req);
    return token ? Number((jwt.verify(token, config.jwtSecret) as unknown as { sub: number }).sub) : null;
  } catch {
    return null;
  }
}

/** Verifies the Bearer token and loads the user (role comes from the DB, not the token). */
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = bearer(req);
  if (!token) return res.status(401).json({ error: 'Missing bearer token' });
  let payload: { sub: number };
  try {
    payload = jwt.verify(token, config.jwtSecret) as unknown as { sub: number };
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
  try {
    const user = await accountOf({ id: payload.sub, token });
    if (!user) return res.status(401).json({ error: 'Logged out, or the account is gone' });
    req.user = user;
  } catch (e) {
    return next(e);
  } // a database hiccup is a 500, not "log in again"
  next();
}

/** The signed-in user if a valid token is sent, else null (for routes that are public). */
export async function optionalUser(req: Request): Promise<AuthUser | null> {
  const id = tokenUserId(req);
  return id === null ? null : accountOf({ id, token: bearer(req) }).catch(() => null);
}

export function requireRole(role: 'admin') {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.user?.role !== role) return res.status(403).json({ error: 'Admin only' });
    next();
  };
}
