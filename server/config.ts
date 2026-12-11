import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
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
  /** Radarr's address and API key, for requesting movies from the search bar. */
  radarrUrl: string;
  radarrKey: string;
  /** 0 means the first quality profile Radarr lists. */
  radarrProfileId: number;
  /** Empty means Radarr's first root folder. */
  radarrRootFolder: string;
  /** Largest movie file Radarr may take, in gigabytes. 0 leaves Radarr's own limits. */
  radarrMaxGb: number;
  /** Language code to the Radarr quality profile that fetches that language. */
  radarrLanguages: Record<string, number>;
  radarrAvailability: 'announced' | 'inCinemas' | 'released';
  /** Sonarr's address and API key, for requesting series from the search bar. */
  sonarrUrl: string;
  sonarrKey: string;
  /** 0 means the first quality profile Sonarr lists. */
  sonarrProfileId: number;
  /** Empty means Sonarr's first root folder. */
  sonarrRootFolder: string;
  /** Language code to the Sonarr quality profile that fetches that language. */
  sonarrLanguages: Record<string, number>;
  subtitleEncoding: string;
  /** Replaces the application key built into server/opensubtitles.ts. For developers. */
  opensubtitlesKey: string;
  /** Streams that convert video at the same time. This is the heavy kind. */
  maxTranscodes: number;
  /** All streams that need FFmpeg, including cheap sound-only conversion. */
  maxStreams: number;
  /** Whether to convert video on the graphics card when it works. */
  hwaccel: 'auto' | 'off';
  vaapiDevice: string;
  allowDownloads: boolean;
  /** Whether short previews are prepared to play on the home page. */
  previews: boolean;
  /** Disk space the previews may take, in gigabytes. */
  previewCacheGb: number;
  /** Folders under which an administrator may choose libraries. */
  mediaRoots: string[];
  scanIntervalMinutes: number;
  /**
   * Lets the first account be created from this computer without the setup code. For the
   * desktop app, where the server's log is not in front of anyone.
   */
  localSetup: boolean;
  ffmpeg: string;
  ffprobe: string;
}

/** Where an administrator may pick libraries from when nothing is set: drives on Windows, mounts elsewhere. */
export function defaultMediaRoots(
  platform: NodeJS.Platform = process.platform,
  exists: (path: string) => boolean = existsSync,
  home: string = homedir(),
): string[] {
  if (platform !== 'win32') return ['/mnt', '/media', '/srv'];
  const drives = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((letter) => `${letter}:\\`).filter((drive) => exists(drive));
  return [...new Set([...drives, home])];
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
    radarrUrl: env.CINCINNEMI_RADARR_URL || '',
    radarrKey: env.CINCINNEMI_RADARR_KEY || '',
    radarrProfileId: integer(env.CINCINNEMI_RADARR_PROFILE, 0, 0, 100_000),
    radarrRootFolder: env.CINCINNEMI_RADARR_ROOT || '',
    radarrAvailability: 'released',
    radarrMaxGb: 0,
    radarrLanguages: {},
    sonarrUrl: env.CINCINNEMI_SONARR_URL || '',
    sonarrKey: env.CINCINNEMI_SONARR_KEY || '',
    sonarrProfileId: integer(env.CINCINNEMI_SONARR_PROFILE, 0, 0, 100_000),
    sonarrRootFolder: env.CINCINNEMI_SONARR_ROOT || '',
    sonarrLanguages: {},
    subtitleEncoding,
    opensubtitlesKey: env.CINCINNEMI_OPENSUBTITLES_KEY || '',
    maxTranscodes: integer(env.CINCINNEMI_MAX_TRANSCODES, 2, 1, 32),
    maxStreams: integer(env.CINCINNEMI_MAX_STREAMS, 10, 1, 100),
    hwaccel: env.CINCINNEMI_HWACCEL === 'off' ? 'off' : 'auto',
    vaapiDevice: env.CINCINNEMI_VAAPI_DEVICE || '/dev/dri/renderD128',
    allowDownloads: env.CINCINNEMI_ALLOW_DOWNLOADS !== '0',
    previews: env.CINCINNEMI_PREVIEWS !== '0',
    previewCacheGb: integer(env.CINCINNEMI_PREVIEW_CACHE_GB, 5, 1, 1000),
    mediaRoots: dirs(env.CINCINNEMI_MEDIA_ROOTS || defaultMediaRoots().join(delimiter)),
    scanIntervalMinutes: integer(env.CINCINNEMI_SCAN_INTERVAL_MINUTES, 60, 0, 10_080),
    localSetup: env.CINCINNEMI_LOCAL_SETUP === '1',
    ffmpeg: env.CINCINNEMI_FFMPEG || 'ffmpeg',
    ffprobe: env.CINCINNEMI_FFPROBE || 'ffprobe',
  };
}
