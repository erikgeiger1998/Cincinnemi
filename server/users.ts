import { createHash, randomBytes } from 'node:crypto';
import type { Db } from './db.ts';
import { APP_LANGUAGES, LANGUAGE_CODES } from './languages.ts';

export const AVATAR_COUNT = 12;
const REMEMBER_MS = 90 * 86_400_000;
const PROFILES_PER_DEVICE = 10;

export interface Preferences {
  /** Empty means the file's own default. */
  audioLanguage: string;
  /** Empty means subtitles off. */
  subtitleLanguage: string;
  autoplayNext: boolean;
  /** Whether previews play by themselves on the home page and over posters. */
  autoplayPreviews: boolean;
  /** Languages fetched from OpenSubtitles when a title lacks them. */
  downloadLanguages: string[];
  /** Language of the interface and of titles. Empty keeps the server's description language. */
  appLanguage: string;
  /** How subtitles are drawn. */
  subtitleSize: string;
  subtitleHeight: string;
  subtitleColor: string;
}

/** The choices for each look of subtitles; the first is not the default, see below. */
export const SUBTITLE_LOOKS = {
  subtitleSize: ['small', 'medium', 'large', 'huge'],
  subtitleHeight: ['low', 'normal', 'high', 'highest'],
  subtitleColor: ['white', 'yellow', 'cyan', 'green'],
} as const;

export interface User {
  id: number;
  username: string;
  name: string;
  avatar: number;
  isAdmin: boolean;
  preferences: Preferences;
}

export interface UserRow {
  id: number;
  username: string;
  display_name: string | null;
  avatar: number;
  is_admin: number;
  preferences: string;
}

export const USER_COLUMNS =
  'users.id, users.username, users.display_name, users.avatar, users.is_admin, users.preferences';

export function toUser(row: UserRow): User {
  const stored = JSON.parse(row.preferences) as Partial<Preferences>;
  return {
    id: row.id,
    username: row.username,
    name: row.display_name || row.username,
    avatar: row.avatar,
    isAdmin: row.is_admin === 1,
    preferences: {
      audioLanguage: '', subtitleLanguage: '', autoplayNext: true, autoplayPreviews: true, downloadLanguages: ['en'],
      appLanguage: '',
      subtitleSize: 'medium', subtitleHeight: 'normal', subtitleColor: 'white',
      ...stored,
    },
  };
}

export function findUser(db: Db, id: number): User | null {
  const row = db.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`).get(id) as UserRow | undefined;
  return row ? toUser(row) : null;
}

export function listUsers(db: Db): User[] {
  const rows = db
    .prepare(`SELECT ${USER_COLUMNS} FROM users ORDER BY lower(COALESCE(display_name, username))`)
    .all() as unknown as UserRow[];
  return rows.map(toUser);
}

export const adminCount = (db: Db) =>
  (db.prepare('SELECT COUNT(*) AS n FROM users WHERE is_admin = 1').get() as { n: number }).n;

/** Returns the cleaned value, or null when it is not acceptable. */
export function cleanName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.replace(/\s+/g, ' ').trim();
  return name.length >= 1 && name.length <= 32 && !/\p{C}/u.test(name) ? name : null;
}

export const validAvatar = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) < AVATAR_COUNT;

export function mergePreferences(current: Preferences, patch: unknown): Preferences | null {
  if (typeof patch !== 'object' || !patch) return null;
  const next = { ...current };
  const { audioLanguage, subtitleLanguage, autoplayNext, autoplayPreviews, downloadLanguages, appLanguage } =
    patch as Record<string, unknown>;
  const language = (value: unknown) => value === '' || LANGUAGE_CODES.includes(value as string);
  if (audioLanguage !== undefined) {
    if (!language(audioLanguage)) return null;
    next.audioLanguage = audioLanguage as string;
  }
  if (subtitleLanguage !== undefined) {
    if (!language(subtitleLanguage)) return null;
    next.subtitleLanguage = subtitleLanguage as string;
  }
  if (autoplayNext !== undefined) {
    if (typeof autoplayNext !== 'boolean') return null;
    next.autoplayNext = autoplayNext;
  }
  if (autoplayPreviews !== undefined) {
    if (typeof autoplayPreviews !== 'boolean') return null;
    next.autoplayPreviews = autoplayPreviews;
  }
  if (appLanguage !== undefined) {
    if (appLanguage !== '' && !Object.hasOwn(APP_LANGUAGES, appLanguage as string)) return null;
    next.appLanguage = appLanguage as string;
  }
  for (const [name, choices] of Object.entries(SUBTITLE_LOOKS)) {
    const value = (patch as Record<string, unknown>)[name];
    if (value === undefined) continue;
    if (!(choices as readonly unknown[]).includes(value)) return null;
    (next as unknown as Record<string, unknown>)[name] = value;
  }
  if (downloadLanguages !== undefined) {
    const valid =
      Array.isArray(downloadLanguages) && downloadLanguages.length <= 5 &&
      downloadLanguages.every((code) => LANGUAGE_CODES.includes(code as string));
    if (!valid) return null;
    next.downloadLanguages = [...new Set(downloadLanguages as string[])];
  }
  return next;
}

// ---- Profiles remembered on a device, for the "Who's watching?" screen ----

export const newDeviceToken = () => randomBytes(32).toString('base64url');
const deviceHash = (token: string) => createHash('sha256').update(token).digest('hex');

export function rememberProfile(db: Db, device: string, userId: number): void {
  const hash = deviceHash(device);
  db.prepare(
    `INSERT INTO device_profiles (device_hash, user_id, last_used) VALUES (?, ?, ?)
     ON CONFLICT(device_hash, user_id) DO UPDATE SET last_used = excluded.last_used`,
  ).run(hash, userId, Date.now());
  db.prepare('DELETE FROM device_profiles WHERE last_used < ?').run(Date.now() - REMEMBER_MS);
  db.prepare(
    `DELETE FROM device_profiles WHERE device_hash = ? AND user_id NOT IN (
       SELECT user_id FROM device_profiles WHERE device_hash = ? ORDER BY last_used DESC LIMIT ?)`,
  ).run(hash, hash, PROFILES_PER_DEVICE);
}

export function deviceProfiles(db: Db, device: string | undefined): User[] {
  if (!device) return [];
  const rows = db
    .prepare(
      `SELECT ${USER_COLUMNS} FROM device_profiles JOIN users ON users.id = device_profiles.user_id
       WHERE device_hash = ? AND last_used >= ?
       ORDER BY lower(COALESCE(display_name, username))`,
    )
    .all(deviceHash(device), Date.now() - REMEMBER_MS) as unknown as UserRow[];
  return rows.map(toUser);
}

export function forgetProfile(db: Db, device: string, userId: number): void {
  db.prepare('DELETE FROM device_profiles WHERE device_hash = ? AND user_id = ?').run(deviceHash(device), userId);
}

/** Makes every other device ask for this user's password again. */
export function forgetUserDevices(db: Db, userId: number, keepDevice?: string): void {
  db.prepare('DELETE FROM device_profiles WHERE user_id = ? AND device_hash != ?').run(
    userId,
    keepDevice ? deviceHash(keepDevice) : '',
  );
}
