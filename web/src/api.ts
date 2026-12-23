import { t } from './i18n.ts';

export interface Preferences {
  audioLanguage: string;
  subtitleLanguage: string;
  autoplayNext: boolean;
    autoplayPreviews: boolean;
  downloadLanguages: string[];
  appLanguage: string;
  subtitleSize: string;
  subtitleHeight: string;
  subtitleColor: string;
}

/** How subtitles are drawn, chosen by each viewer. */
export interface SubtitleLook {
  size: string;
  height: string;
  color: string;
}

export interface User {
  id: number;
  username: string;
  name: string;
  avatar: number;
  isAdmin: boolean;
  preferences: Preferences;
}

export interface Profile {
  id: number;
  username: string;
  name: string;
  avatar: number;
  needsPassword: boolean;
}

export interface LibraryInfo {
  id: number;
  kind: 'movies' | 'shows';
  path: string;
  available: boolean;
  movies: number;
  shows: number;
  episodes: number;
}

export interface Folders {
  path: string | null;
  parent: string | null;
  folders: { name: string; path: string }[];
}

export interface ServerSettings {
  tmdbKeySet: boolean;
  opensubtitlesKeySet: boolean;
  radarrUrl: string;
  radarrKeySet: boolean;
  radarrProfileId: number;
  radarrRootFolder: string;
  radarrLanguages: Record<string, number>;
  radarrMaxGb: number;
  radarrAvailability: 'announced' | 'inCinemas' | 'released';
  sonarrUrl: string;
  sonarrKeySet: boolean;
  sonarrProfileId: number;
  sonarrRootFolder: string;
  sonarrLanguages: Record<string, number>;
  tmdbLanguage: string;
  subtitleEncoding: string;
  maxTranscodes: number;
  maxStreams: number;
  scanIntervalMinutes: number;
  hwaccel: 'auto' | 'off';
  allowDownloads: boolean;
  previews: boolean;
  hardware: { available: boolean; message: string };
}

/** What the last look found for a request without a download. Null while that is not known. */
export interface MatchSummary {
  count: number;
  /** Some are exactly what was asked for. */
  exact: boolean;
  seasons: { season: number; count: number }[] | null;
}

export interface Match {
  key: string;
  title: string;
  quality: string | null;
  bytes: number;
  languages: string[];
  seeders: number | null;
  reasons: { kind: 'language' | 'quality' | 'large' | 'small' | 'sources' | 'unreleased' | 'other'; text: string }[];
  /** Null for a movie or a whole season. */
  episodes: number[] | null;
  blocked: boolean;
}

/** For a title that was asked for: its number in Radarr or Sonarr, and what this person can do about it. */
export interface RequestState {
  id: number;
  canCancel: boolean;
  matches: MatchSummary | null;
}

export interface RadarrMovie {
  tmdbId: number;
  title: string;
  year: number | null;
  overview: string | null;
  poster: string | null;
  genres?: string[];
  requested: boolean;
  downloaded: boolean;
  inLibrary: boolean;
  request?: RequestState | null;
}

/** One title from Discover: a movie, or a TV show when `series` is set. */
export interface Discovered extends RadarrMovie {
  series?: boolean;
}

export interface SonarrSeries {
  tvdbId: number;
  title: string;
  year: number | null;
  overview: string | null;
  poster: string | null;
  genres?: string[];
  requested: boolean;
  downloaded: boolean;
  inLibrary: boolean;
  request?: RequestState | null;
}

export interface SonarrRequest {
  tvdbId: number;
  title: string;
  year: number | null;
  poster: string | null;
  requestedAt: number;
  language: string | null;
  by: string | null;
  /** Set once some of the series is in the library. */
  itemId: number | null;
  warning?: string | null;
  progress: {
    state: 'ready' | 'searching' | 'downloading' | 'importing' | 'downloaded' | 'problem' | 'removed';
    percent?: number;
    timeLeft?: string;
    message?: string;
    /** A download was chosen a moment ago. */
    starting?: boolean;
    matches?: MatchSummary | null;
    have?: number;
    total?: number;
  } | null;
}

