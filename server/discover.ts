import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { HttpError } from './http.ts';
import { chooseBackdrop, chooseLogo, chooseTrailer } from './tmdb.ts';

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

/** One movie that is not in the library, with what its page shows. */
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
}

/** TMDB's pictures are fetched through this server. */
const picture = (path: string | null | undefined, width?: number) =>
  path && /^\/[\w.-]+\.(?:jpg|png)$/.test(path)
    ? `/api/radarr/poster?p=${encodeURIComponent(path)}${width ? `&w=${width}` : ''}`
    : null;

export interface Discovered {
  tmdbId: number;
  title: string;
  year: number | null;
  overview: string | null;
  poster: string | null;
  genres: string[];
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

const imagesOf = (images?: { backdrops?: Parameters<typeof chooseBackdrop>[0]; logos?: Parameters<typeof chooseLogo>[0] }) => ({
  backdrops: images?.backdrops ?? [],
  logos: images?.logos ?? [],
});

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

  async details(tmdbId: number, language: string): Promise<MovieDetails> {
    const short = language.slice(0, 2);
    const movie = await this.#call<TmdbMovie & {
      runtime?: number;
      genres?: { name: string }[];
      backdrop_path?: string | null;
      credits?: { cast?: { name: string }[]; crew?: { name: string; job: string }[] };
      images?: Parameters<typeof imagesOf>[0];
      videos?: { results?: Parameters<typeof chooseTrailer>[0] };
    }>(`/movie/${tmdbId}`, {
      language,
      append_to_response: 'credits,images,videos',
      include_image_language: `${short},en,null`,
      include_video_language: `${short},en,null`,
    });
    const images = imagesOf(movie.images);
    return {
      tmdbId,
      title: movie.title ?? `#${tmdbId}`,
      year: movie.release_date ? Number(movie.release_date.slice(0, 4)) || null : null,
      overview: movie.overview || null,
      genres: (movie.genres ?? []).map((g) => g.name),
      rating: movie.vote_average || null,
      duration: movie.runtime ? movie.runtime * 60 : null,
      poster: picture(movie.poster_path),
      backdrop: picture(chooseBackdrop(images.backdrops) ?? movie.backdrop_path, 1280),
      logo: picture(chooseLogo(images.logos, short), 500),
      trailer: chooseTrailer(movie.videos?.results ?? [], short),
      cast: (movie.credits?.cast ?? []).slice(0, 10).map((p) => p.name),
      directors: (movie.credits?.crew ?? []).filter((p) => p.job === 'Director').map((p) => p.name),
    };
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

  async find(
    userId: number,
    filters: Filters,
    genreNames: { id: number; name: string }[] = [],
  ): Promise<{ movies: Discovered[]; more: boolean }> {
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
    const names = new Map(genreNames.map((g) => [g.id, g.name]));
    return { movies: this.#present(results.filter((m) => m.id && m.title), names), more: results.length > 0 };
  }

  #present(movies: TmdbMovie[], genres: Map<number, string>): Discovered[] {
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
        poster: picture(m.poster_path),
        genres: (m.genre_ids ?? []).flatMap((id) => genres.get(id) ?? []),
        requested: asked.has(m.id),
        downloaded: false,
        inLibrary: false,
      }));
  }
}
