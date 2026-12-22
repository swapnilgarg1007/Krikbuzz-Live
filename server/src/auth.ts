import type { Request, Response, NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { q } from './db.js';
import { config } from './config.js';

export interface AuthUser { id: number; email: string; name: string; role: 'fan' | 'admin' }
declare global { namespace Express { interface Request { user?: AuthUser } } }

export const publicUser = (u: any): AuthUser => ({ id: u.id, email: u.email, name: u.name, role: u.role });
export const signToken = (u: AuthUser) => jwt.sign({ sub: u.id, role: u.role }, config.jwtSecret, { expiresIn: '7d' });

export async function signup(email: string, password: string, name: string) {
  const hash = await bcrypt.hash(password, 10);
  // Role is never taken from the request: every signup is a fan.
  const r = await q(
    `INSERT INTO users (email, name, password_hash, role) VALUES (lower($1), $2, $3, 'fan')
     ON CONFLICT (email) DO NOTHING RETURNING *`, [email, name, hash]);
  if (!r.rowCount) return null;
  return publicUser(r.rows[0]);
}

const NO_USER_HASH = bcrypt.hashSync('no such user', 10);

export async function login(email: string, password: string) {
  const r = await q('SELECT * FROM users WHERE email = lower($1)', [email]);
  const u = r.rows[0];
  // Always do one bcrypt compare, so the reply time doesn't reveal which emails have accounts.
  const ok = await bcrypt.compare(password, u?.password_hash ?? NO_USER_HASH);
  if (!u || !ok) return null;
  return publicUser(u);
}

export async function ensureAdmin() {
  const hash = await bcrypt.hash(config.adminPassword, 10);
  await q(
    `INSERT INTO users (email, name, password_hash, role) VALUES (lower($1), 'Admin', $2, 'admin')
     ON CONFLICT (email) DO UPDATE SET role = 'admin', password_hash = EXCLUDED.password_hash`,
    [config.adminEmail, hash]);
}

/** Verifies the Bearer token and loads the user (role comes from the DB, not the token). */
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const h = req.headers.authorization ?? '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!token) return res.status(401).json({ error: 'Missing bearer token' });
  let payload: { sub: number };
  try { payload = jwt.verify(token, config.jwtSecret) as unknown as { sub: number }; }
  catch { return res.status(401).json({ error: 'Invalid or expired token' }); }
  try {
    const r = await q('SELECT * FROM users WHERE id = $1', [payload.sub]);
    if (!r.rowCount) return res.status(401).json({ error: 'User not found' });
    req.user = publicUser(r.rows[0]);
  } catch (e) { return next(e); } // a database hiccup is a 500, not "log in again"
  next();
}

/** The signed-in user if a valid token is sent, else null (for routes that are public). */
export async function optionalUser(req: Request): Promise<AuthUser | null> {
  const h = req.headers.authorization ?? '';
  if (!h.startsWith('Bearer ')) return null;
  try {
    const payload = jwt.verify(h.slice(7), config.jwtSecret) as unknown as { sub: number };
    const r = await q('SELECT * FROM users WHERE id = $1', [payload.sub]);
    return r.rowCount ? publicUser(r.rows[0]) : null;
  } catch {
    return null;
  }
}

export function requireRole(role: 'admin') {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.user?.role !== role) return res.status(403).json({ error: 'Admin only' });
    next();
  };
}
