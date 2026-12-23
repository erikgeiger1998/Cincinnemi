import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { HttpError } from './http.ts';
import { MARKET } from './languages.ts';
import { chooseBackdrop, chooseLogo, chooseTrailer } from './tmdb.ts';

const API = 'https://api.themoviedb.org/3';

/** What to browse: movies for Radarr, TV shows for Sonarr, or both mixed. */
export type Kind = 'movie' | 'tv';
export type Type = Kind | 'all';
export const TYPES: Type[] = ['movie', 'tv', 'all'];

/** TV has fewer, broader genres. Where a movie genre has no twin, TV has no such genre. */
const TV_GENRE: Record<number, number> = { 28: 10759, 12: 10759, 878: 10765, 14: 10765, 10752: 10768 };
const TV_ONLY_MERGED = new Set([10759, 10765, 10768]);

export type Browse = 'recommended' | 'trending' | 'new' | 'popular' | 'rating';
export const BROWSES: Browse[] = ['recommended', 'trending', 'new', 'popular', 'rating'];

interface TmdbMovie {
  id: number;
  title?: string;
  /** TV shows call these name and first_air_date. */
  name?: string;
  release_date?: string;
  first_air_date?: string;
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
  /** A TV show, which goes to Sonarr. */
  series: boolean;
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
  type: Type;
  browse: Browse;
  genre?: number;
  yearFrom?: number;
  yearTo?: number;
  /** The language the film was made in, such as "hu". */
  original?: string;
  /** A language whose market the title was released in, such as "hu". */
  market?: string;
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

  /** Sonarr knows series by their TheTVDB number; TMDB says which that is. */
  async tvdbId(tmdbId: number): Promise<number> {
    const ids = await this.#call<{ tvdb_id?: number | null }>(`/tv/${tmdbId}/external_ids`);
    if (!ids.tvdb_id) throw new HttpError(404, 'That series has no TheTVDB number, which Sonarr needs.');
    return ids.tvdb_id;
  }

  #genreLists: Partial<Record<Kind, { id: number; name: string }[]>> = {};

