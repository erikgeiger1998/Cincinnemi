import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { HttpError } from './http.ts';
import { APP_LANGUAGES } from './languages.ts';
import { comparable } from './names.ts';
import { listUsers } from './users.ts';

const API = 'https://api.themoviedb.org/3';
const IMAGES = 'https://image.tmdb.org/t/p';

interface Result {
  id: number;
  title?: string;
  name?: string;
  release_date?: string;
  first_air_date?: string;
  original_title?: string;
  original_name?: string;
  popularity?: number;
}

interface Season {
  season_number: number;
  name?: string;
  overview?: string;
  poster_path?: string | null;
}

interface Details extends Result {
  imdb_id?: string | null;
  overview?: string;
  vote_average?: number;
  genres?: { name: string }[];
  credits?: { cast?: { name: string }[]; crew?: { name: string; job: string }[] };
  created_by?: { name: string }[];
  seasons?: Season[];
  images?: { backdrops?: Image[]; logos?: Image[] };
  videos?: { results?: Video[] };
  poster_path?: string | null;
  backdrop_path?: string | null;
  belongs_to_collection?: { id: number } | null;
}

interface Collection {
  name?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
}

interface Image {
  file_path: string;
  iso_639_1: string | null;
  vote_average?: number;
  width?: number;
}

interface Video {
  key: string;
  site: string;
  type: string;
  iso_639_1?: string;
  official?: boolean;
}

const byVotes = (a: Image, b: Image) => (b.vote_average ?? 0) - (a.vote_average ?? 0);

/** The wide picture without lettering, as used behind a title. */
export function chooseBackdrop(images: Image[]): string | null {
  const plain = images.filter((image) => !image.iso_639_1);
  const large = plain.filter((image) => (image.width ?? 0) >= 1920);
  return (large.length ? large : plain).sort(byVotes)[0]?.file_path ?? null;
}

/** The title drawn as artwork, in the wanted language or else in English. */
export function chooseLogo(images: Image[], language: string): string | null {
  const usable = images.filter((image) => image.file_path.endsWith('.png'));
  for (const wanted of [language, 'en', null]) {
    const found = usable.filter((image) => image.iso_639_1 === wanted).sort(byVotes)[0];
    if (found) return found.file_path;
  }
  return null;
}

/** A YouTube trailer, preferring the wanted language and official uploads. */
export function chooseTrailer(videos: Video[], language: string): string | null {
  const score = (v: Video) =>
    (v.type === 'Trailer' ? 8 : 0) + (v.iso_639_1 === language ? 4 : v.iso_639_1 === 'en' ? 2 : 0) + (v.official ? 1 : 0);
  const usable = videos.filter(
    (v) => v.site === 'YouTube' && /^[\w-]{6,20}$/.test(v.key) && ['Trailer', 'Teaser'].includes(v.type),
  );
  return usable.sort((a, b) => score(b) - score(a))[0]?.key ?? null;
}

/** The name in the title's own language. Empty when there is none, so it is not asked again. */
const originalName = (result: Result | null) => result?.original_title ?? result?.original_name ?? '';

const yearOf = (result: Result) => Number((result.release_date ?? result.first_air_date ?? '').slice(0, 4)) || null;

/**
 * Picks the result that fits a file's title and year best: the same name counts most, then
 * the year, then how well known the title is. A film must be within a year of the one given.
 */
export function bestMatch(results: Result[], title: string, year: number | null, kind: 'movie' | 'show'): Result | null {
  const wanted = comparable(title);
  const score = (result: Result) => {
    const names = [result.title, result.name, result.original_title, result.original_name]
      .filter((name) => name !== undefined)
      .map(comparable)
      .filter(Boolean);
    let points = 0;
    if (names.includes(wanted)) points = 100;
    else if (names.some((name) => name.startsWith(wanted) || wanted.startsWith(name))) points = 50;
    const found = yearOf(result);
    if (year && found) points += found === year ? 30 : Math.abs(found - year) === 1 ? 15 : 0;
    return points + Math.min(result.popularity ?? 0, 100) / 10;
  };
  // A show's folder may carry the year of a later season, so only films are ruled out by year.
  const possible = results.filter((result) => {
    const found = yearOf(result);
    return kind === 'show' || !year || !found || Math.abs(found - year) <= 1;
  });
  // Ties keep TMDB's own order.
  return possible.map((result) => ({ result, points: score(result) })).sort((a, b) => b.points - a.points)[0]?.result ?? null;
}

