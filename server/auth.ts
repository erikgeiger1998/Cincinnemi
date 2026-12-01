import { createHash, randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import type { Db } from './db.ts';
import { toUser, USER_COLUMNS, type User, type UserRow } from './users.ts';

export const SESSION_DAYS = 30;
export const MIN_PASSWORD = 10;
const SCRYPT = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };

function derive(password: string, salt: Buffer, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 32, options, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, SCRYPT);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, N, r, p, salt, key] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !key) return false;
  const expected = Buffer.from(key, 'base64');
  const actual = await derive(password, Buffer.from(salt, 'base64'), {
    N: Number(N),
    r: Number(r),
    p: Number(p),
    maxmem: SCRYPT.maxmem,
  });
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function safeEqual(a: string, b: string): boolean {
  const hash = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(hash(a), hash(b));
}

export function validateCredentials(username: unknown, password: unknown): string | null {
  if (typeof username !== 'string' || !/^[\p{L}\p{N}._-]{2,32}$/u.test(username)) {
    return 'Usernames use 2 to 32 letters, numbers, dots, dashes or underscores.';
  }
  return validatePassword(password);
}

export function validatePassword(password: unknown): string | null {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD || password.length > 200) {
    return `Passwords need at least ${MIN_PASSWORD} characters.`;
  }
  return null;
}

const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

export function createSession(db: Db, userId: number): string {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
    tokenHash(token),
    userId,
    now + SESSION_DAYS * 86_400_000,
  );
  return token;
}

export function sessionUser(db: Db, token: string | undefined): User | null {
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT ${USER_COLUMNS} FROM sessions
       JOIN users ON users.id = sessions.user_id
       WHERE sessions.token_hash = ? AND sessions.expires_at > ?`,
    )
    .get(tokenHash(token), Date.now()) as UserRow | undefined;
  return row ? toUser(row) : null;
}

export function endSession(db: Db, token: string): void {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash(token));
}

/** Signs a user out everywhere, optionally keeping the session making the request. */
export function endUserSessions(db: Db, userId: number, keepToken?: string): void {
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(
    userId,
    keepToken ? tokenHash(keepToken) : '',
  );
}

/** Fixed-window limiter for sign-in attempts. Held in memory on purpose. */
export class RateLimiter {
  #hits = new Map<string, { count: number; resetAt: number }>();
  #limit: number;
  #windowMs: number;

  constructor(limit: number, windowMs: number) {
    this.#limit = limit;
    this.#windowMs = windowMs;
  }

  /** Counts an attempt and reports whether it is still allowed. */
  allow(key: string, now = Date.now()): boolean {
    if (this.#hits.size > 10_000) {
      for (const [name, entry] of this.#hits) if (entry.resetAt <= now) this.#hits.delete(name);
    }
    let entry = this.#hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + this.#windowMs };
      this.#hits.set(key, entry);
    }
    entry.count++;
    return entry.count <= this.#limit;
  }

  /** Takes one attempt back, so that successful sign-ins are not counted against anyone. */
  forgive(key: string): void {
    const entry = this.#hits.get(key);
    if (entry && entry.count > 0) entry.count--;
  }

  reset(key: string): void {
    this.#hits.delete(key);
  }
}