  async #genresOf(kind: Kind): Promise<{ id: number; name: string }[]> {
    return (this.#genreLists[kind] ??= (
      await this.#call<{ genres: { id: number; name: string }[] }>(`/genre/${kind}/list`)
    ).genres);
  }

  /** The genres to filter by. For both kinds, TV's own wider genres give way to the movie ones they cover. */
  async genres(type: Type): Promise<{ id: number; name: string }[]> {
    if (type !== 'all') return this.#genresOf(type);
    const [movie, tv] = await Promise.all([this.#genresOf('movie'), this.#genresOf('tv')]);
    const have = new Set(movie.map((g) => g.id));
    return [...movie, ...tv.filter((g) => !have.has(g.id) && !TV_ONLY_MERGED.has(g.id))].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  }

  /** The genre a kind knows by the chosen number, if it has one. */
  async #genreFor(kind: Kind, type: Type, genre: number): Promise<number | null> {
    const known = new Set((await this.#genresOf(kind)).map((g) => g.id));
    const wanted = kind === 'tv' && type === 'all' ? (TV_GENRE[genre] ?? genre) : genre;
    return known.has(wanted) ? wanted : null;
  }

  async #recommended(kind: Kind, userId: number, page: number): Promise<TmdbMovie[]> {
    const seen = this.#db
      .prepare(
        kind === 'movie'
          ? `SELECT items.tmdb_id AS id FROM progress JOIN items ON items.id = progress.item_id
             WHERE progress.user_id = ? AND items.kind = 'movie' AND items.tmdb_id IS NOT NULL
               AND (progress.watched = 1 OR progress.position > 0)
             ORDER BY progress.updated_at DESC LIMIT 6`
          : `SELECT show.tmdb_id AS id FROM progress
             JOIN items ep ON ep.id = progress.item_id JOIN items show ON show.id = ep.parent_id
             WHERE progress.user_id = ? AND show.kind = 'show' AND show.tmdb_id IS NOT NULL
               AND (progress.watched = 1 OR progress.position > 0)
             GROUP BY show.id ORDER BY MAX(progress.updated_at) DESC LIMIT 6`,
      )
      .all(userId) as { id: number }[];
    if (!seen.length) return (await this.#call<{ results: TmdbMovie[] }>(`/trending/${kind}/week`, { page: String(page) })).results;
    const lists = await Promise.all(
      seen.map(({ id }) => this.#call<{ results: TmdbMovie[] }>(`/${kind}/${id}/recommendations`, { page: String(page) }).then((r) => r.results)),
    );
    // Titles that several of the watched titles point to come first.
    const score = new Map<number, { movie: TmdbMovie; hits: number }>();
    for (const movie of lists.flat()) {
      const entry = score.get(movie.id) ?? { movie, hits: 0 };
      entry.hits += 1;
      score.set(movie.id, entry);
    }
    return [...score.values()].sort((a, b) => b.hits - a.hits).map((e) => e.movie);
  }

  async #browse(kind: Kind, userId: number, filters: Filters): Promise<TmdbMovie[]> {
    const { type, browse, genre, yearFrom, yearTo, original, market, page } = filters;
    const today = new Date().toISOString().slice(0, 10);
    const chosen = genre ? await this.#genreFor(kind, type, genre) : undefined;
    // A genre this kind does not have leaves nothing to show of it.
    if (genre && chosen === null) return [];
    const filtered = chosen || yearFrom || yearTo || original || market;
    if (browse === 'recommended' && !filtered) return this.#recommended(kind, userId, page);
    if (browse === 'trending' && !filtered) {
      return (await this.#call<{ results: TmdbMovie[] }>(`/trending/${kind}/week`, { page: String(page) })).results;
    }
    const date = kind === 'movie' ? 'primary_release_date' : 'first_air_date';
    const sort = { new: `${date}.desc`, rating: 'vote_average.desc', popular: 'popularity.desc' };
    const query: Record<string, string> = {
      page: String(page),
      include_adult: 'false',
      sort_by: sort[browse === 'recommended' || browse === 'trending' ? 'popular' : browse],
    };
    if (chosen) query.with_genres = String(chosen);
    if (original) query.with_original_language = original;
    if (market && MARKET[market]) {
      if (kind === 'movie') {
        // Released there in cinemas, online, on disc or on television.
        query.region = MARKET[market];
        query.with_release_type = '2|3|4|5|6';
      } else {
        // TV shows have no release dates by country; what can be watched there stands in.
        query.watch_region = MARKET[market];
        query.with_watch_monetization_types = 'flatrate|free|ads|rent|buy';
      }
    }
    if (yearFrom) query[`${date}.gte`] = `${yearFrom}-01-01`;
    // New releases must already be out.
    const last = yearTo ? `${yearTo}-12-31` : browse === 'new' ? today : '';
    if (last) query[`${date}.lte`] = yearTo && last > today && browse === 'new' ? today : last;
    if (browse === 'rating') query['vote_count.gte'] = kind === 'movie' ? '300' : '200';
    if (browse === 'new') query['vote_count.gte'] = '5';
    return (await this.#call<{ results: TmdbMovie[] }>(`/discover/${kind}`, query)).results;
  }

  async find(userId: number, filters: Filters): Promise<{ movies: Discovered[]; more: boolean }> {
    const kinds: Kind[] = filters.type === 'all' ? ['movie', 'tv'] : [filters.type];
    const lists = await Promise.all(kinds.map((kind) => this.#browse(kind, userId, filters)));
    const names = new Map<Kind, Map<number, string>>();
    for (const kind of kinds) names.set(kind, new Map((await this.#genresOf(kind)).map((g) => [g.id, g.name])));
    // Both kinds take turns, so neither fills the page.
    const mixed: { kind: Kind; movie: TmdbMovie }[] = [];
    for (let i = 0; lists.some((l) => i < l.length); i++) {
      lists.forEach((list, k) => {
        if (list[i]) mixed.push({ kind: kinds[k]!, movie: list[i]! });
      });
    }
    // Titles already owned are left out, so an empty page does not mean the end.
    return {
      movies: this.#present(mixed, names),
      more: lists.some((l) => l.length > 0),
    };
  }

  #present(entries: { kind: Kind; movie: TmdbMovie }[], genres: Map<Kind, Map<number, string>>): Discovered[] {
    const ids = (sql: string) =>
      new Set((this.#db.prepare(sql).all() as { id: number }[]).map((r) => r.id));
    const have = {
      movie: ids("SELECT tmdb_id AS id FROM items WHERE kind = 'movie' AND tmdb_id IS NOT NULL"),
      tv: ids("SELECT tmdb_id AS id FROM items WHERE kind = 'show' AND tmdb_id IS NOT NULL"),
    };
    const asked = {
      movie: ids('SELECT tmdb_id AS id FROM radarr_requests WHERE done_at IS NULL'),
      tv: ids('SELECT tmdb_id AS id FROM sonarr_requests WHERE tmdb_id IS NOT NULL'),
    };
    return entries
      .filter(({ kind, movie }) => movie.id && (movie.title || movie.name) && !have[kind].has(movie.id))
      .map(({ kind, movie: m }) => {
        const day = (kind === 'movie' ? m.release_date : m.first_air_date) ?? '';
        return {
          series: kind === 'tv',
          tmdbId: m.id,
          title: (kind === 'movie' ? m.title : m.name) ?? '',
          year: day ? Number(day.slice(0, 4)) || null : null,
          overview: m.overview || null,
          poster: picture(m.poster_path),
          genres: (m.genre_ids ?? []).flatMap((id) => genres.get(kind)?.get(id) ?? []),
          requested: asked[kind].has(m.id),
          downloaded: false,
          inLibrary: false,
        };
      });
  }
}
