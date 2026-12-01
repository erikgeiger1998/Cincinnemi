import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { HttpError } from './http.ts';

/**
 * Settings an administrator can change in the app. A saved value wins over the
 * environment variable; the environment provides the value until then.
 */
const FIELDS = {
  tmdbKey: (v: unknown) => typeof v === 'string' && /^[\w.-]{0,600}$/.test(v),
  opensubtitlesKey: (v: unknown) => typeof v === 'string' && /^[\w.-]{0,200}$/.test(v),
  tmdbLanguage: (v: unknown) => typeof v === 'string' && /^[a-z]{2}(-[A-Z]{2})?$/.test(v),
  subtitleEncoding: (v: unknown) => typeof v === 'string' && isEncoding(v),
  maxTranscodes: (v: unknown) => isWhole(v, 1, 32),
  maxStreams: (v: unknown) => isWhole(v, 1, 100),
  scanIntervalMinutes: (v: unknown) => isWhole(v, 0, 10_080),
  hwaccel: (v: unknown) => v === 'auto' || v === 'off',
  allowDownloads: (v: unknown) => typeof v === 'boolean',
  previews: (v: unknown) => typeof v === 'boolean',
} satisfies Partial<Record<keyof Config, (value: unknown) => boolean>>;

type Field = keyof typeof FIELDS;

const MESSAGES: Record<Field, string> = {
  tmdbKey: 'That does not look like a TMDB key.',
  opensubtitlesKey: 'That does not look like an OpenSubtitles key.',
  tmdbLanguage: 'Write the language like en-US or hu-HU.',
  subtitleEncoding: 'That subtitle encoding is not known.',
  maxTranscodes: 'Video conversions must be a number from 1 to 32.',
  maxStreams: 'Streams must be a number from 1 to 100.',
  scanIntervalMinutes: 'The scan interval must be from 0 to 10080 minutes.',
  hwaccel: 'Choose automatic or off for the graphics card.',
  allowDownloads: 'Say whether downloads are allowed.',
  previews: 'Say whether previews are prepared.',
};

const isWhole = (v: unknown, min: number, max: number) =>
  Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

function isEncoding(name: string): boolean {
  try {
    new TextDecoder(name);
    return true;
  } catch {
    return false;
  }
}

export function applyStoredSettings(db: Db, config: Config): void {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  for (const { key, value } of rows) {
    if (!(key in FIELDS)) continue;
    const parsed: unknown = JSON.parse(value);
    if (FIELDS[key as Field](parsed)) Object.assign(config, { [key]: parsed });
  }
}

export function updateSettings(db: Db, config: Config, patch: Record<string, unknown>): void {
  const changes = Object.entries(patch).filter(([key]) => key in FIELDS) as [Field, unknown][];
  for (const [key, value] of changes) {
    if (!FIELDS[key](value)) throw new HttpError(400, MESSAGES[key]);
  }
  const save = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  );
  for (const [key, value] of changes) save.run(key, JSON.stringify(value));
  applyStoredSettings(db, config);
}

/** The keys are never sent back to the browser. */
export const publicSettings = (config: Config) => ({
  tmdbKeySet: Boolean(config.tmdbKey),
  opensubtitlesKeySet: Boolean(config.opensubtitlesKey),
  tmdbLanguage: config.tmdbLanguage,
  subtitleEncoding: config.subtitleEncoding,
  maxTranscodes: config.maxTranscodes,
  maxStreams: config.maxStreams,
  scanIntervalMinutes: config.scanIntervalMinutes,
  hwaccel: config.hwaccel,
  allowDownloads: config.allowDownloads,
  previews: config.previews,
});