/** Everything about a title in one request, with artwork and videos in useful languages. */
const extrasFor = (language: string) => ({
  append_to_response: 'credits,images,videos',
  include_image_language: `${language.slice(0, 2)},en,null`,
  include_video_language: `${language.slice(0, 2)},en,null`,
});

interface Episode {
  episode_number: number;
  name?: string;
  overview?: string;
  still_path?: string | null;
  vote_average?: number;
}

interface Row {
  id: number;
  kind: 'movie' | 'show';
  title: string;
  year: number | null;
  poster: string | null;
  backdrop: string | null;
  tmdb_id: number | null;
  imdb_id: string | null;
  nfo_fields: string;
  manual_match: number;
}

const COLUMNS = 'id, kind, title, year, poster, backdrop, tmdb_id, imdb_id, nfo_fields, manual_match';

class TmdbError extends Error {
  status: number;
  constructor(status: number) {
    super(status === 401 ? 'TMDB rejected the API key. Check it under Settings → Server.' : `TMDB answered ${status}`);
    this.status = status;
  }
}

/** Artwork the server made itself, or fetched earlier; both may be replaced. */
const replaceable = (path: string | null) => !path || /(?:frame|poster|backdrop|still)-[\d-]+\.jpg$/.test(path);

function client(db: Db, config: Config, request: typeof fetch) {
  // TMDB issues a short v3 key and a long v4 token; accept either.
  const bearer = config.tmdbKey.length > 40;

  const call = async <T>(path: string, query: Record<string, string> = {}): Promise<T> => {
    const url = new URL(`${API}${path}`);
    for (const [name, value] of Object.entries({ language: config.tmdbLanguage, ...query })) {
      url.searchParams.set(name, value);
    }
    if (!bearer) url.searchParams.set('api_key', config.tmdbKey);
    const response = await request(url, {
      headers: bearer ? { Authorization: `Bearer ${config.tmdbKey}` } : {},
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new TmdbError(response.status);
    return (await response.json()) as T;
  };

  const download = async (remote: string, size: string, name: string): Promise<string> => {
    const response = await request(`${IMAGES}/${size}${remote}`, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new TmdbError(response.status);
    const output = join(config.dataDir, 'images', name);
    await writeFile(output, Buffer.from(await response.arrayBuffer()));
    return output;
  };

  const typeOf = (kind: string) => (kind === 'movie' ? 'movie' : 'tv');

  const findByImdb = async (kind: string, imdbId: string): Promise<number | null> => {
    const found = await call<{ movie_results: Result[]; tv_results: Result[] }>(`/find/${imdbId}`, {
      external_source: 'imdb_id',
    });
    return (kind === 'movie' ? found.movie_results : found.tv_results)?.[0]?.id ?? null;
  };

  const search = async (row: Row): Promise<number | null> => {
    const type = typeOf(row.kind);
    // The title as filed, then without a trailing subtitle or episode list.
    const shorter = row.title.split(/\s+[-–:]\s+/)[0]!;
    for (const title of new Set([row.title, shorter])) {
      const attempts: Record<string, string>[] = [{ query: title }];
      if (row.year) {
        attempts.unshift({ query: title, [type === 'movie' ? 'year' : 'first_air_date_year']: String(row.year) });
      }
      for (const query of attempts) {
        const { results } = await call<{ results: Result[] }>(`/search/${type}`, query);
        const match = bestMatch(results, title, row.year, row.kind);
        if (match) return match.id;
      }
    }
    return null;
  };

  /** Saves each season's name, description and poster. */
  const saveSeasons = async (showId: number, tmdbId: number, list: Season[], language: string) => {
    for (const season of list) {
      const poster = season.poster_path
        ? await download(season.poster_path, 'w500', `season-${showId}-${tmdbId}-${season.season_number}${language && `-${language}`}.jpg`)
        : null;
      db.prepare(
        `INSERT OR REPLACE INTO seasons (show_id, season, language, name, overview, poster)
         SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM items WHERE id = ?)`,
      ).run(showId, season.season_number, language, season.name || null, season.overview || null, poster, showId);
    }
  };

  /** Writes TMDB's details to a title. A hand-picked match replaces everything. */
  const apply = async (row: Row, tmdbId: number, manual: boolean): Promise<void> => {
    const type = typeOf(row.kind);
    const details = await call<Details>(`/${type}/${tmdbId}`, extrasFor(config.tmdbLanguage));
    const language = config.tmdbLanguage.slice(0, 2);
    const people = {
      cast: (details.credits?.cast ?? []).slice(0, 10).map((p) => p.name),
      directors:
        type === 'tv'
          ? (details.created_by ?? []).map((p) => p.name)
          : (details.credits?.crew ?? []).filter((p) => p.job === 'Director').map((p) => p.name),
    };
    let overview = details.overview;
    // Many titles have no description in smaller languages.
    if (!overview && !config.tmdbLanguage.startsWith('en')) {
      overview = (await call<Details>(`/${type}/${tmdbId}`, { language: 'en-US' })).overview;
    }
    const poster =
      details.poster_path && (manual || replaceable(row.poster))
        ? await download(details.poster_path, 'w500', `poster-${row.id}-${tmdbId}.jpg`)
        : null;
    const wide = chooseBackdrop(details.images?.backdrops ?? []) ?? details.backdrop_path;
    const backdrop =
      wide && (manual || replaceable(row.backdrop))
        ? await download(wide, 'original', `backdrop-${row.id}-${tmdbId}.jpg`)
        : null;
    const mark = chooseLogo(details.images?.logos ?? [], language);
    const logo = mark ? await download(mark, 'w500', `logo-${row.id}-${tmdbId}.png`) : null;
    const trailer = chooseTrailer(details.videos?.results ?? [], language);

    const local = new Set(manual ? [] : row.nfo_fields.split(','));
    const date = details.release_date ?? details.first_air_date;
    const genres = details.genres?.map((g) => g.name) ?? [];
    const values: Record<string, string | number | null> = {
      title: details.title ?? details.name ?? null,
      year: Number(date?.slice(0, 4)) || null,
      overview: overview || null,
      genres: genres.length ? JSON.stringify(genres) : null,
      rating: details.vote_average || null,
    };
    for (const field of Object.keys(values)) if (local.has(field)) values[field] = null;

    // Translations belong to the previous lookup, which may have been a different title.
    db.prepare('DELETE FROM translations WHERE item_id = ?').run(row.id);
    db.prepare('DELETE FROM seasons WHERE show_id = ?').run(row.id);
    if (type === 'tv') await saveSeasons(row.id, tmdbId, details.seasons ?? [], '');
    db.prepare(
      `UPDATE items SET title = COALESCE(?, title), year = COALESCE(?, year),
         overview = COALESCE(?, overview), genres = COALESCE(?, genres), rating = COALESCE(?, rating),
         poster = COALESCE(?, poster), backdrop = COALESCE(?, backdrop),
         tmdb_id = ?, imdb_id = COALESCE(?, imdb_id), tmdb_checked = 1,
         manual_match = MAX(manual_match, ?), people = ?, logo = ?, trailer = ?, collection_id = ?, released = ?,
         collection_checked = 1, original_title = ? WHERE id = ?`,
    ).run(
      values.title!, values.year!, values.overview!, values.genres!, values.rating!, poster, backdrop,
      tmdbId, details.imdb_id || null, manual ? 1 : 0, JSON.stringify(people), logo, trailer,
      details.belongs_to_collection?.id ?? null, date || null, originalName(details), row.id,
    );
  };

  /** Titles looked up before their original names were kept are asked for them once. */
  const originals = async (problems: string[]): Promise<void> => {
    const unasked = db
      .prepare(
        `SELECT id, kind, tmdb_id FROM items
         WHERE kind IN ('movie', 'show') AND tmdb_id IS NOT NULL AND original_title IS NULL`,
      )
      .all() as { id: number; kind: string; tmdb_id: number }[];
    const save = db.prepare('UPDATE items SET original_title = ? WHERE id = ?');
    try {
      for (const row of unasked) {
        let details: Details | null = null;
        try {
          details = await call<Details>(`/${typeOf(row.kind)}/${row.tmdb_id}`);
        } catch (error) {
          if (!(error instanceof TmdbError && error.status === 404)) throw error;
        }
        save.run(originalName(details), row.id);
      }
    } catch (error) {
      problems.push(`Original titles: ${(error as Error).message}`);
    }
  };

  /** Learns which films belong together, and fetches each collection's name and artwork. */
  const collections = async (problems: string[]): Promise<void> => {
    try {
      // Films looked up before collections were known are asked about once.
      const unasked = db
        .prepare(`SELECT id, tmdb_id FROM items WHERE kind = 'movie' AND tmdb_id IS NOT NULL AND collection_checked = 0`)
        .all() as { id: number; tmdb_id: number }[];
      for (const row of unasked) {
        let details: Details | null = null;
        try {
          details = await call<Details>(`/movie/${row.tmdb_id}`);
        } catch (error) {
          if (!(error instanceof TmdbError && error.status === 404)) throw error;
        }
        db.prepare('UPDATE items SET collection_id = ?, released = ?, collection_checked = 1 WHERE id = ?').run(
          details?.belongs_to_collection?.id ?? null, details?.release_date || null, row.id,
        );
      }

      const languages = [config.tmdbLanguage, ...listUsers(db).map((u) => APP_LANGUAGES[u.preferences.appLanguage])];
      for (const language of new Set(languages)) {
        if (!language) continue;
        // The server's own language is stored without a code, like other base descriptions.
        const base = language === config.tmdbLanguage;
        const code = base ? '' : language.slice(0, 2);
        // A collection is only shown once two of its films are here.
        const missing = db
          .prepare(
            `SELECT collection_id AS id FROM items WHERE collection_id IS NOT NULL
             GROUP BY collection_id HAVING COUNT(*) > 1
             AND NOT EXISTS (SELECT 1 FROM collections WHERE collections.id = items.collection_id AND language = ?)`,
          )
          .all(code) as { id: number }[];
        for (const { id } of missing) {
          const found = await call<Collection>(`/collection/${id}`, { language });
          const poster = found.poster_path
            ? await download(found.poster_path, 'w500', `collection-poster-${id}${code && `-${code}`}.jpg`)
            : null;
          const backdrop =
            base && found.backdrop_path
              ? await download(found.backdrop_path, 'original', `collection-backdrop-${id}.jpg`)
              : null;
          db.prepare(
            `INSERT OR REPLACE INTO collections (id, language, name, overview, poster, backdrop) VALUES (?, ?, ?, ?, ?, ?)`,
          ).run(id, code, found.name || null, found.overview || null, poster, backdrop);
        }
      }
    } catch (error) {
      problems.push(`Collections: ${(error as Error).message}`);
    }
  };

  /** Fills in episode titles, descriptions and pictures for matched shows. */
  const episodes = async (problems: string[]): Promise<void> => {
    const seasons = db
      .prepare(
        `SELECT DISTINCT show.id AS showId, show.tmdb_id AS tmdbId, show.title, episode.season
         FROM items AS episode JOIN items AS show ON show.id = episode.parent_id
         WHERE episode.kind = 'episode' AND episode.tmdb_checked = 0 AND show.tmdb_id IS NOT NULL`,
      )
      .all() as { showId: number; tmdbId: number; title: string; season: number }[];

    for (const { showId, tmdbId, title, season } of seasons) {
      try {
        let found: Episode[] = [];
        try {
          found = (await call<{ episodes: Episode[] }>(`/tv/${tmdbId}/season/${season}`)).episodes;
        } catch (error) {
          if (!(error instanceof TmdbError && error.status === 404)) throw error;
        }
        const rows = db
          .prepare(
            `SELECT id, episode, backdrop, nfo_fields FROM items
             WHERE parent_id = ? AND season = ? AND tmdb_checked = 0`,
          )
          .all(showId, season) as { id: number; episode: number; backdrop: string | null; nfo_fields: string }[];
        for (const row of rows) {
          const match = found.find((e) => e.episode_number === row.episode);
          const local = new Set(row.nfo_fields.split(','));
          const still =
            match?.still_path && replaceable(row.backdrop)
              ? await download(match.still_path, 'w780', `still-${row.id}-${tmdbId}.jpg`)
              : null;
          db.prepare(
            `UPDATE items SET title = COALESCE(?, title), overview = COALESCE(?, overview),
               rating = COALESCE(?, rating), backdrop = COALESCE(?, backdrop), tmdb_id = ?, tmdb_checked = 1
             WHERE id = ?`,
          ).run(
            local.has('title') ? null : match?.name || null,
            local.has('overview') ? null : match?.overview || null,
            local.has('rating') ? null : match?.vote_average || null,
            still,
            match ? tmdbId : null,
            row.id,
          );
        }
      } catch (error) {
        problems.push(`Episodes of ${title}, season ${season}: ${(error as Error).message}`);
        if (error instanceof TmdbError && error.status === 401) return;
      }
    }
  };

  /** Fetches official titles in the languages that profiles use. */
  const translate = async (problems: string[]): Promise<void> => {
    const used = new Set(listUsers(db).map((u) => APP_LANGUAGES[u.preferences.appLanguage]));
    const save = db.prepare(
      `INSERT OR REPLACE INTO translations (item_id, language, title, overview, genres, logo, trailer)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const language of used) {
      if (!language || language === config.tmdbLanguage) continue;
      const code = language.slice(0, 2);
      const missing = `NOT EXISTS (SELECT 1 FROM translations WHERE item_id = items.id AND language = ?)`;
      try {
        const titles = db
          .prepare(
            `SELECT id, kind, tmdb_id FROM items
             WHERE kind IN ('movie', 'show') AND tmdb_id IS NOT NULL AND ${missing}`,
          )
          .all(code) as { id: number; kind: string; tmdb_id: number }[];
        for (const row of titles) {
          const details = await call<Details>(`/${typeOf(row.kind)}/${row.tmdb_id}`, {
            language,
            ...extrasFor(language),
          });
          const genres = details.genres?.map((g) => g.name) ?? [];
          const mark = chooseLogo(details.images?.logos ?? [], code);
          const logo = mark ? await download(mark, 'w500', `logo-${row.id}-${row.tmdb_id}-${code}.png`) : null;
          save.run(
            row.id, code, details.title ?? details.name ?? null, details.overview || null,
            genres.length ? JSON.stringify(genres) : null, logo,
            chooseTrailer(details.videos?.results ?? [], code),
          );
          if (row.kind === 'show') await saveSeasons(row.id, row.tmdb_id, details.seasons ?? [], code);
        }
        const seasons = db
          .prepare(
            `SELECT DISTINCT items.parent_id AS showId, show.tmdb_id AS tmdbId, items.season
             FROM items JOIN items AS show ON show.id = items.parent_id
             WHERE items.kind = 'episode' AND show.tmdb_id IS NOT NULL AND ${missing}`,
          )
          .all(code) as { showId: number; tmdbId: number; season: number }[];
        for (const { showId, tmdbId, season } of seasons) {
          let found: Episode[] = [];
          try {
            found = (await call<{ episodes: Episode[] }>(`/tv/${tmdbId}/season/${season}`, { language })).episodes;
          } catch (error) {
            if (!(error instanceof TmdbError && error.status === 404)) throw error;
          }
          const rows = db
            .prepare('SELECT id, episode FROM items WHERE parent_id = ? AND season = ?')
            .all(showId, season) as { id: number; episode: number }[];
          for (const row of rows) {
            const match = found.find((e) => e.episode_number === row.episode);
            save.run(row.id, code, match?.name || null, match?.overview || null, null, null, null);
          }
        }
      } catch (error) {
        problems.push(`Titles in ${language}: ${(error as Error).message}`);
        if (error instanceof TmdbError && error.status === 401) return;
      }
    }
  };

  return { findByImdb, search, apply, originals, episodes, translate, collections };
}

/**
 * Fills in descriptions and artwork for everything that has not been looked up yet.
 * Local .nfo text and artwork win over TMDB.
 */
export async function enrichFromTmdb(
  db: Db,
  config: Config,
  problems: string[],
  request: typeof fetch = fetch,
): Promise<void> {
  const tmdb = client(db, config, request);
  const rows = db
    .prepare(`SELECT ${COLUMNS} FROM items WHERE kind IN ('movie', 'show') AND tmdb_checked = 0`)
    .all() as unknown as Row[];

  for (const row of rows) {
    try {
      const id =
        row.tmdb_id ?? (row.imdb_id ? await tmdb.findByImdb(row.kind, row.imdb_id) : null) ?? (await tmdb.search(row));
      // A match chosen by hand keeps overriding local files.
      if (id) await tmdb.apply(row, id, row.manual_match === 1);
      else db.prepare('UPDATE items SET tmdb_checked = 1 WHERE id = ?').run(row.id);
    } catch (error) {
      // Left unchecked, so the next scan tries again.
      problems.push(`Details for ${row.title}: ${(error as Error).message}`);
      if (error instanceof TmdbError && error.status === 401) return;
    }
  }
  await tmdb.originals(problems);
  await tmdb.episodes(problems);
  await tmdb.translate(problems);
  await tmdb.collections(problems);
}

/** Applies the title an administrator identified by its IMDb ID. */
export async function matchByImdb(
  db: Db,
  config: Config,
  itemId: number,
  imdbId: string,
  request: typeof fetch = fetch,
): Promise<void> {
  if (!config.tmdbKey) {
    throw new HttpError(400, 'Add a TMDB API key under Settings → Server first. It is used to read the details.');
  }
  const row = db.prepare(`SELECT ${COLUMNS} FROM items WHERE id = ?`).get(itemId) as unknown as Row;
  const tmdb = client(db, config, request);
  try {
    const tmdbId = await tmdb.findByImdb(row.kind, imdbId);
    if (!tmdbId) {
      const wanted = row.kind === 'movie' ? 'movie' : 'TV show';
      throw new HttpError(404, `TMDB knows no ${wanted} with the ID ${imdbId}.`);
    }
    await tmdb.apply(row, tmdbId, true);
    db.prepare('UPDATE items SET imdb_id = ? WHERE id = ?').run(imdbId, itemId);
    db.prepare('UPDATE items SET tmdb_checked = 0 WHERE parent_id = ?').run(itemId);
    await tmdb.episodes([]);
    await tmdb.translate([]);
    await tmdb.collections([]);
  } catch (error) {
    if (error instanceof TmdbError) throw new HttpError(502, error.message);
    throw error;
  }
}

/** Movies and shows that were looked up but still lack a description or a cover. */
export const unmatchedWhere = `kind IN ('movie', 'show') AND tmdb_checked = 1 AND tmdb_id IS NULL
  AND (overview IS NULL OR poster IS NULL)`;