/** A movie that is not in the library yet. */
export interface MovieDetails {
  tmdbId: number;
  title: string;
  year: number | null;
  overview: string | null;
  genres: string[];
  rating: number | null;
  duration: number | null;
  poster: string | null;
  backdrop: string | null;
  logo: string | null;
  trailer: string | null;
  cast: string[];
  directors: string[];
  languages: string[];
}

export interface MovieStatus {
  itemId: number | null;
  problem: string | null;
  progress: {
    state: 'searching' | 'downloading' | 'importing' | 'downloaded' | 'problem';
    percent?: number;
    timeLeft?: string;
    message?: string;
    /** A download was chosen a moment ago. */
    starting?: boolean;
    matches?: MatchSummary | null;
    folder?: string;
  } | null;
  canCancel: boolean;
}

export interface RadarrRequest {
  tmdbId: number;
  title: string;
  year: number | null;
  poster: string | null;
  requestedAt: number;
  language: string | null;
  by: string | null;
  /** Set once the movie is in the library. */
  itemId: number | null;
  warning?: string | null;
  progress: {
    state: 'ready' | 'searching' | 'downloading' | 'importing' | 'downloaded' | 'problem' | 'removed' | 'done';
    percent?: number;
    timeLeft?: string;
    message?: string;
    /** A download was chosen a moment ago. */
    starting?: boolean;
    matches?: MatchSummary | null;
  } | null;
}

export interface LanguageStatus {
  /** Further languages can be looked for: Radarr or Sonarr is set up. */
  enabled: boolean;
  spoken: { language: string; episodes: number | null }[];
  requests: {
    id: number;
    language: string;
    state: 'waiting' | 'downloading' | 'importing' | 'downloaded' | 'problem' | 'stopped' | 'unknown' | 'mislabelled';
    percent: number | null;
    message: string | null;
    canCancel: boolean;
  }[];
}

export interface LanguageOffer {
  language: string;
  quality: string | null;
  bytes: number;
  episodes: number | null;
  of: number | null;
}

/** One video file of a title, for the administrator. */
export interface StoredFile {
  version: number;
  path: string;
  bytes: number;
  languages: string[];
  /** The hidden folder it is in, as a path below the library. */
  hidden: string | null;
}

export interface DownloadInfo {
  allowed: boolean;
  name: string;
  size: number | null;
  container: string;
  copy: { status: 'waiting' | 'preparing' | 'ready' | 'failed'; progress: number; size: number } | null;
  subtitles: SubtitleChoice[];
}

export interface Card {
  id: number;
  /** A collection is drawn like a title, but opens its list of films. */
  kind: 'movie' | 'show' | 'episode' | 'collection';
  /** The collection a film belongs to. */
  collectionId: number | null;
  /** For a collection: how many films, and which one its preview shows. */
  count?: number;
  previewId?: number;
  title: string;
  year: number | null;
  overview: string | null;
  genres: string[];
  languages: string[];
  rating: number | null;
  duration: number | null;
  height: number | null;
  poster: string | null;
  backdrop: string | null;
  thumb: string | null;
  logo: string | null;
  trailer: string | null;
  position: number;
  watched: boolean;
  inList: boolean;
  reaction: number;
  /** Added to the library recently. */
  isNew: boolean;
  showId: number | null;
  showTitle: string | null;
  season: number | null;
  episode: number | null;
}

export interface Collection {
  id: number;
  languages: string[];
  title: string;
  overview: string | null;
  poster: string | null;
  backdrop: string | null;
  thumb: string | null;
  year: number | null;
  rating: number | null;
  genres: string[];
  count: number;
  watched: boolean;
  /** The film to watch now. */
  upNext: Card;
  /** In the order they came out. */
  films: Card[];
}

export interface Marker {
  kind: 'intro' | 'credits';
  start: number;
  end: number;
}

export interface Detail extends Card {
  cast: string[];
  directors: string[];
  similar: Card[];
  episodes?: Card[];
  seasons?: { season: number; name: string | null; overview: string | null; poster: string | null }[];
  upNext?: Card | null;
  audio?: { language: string | null; title: string | null; codec: string; channels: number }[];
  subtitles?: string[];
}

