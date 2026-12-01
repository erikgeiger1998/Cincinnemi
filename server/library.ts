import type { Db } from './db.ts';
import type { AudioTrack, SubtitleTrack } from './media.ts';

export interface ItemRow {
  id: number;
  kind: 'movie' | 'show' | 'episode';
  path: string | null;
  parent_id: number | null;
  season: number | null;
  episode: number | null;
  title: string;
  year: number | null;
  overview: string | null;
  genres: string | null;
  rating: number | null;
  poster: string | null;
  backdrop: string | null;
  duration: number | null;
  video_codec: string | null;
  pixel_format: string | null;
  width: number | null;
  height: number | null;
  audio: string | null;
  subtitles: string | null;
  signature: string | null;
  added_at: number;
  position: number | null;
  watched: number | null;
  show_title: string | null;
  show_poster: string | null;
  show_backdrop: string | null;
}

/** Every query binds the viewer's id first, for their own watch progress. */
const SELECT = `
  SELECT items.*, progress.position, progress.watched,
    show.title AS show_title, show.poster AS show_poster, show.backdrop AS show_backdrop
  FROM items
  LEFT JOIN progress ON progress.item_id = items.id AND progress.user_id = ?
  LEFT JOIN items AS show ON show.id = items.parent_id`;

export const WATCHED_AT = 0.92;
const RESUME_AFTER = 30;

export function toCard(row: ItemRow) {
  const poster = row.poster ?? row.show_poster;
  const backdrop = row.backdrop ?? row.show_backdrop;
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    year: row.year,
    overview: row.overview,
    genres: row.genres ? (JSON.parse(row.genres) as string[]) : [],
    rating: row.rating,
    duration: row.duration,
    height: row.height,
    poster: poster ? `/api/images/${row.id}/poster?v=${version(poster)}` : null,
    backdrop: backdrop ? `/api/images/${row.id}/backdrop?v=${version(backdrop)}` : null,
    position: row.position ?? 0,
    watched: row.watched === 1,
    showId: row.parent_id,
    showTitle: row.show_title,
    season: row.season,
    episode: row.episode,
  };
}

/** Changes when the artwork file changes, so browsers can cache images safely. */
function version(path: string): string {
  let hash = 0;
  for (const char of path) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return (hash >>> 0).toString(36);
}

export type Card = ReturnType<typeof toCard>;

export class Library {
  #db: Db;
  constructor(db: Db) {
    this.#db = db;
  }

