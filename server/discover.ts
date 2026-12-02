import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { HttpError } from './http.ts';

const API = 'https://api.themoviedb.org/3';

export type Browse = 'recommended' | 'trending' | 'new' | 'popular' | 'rating';
export const BROWSES: Browse[] = ['recommended', 'trending', 'new', 'popular', 'rating'];

interface TmdbMovie {
  id: number;
  title?: string;
  release_date?: string;
  overview?: string;
  poster_path?: string | null;
  vote_average?: number;
  vote_count?: number;
  genre_ids?: number[];
}

export interface Discovered {
  tmdbId: number;
  title: string;
  year: number | null;
  overview: string | null;
  poster: string | null;
  requested: boolean;
  downloaded: boolean;
  inLibrary: boolean;
}

export interface Filters {
  browse: Browse;
  genre?: number;
  yearFrom?: number;
  yearTo?: number;
  /** The language the film was made in, such as "hu". */
  original?: string;
  page: number;
}

/** Browses TMDB for movies that are not in the library yet. */
export class Discover {
  #db: Db;
  #config: Config;
  #request: typeof fetch;

  constructor(db: Db, config: Config, request: typeof fetch = fetch) {
    this.#db = db;
    this.#config = config;
    this.#request = request;
  }

  async #call<T>(path: string, query: Record<string, string> = {}): Promise<T> {
    if (!this.#config.tmdbKey) throw new HttpError(400, 'Add a TMDB API key under Settings → Server first.');
    const url = new URL(`${API}${path}`);
    for (const [name, value] of Object.entries({ language: this.#config.tmdbLanguage, ...query })) {
      url.searchParams.set(name, value);
    }
    const bearer = this.#config.tmdbKey.length > 40;
    if (!bearer) url.searchParams.set('api_key', this.#config.tmdbKey);
    let response: Response;
    try {
      response = await this.#request(url, {
        headers: bearer ? { Authorization: `Bearer ${this.#config.tmdbKey}` } : {},
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new HttpError(502, 'TMDB cannot be reached.');
    }
    if (!response.ok) throw new HttpError(502, `TMDB answered ${response.status}.`);
    return (await response.json()) as T;
  }

  genres = async (): Promise<{ id: number; name: string }[]> =>
    (await this.#call<{ genres: { id: number; name: string }[] }>('/genre/movie/list')).genres;

  async #recommended(userId: number, page: number): Promise<TmdbMovie[]> {
    const seen = this.#db
      .prepare(
        `SELECT items.tmdb_id AS id FROM progress JOIN items ON items.id = progress.item_id
         WHERE progress.user_id = ? AND items.kind = 'movie' AND items.tmdb_id IS NOT NULL
           AND (progress.watched = 1 OR progress.position > 0)
         ORDER BY progress.updated_at DESC LIMIT 6`,
      )
      .all(userId) as { id: number }[];
    if (!seen.length) return (await this.#call<{ results: TmdbMovie[] }>('/trending/movie/week', { page: String(page) })).results;
    const lists = await Promise.all(
      seen.map(({ id }) => this.#call<{ results: TmdbMovie[] }>(`/movie/${id}/recommendations`, { page: String(page) }).then((r) => r.results)),
    );
    // Titles that several of the watched films point to come first.
    const score = new Map<number, { movie: TmdbMovie; hits: number }>();
    for (const movie of lists.flat()) {
      const entry = score.get(movie.id) ?? { movie, hits: 0 };
      entry.hits += 1;
      score.set(movie.id, entry);
    }
    return [...score.values()].sort((a, b) => b.hits - a.hits).map((e) => e.movie);
  }

  async find(userId: number, filters: Filters): Promise<{ movies: Discovered[]; more: boolean }> {
    const { browse, genre, yearFrom, yearTo, original, page } = filters;
    const today = new Date().toISOString().slice(0, 10);
    let results: TmdbMovie[];
    const filtered = genre || yearFrom || yearTo || original;
    if (browse === 'recommended' && !filtered) {
      results = await this.#recommended(userId, page);
    } else if (browse === 'trending' && !filtered) {
      results = (await this.#call<{ results: TmdbMovie[] }>('/trending/movie/week', { page: String(page) })).results;
    } else {
      const sort = { new: 'primary_release_date.desc', rating: 'vote_average.desc', popular: 'popularity.desc' };
      const query: Record<string, string> = {
        page: String(page),
        include_adult: 'false',
        sort_by: sort[browse === 'recommended' || browse === 'trending' ? 'popular' : browse],
      };
      if (genre) query.with_genres = String(genre);
      if (original) query.with_original_language = original;
      if (yearFrom) query['primary_release_date.gte'] = `${yearFrom}-01-01`;
      // New releases must already be out.
      const last = yearTo ? `${yearTo}-12-31` : browse === 'new' ? today : '';
      if (last) query['primary_release_date.lte'] = yearTo && last > today && browse === 'new' ? today : last;
      if (browse === 'rating') query['vote_count.gte'] = '300';
      if (browse === 'new') query['vote_count.gte'] = '5';
      results = (await this.#call<{ results: TmdbMovie[] }>('/discover/movie', query)).results;
    }
    // Titles already owned are left out, so an empty page does not mean the end.
    return { movies: this.#present(results.filter((m) => m.id && m.title)), more: results.length > 0 };
  }

  #present(movies: TmdbMovie[]): Discovered[] {
    const ids = (sql: string) =>
      new Set((this.#db.prepare(sql).all() as { id: number }[]).map((r) => r.id));
    const have = ids("SELECT tmdb_id AS id FROM items WHERE kind = 'movie' AND tmdb_id IS NOT NULL");
    const asked = ids('SELECT tmdb_id AS id FROM radarr_requests');
    return movies
      .filter((m) => !have.has(m.id))
      .map((m) => ({
        tmdbId: m.id,
        title: m.title!,
        year: m.release_date ? Number(m.release_date.slice(0, 4)) || null : null,
        overview: m.overview || null,
        poster: m.poster_path && /^\/[\w.-]+\.(?:jpg|png)$/.test(m.poster_path)
          ? `/api/radarr/poster?p=${encodeURIComponent(m.poster_path)}`
          : null,
        requested: asked.has(m.id),
        downloaded: false,
        inLibrary: false,
      }));
  }
}