export interface SubtitleChoice {
  id: number;
  name: string;
  code: string;
  forced: boolean;
}

/** Small pictures of a film along its timeline, on sheets of columns by rows. */
export interface TimelinePictures {
  interval: number;
  width: number;
  height: number;
  columns: number;
  rows: number;
  count: number;
  sheets: number;
  version: string;
}

export interface SubtitleAccount {
  available: boolean;
  account: { username: string; valid: boolean; remaining: number | null; blockedUntil: number | null } | null;
}

export interface Unmatched {
  id: number;
  kind: 'movie' | 'show';
  title: string;
  year: number | null;
}

export interface Home {
  /** Titles an administrator should identify. */
  unmatched: number;
  hero: Card[];
  rows: { key: string; title: string; values?: Record<string, string>; items: Card[] }[];
  collections: Collection[];
}

export interface Playback {
  mode: 'direct' | 'hls';
  converting: 'none' | 'audio' | 'video';
  /** The graphics card is doing the conversion. */
  accelerated: boolean;
  url: string;
  sessionId: string | null;
  start: number;
  position: number;
  duration: number;
  item: Card;
  audioIndex: number;
  markers: Marker[];
  audio: { index: number; codec: string; language: string | null; title: string | null; channels: number }[];
  subtitles: SubtitleChoice[];
  preferredSubtitle: number | null;
  /** The viewer's languages are missing and may be downloaded now. */
  fetchSubtitles: boolean;
  subtitleDownloads: boolean;
  /** Languages subtitles can be downloaded in, the viewer's own first. */
  subtitleLanguages: { code: string; name: string }[];
  subtitleStyle: SubtitleLook;
  /** The quality of the stream, and the ones that can be chosen. */
  quality: string;
  qualities: string[];
  autoplayNext: boolean;
  next: Card | null;
  /** The following film of a collection. */
  nextFilm: Card | null;
}

export interface ScanInfo {
  running: boolean;
  processed: number;
  total: number;
  finishedAt: number | null;
  problems: string[];
  counts: { movies: number; shows: number; episodes: number };
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const SIGNED_OUT = 'cincinnemi:signed-out';

export async function api<T = { ok: true }>(
  path: string,
  options: { method?: string; body?: unknown; keepalive?: boolean } = {},
): Promise<T> {
  const method = options.method ?? (options.body === undefined ? 'GET' : 'POST');
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      keepalive: options.keepalive,
      headers: options.body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch {
    throw new ApiError(0, t('The server cannot be reached. Check your connection.'));
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && path !== '/login') window.dispatchEvent(new Event(SIGNED_OUT));
    throw new ApiError(response.status, data?.error ? t(data.error) : `HTTP ${response.status}`);
  }
  return data as T;
}

export interface StoredShow {
  id: number;
  title: string;
  year: number | null;
  poster: string | null;
  bytes: number;
  episodes: number;
  seasons: {
    season: number;
    bytes: number;
    episodes: { id: number; episode: number; title: string | null; bytes: number; path: string; files: StoredFile[] }[];
  }[];
}

export interface StorageReport {
  shows: StoredShow[];
  disks: {
    total: number | null;
    free: number | null;
    folders: { path: string; kind: 'movies' | 'shows'; bytes: number; writable: boolean }[];
  }[];
  movies: {
    id: number;
    title: string;
    year: number | null;
    path: string;
    bytes: number | null;
    addedAt: number;
    poster: string | null;
    /** Every file, when there is more than one. */
    files: StoredFile[];
  }[];
}

export interface Deletion {
  versions: StoredFile[];
  folder: string | null;
  files: { path: string; bytes: number }[];
  bytes: number;
  writable: boolean;
}

export interface ActivityReport {
  watching: {
    userId: number;
    itemId: number;
    name: string;
    title: string;
    device: string;
    position: number;
    duration: number;
    paused: boolean;
    converting: boolean;
  }[];
  people: { id: number; name: string; online: boolean; seenAt: number | null; device: string }[];
  history: { id: number; action: string; title: string; at: number; name: string }[];
  keepDays: number;
}
