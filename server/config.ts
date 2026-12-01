import { delimiter, resolve } from 'node:path';

export interface Config {
  host: string;
  port: number;
  dataDir: string;
  webDir: string;
  movieDirs: string[];
  showDirs: string[];
  /** Set only when a reverse proxy you control is in front of the server. */
  trustProxy: boolean;
  secureCookies: 'auto' | 'always' | 'never';
  tmdbKey: string;
  tmdbLanguage: string;
  subtitleEncoding: string;
  maxTranscodes: number;
  scanIntervalMinutes: number;
  ffmpeg: string;
  ffprobe: string;
}

function dirs(value: string | undefined): string[] {
  return (value ?? '')
    .split(delimiter)
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => resolve(entry));
}

function integer(value: string | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`Invalid number "${value}": expected an integer from ${min} to ${max}.`);
  }
  return parsed;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const secure = env.CINCINNEMI_SECURE_COOKIES ?? 'auto';
  if (secure !== 'auto' && secure !== 'always' && secure !== 'never') {
    throw new Error('CINCINNEMI_SECURE_COOKIES must be auto, always or never.');
  }
  const subtitleEncoding = env.CINCINNEMI_SUBTITLE_ENCODING || 'windows-1252';
  new TextDecoder(subtitleEncoding); // throws early on an unknown encoding

  return {
    host: env.CINCINNEMI_HOST || '0.0.0.0',
    port: integer(env.CINCINNEMI_PORT, 8484, 0, 65535),
    dataDir: resolve(env.CINCINNEMI_DATA_DIR || 'data'),
    webDir: resolve(import.meta.dirname, '..', 'dist'),
    movieDirs: dirs(env.CINCINNEMI_MOVIES),
    showDirs: dirs(env.CINCINNEMI_SHOWS),
    trustProxy: env.CINCINNEMI_TRUST_PROXY === '1',
    secureCookies: secure,
    tmdbKey: env.CINCINNEMI_TMDB_KEY || '',
    tmdbLanguage: env.CINCINNEMI_TMDB_LANGUAGE || 'en-US',
    subtitleEncoding,
    maxTranscodes: integer(env.CINCINNEMI_MAX_TRANSCODES, 2, 1, 32),
    scanIntervalMinutes: integer(env.CINCINNEMI_SCAN_INTERVAL_MINUTES, 60, 0, 10_080),
    ffmpeg: env.CINCINNEMI_FFMPEG || 'ffmpeg',
    ffprobe: env.CINCINNEMI_FFPROBE || 'ffprobe',
  };
}