  #query(userId: number, tail: string, ...params: (string | number)[]): ItemRow[] {
    return this.#db.prepare(`${SELECT} ${tail}`).all(userId, ...params) as unknown as ItemRow[];
  }

  item(userId: number, id: number): ItemRow | undefined {
    return this.#query(userId, 'WHERE items.id = ?', id)[0];
  }

  list(userId: number, kind: 'movie' | 'show'): Card[] {
    return this.#query(
      userId,
      `WHERE items.kind = ? ORDER BY lower(CASE
         WHEN items.title LIKE 'The %' THEN substr(items.title, 5) ELSE items.title END)`,
      kind,
    ).map(toCard);
  }

  search(userId: number, text: string): Card[] {
    const pattern = `%${text.replace(/[\\%_]/g, '\\$&')}%`;
    return this.#query(
      userId,
      `WHERE (items.kind != 'episode' AND (items.title LIKE ? ESCAPE '\\' OR items.genres LIKE ? ESCAPE '\\'))
          OR (items.kind = 'episode' AND items.title LIKE ? ESCAPE '\\')
       ORDER BY items.kind = 'episode', items.title LIMIT 60`,
      pattern,
      pattern,
      pattern,
    ).map(toCard);
  }

  episodes(userId: number, showId: number): ItemRow[] {
    return this.#query(userId, 'WHERE items.parent_id = ? ORDER BY season, episode, items.id', showId);
  }

  nextEpisode(userId: number, item: ItemRow): ItemRow | undefined {
    if (!item.parent_id) return undefined;
    const all = this.episodes(userId, item.parent_id);
    const index = all.findIndex((episode) => episode.id === item.id);
    // Skip other files holding the same episode.
    return all.slice(index + 1).find((e) => e.season !== item.season || e.episode !== item.episode);
  }

  /** The episode a show's play button should start. */
  upNext(userId: number, showId: number): ItemRow | undefined {
    const all = this.episodes(userId, showId);
    const latest = this.#db
      .prepare(
        `SELECT item_id, position FROM progress JOIN items ON items.id = progress.item_id
         WHERE user_id = ? AND parent_id = ? ORDER BY updated_at DESC, item_id DESC LIMIT 1`,
      )
      .get(userId, showId) as { item_id: number; position: number } | undefined;
    const current = latest && all.find((episode) => episode.id === latest.item_id);
    if (current) {
      if (latest!.position > 0) return current;
      const next = this.nextEpisode(userId, current);
      if (next) return next;
    }
    // Specials come last when nothing has been watched yet.
    return all.find((e) => !e.watched && e.season !== 0) ?? all.find((e) => !e.watched) ?? all[0];
  }

  continueWatching(userId: number): Card[] {
    const recent = this.#query(
      userId,
      'WHERE progress.user_id IS NOT NULL ORDER BY progress.updated_at DESC, items.id DESC LIMIT 200',
    );
    const shows = new Set<number>();
    const cards: Card[] = [];
    for (const row of recent) {
      if (row.kind === 'movie') {
        if ((row.position ?? 0) >= RESUME_AFTER) cards.push(toCard(row));
      } else if (row.parent_id && !shows.has(row.parent_id)) {
        shows.add(row.parent_id);
        if ((row.position ?? 0) >= RESUME_AFTER) cards.push(toCard(row));
        else if (!row.position && row.watched) {
          const next = this.nextEpisode(userId, row);
          if (next && !next.watched) cards.push(toCard(next));
        }
      }
      if (cards.length === 20) break;
    }
    return cards;
  }

  home(userId: number) {
    const recent = (kind: string) =>
      this.#query(userId, 'WHERE items.kind = ? ORDER BY items.added_at DESC, items.id DESC LIMIT 24', kind).map(
        toCard,
      );
    const movies = recent('movie');
    const shows = recent('show');
    const titles = this.#query(
      userId,
      `WHERE items.kind IN ('movie', 'show') ORDER BY items.added_at DESC LIMIT 2000`,
    ).map(toCard);

    const rows = [
      { title: 'Continue watching', items: this.continueWatching(userId) },
      { title: 'New movies', items: movies },
      { title: 'New in TV shows', items: shows },
      {
        title: 'Highly rated',
        items: titles.filter((t) => (t.rating ?? 0) >= 7).sort((a, b) => b.rating! - a.rating!).slice(0, 24),
      },
    ];
    const genres = new Map<string, Card[]>();
    for (const card of titles) {
      for (const genre of card.genres) genres.set(genre, [...(genres.get(genre) ?? []), card]);
    }
    for (const [genre, items] of [...genres].sort((a, b) => b[1].length - a[1].length).slice(0, 6)) {
      if (items.length >= 4) rows.push({ title: genre, items: items.slice(0, 24) });
    }

    const featured = [...movies, ...shows].filter((card) => card.backdrop);
    return {
      hero: (featured.length ? featured : [...movies, ...shows]).slice(0, 5),
      rows: rows.filter((row) => row.items.length),
    };
  }

  saveProgress(userId: number, item: ItemRow, position: number): void {
    const duration = item.duration ?? 0;
    const finished = duration > 0 && position >= duration * WATCHED_AT;
    this.#db
      .prepare(
        `INSERT INTO progress (user_id, item_id, position, watched, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id, item_id) DO UPDATE SET position = excluded.position,
           watched = MAX(watched, excluded.watched), updated_at = excluded.updated_at`,
      )
      .run(userId, item.id, finished ? 0 : Math.min(position, duration || position), finished ? 1 : 0, Date.now());
  }

  /** Marks a movie or episode, or every episode of a show. */
  setWatched(userId: number, id: number, watched: boolean): void {
    this.#db
      .prepare(
        `INSERT INTO progress (user_id, item_id, position, watched, updated_at)
         SELECT ?, id, 0, ?, ? FROM items WHERE (id = ? OR parent_id = ?) AND kind != 'show'
         ON CONFLICT(user_id, item_id) DO UPDATE SET position = 0,
           watched = excluded.watched, updated_at = excluded.updated_at`,
      )
      .run(userId, watched ? 1 : 0, Date.now(), id, id);
  }

  counts() {
    const rows = this.#db.prepare('SELECT kind, COUNT(*) AS n FROM items GROUP BY kind').all() as {
      kind: string;
      n: number;
    }[];
    const count = (kind: string) => rows.find((r) => r.kind === kind)?.n ?? 0;
    return { movies: count('movie'), shows: count('show'), episodes: count('episode') };
  }
}

export const audioTracks = (row: ItemRow): AudioTrack[] => JSON.parse(row.audio ?? '[]') as AudioTrack[];
export const subtitleTracks = (row: ItemRow): SubtitleTrack[] =>
  JSON.parse(row.subtitles ?? '[]') as SubtitleTrack[];
