export interface User {
  id: number;
  username: string;
  isAdmin: boolean;
}

export interface Card {
  id: number;
  kind: 'movie' | 'show' | 'episode';
  title: string;
  year: number | null;
  overview: string | null;
  genres: string[];
  rating: number | null;
  duration: number | null;
  height: number | null;
  poster: string | null;
  backdrop: string | null;
  position: number;
  watched: boolean;
  showId: number | null;
  showTitle: string | null;
  season: number | null;
  episode: number | null;
}

export interface Detail extends Card {
  episodes?: Card[];
  upNext?: Card | null;
  audio?: { language: string | null; title: string | null; codec: string; channels: number }[];
  subtitles?: string[];
}

export interface Home {
  hero: Card[];
  rows: { title: string; items: Card[] }[];
}

export interface Playback {
  mode: 'direct' | 'hls';
  converting: 'none' | 'audio' | 'video';
  url: string;
  sessionId: string | null;
  start: number;
  position: number;
  duration: number;
  item: Card;
  audioIndex: number;
  audio: { index: number; codec: string; language: string | null; title: string | null; channels: number }[];
  subtitles: { id: number; label: string; language: string | null }[];
  next: Card | null;
}

export interface ScanInfo {
  running: boolean;
  processed: number;
  total: number;
  finishedAt: number | null;
  problems: string[];
  counts: { movies: number; shows: number; episodes: number };
  folders: { movies: string[]; shows: string[] };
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
    throw new ApiError(0, 'The server cannot be reached. Check your connection.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && path !== '/login') window.dispatchEvent(new Event(SIGNED_OUT));
    throw new ApiError(response.status, data?.error ?? `The server answered ${response.status}.`);
  }
  return data as T;
}
