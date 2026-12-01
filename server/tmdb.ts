import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Config } from './config.ts';
import type { Db } from './db.ts';

const API = 'https://api.themoviedb.org/3';
const IMAGES = 'https://image.tmdb.org/t/p';

interface Result {
  id: number;
  title?: string;
  name?: string;
  overview?: string;
  vote_average?: number;
  genre_ids?: number[];
  poster_path?: string | null;
  backdrop_path?: string | null;
}

interface Row {
  id: number;
  kind: 'movie' | 'show';
  title: string;
  year: number | null;
  poster: string | null;
  backdrop: string | null;
}

/**
 * Fills in descriptions and artwork for movies and shows that have not been looked up yet.
 * Local .nfo text and artwork always win over TMDB.
 */
export async function enrichFromTmdb(
  db: Db,
  config: Config,
  problems: string[],
  request: typeof fetch = fetch,
): Promise<void> {
  // TMDB issues a short v3 key and a long v4 token; accept either.
  const bearer = config.tmdbKey.length > 40;
  const call = async (path: string, query: Record<string, string>) => {
    const url = new URL(`${API}${path}`);
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
    if (!bearer) url.searchParams.set('api_key', config.tmdbKey);
    const response = await request(url, {
      headers: bearer ? { Authorization: `Bearer ${config.tmdbKey}` } : {},
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`TMDB answered ${response.status}`);
    return response.json();
  };

  const download = async (remote: string, size: string, name: string): Promise<string> => {
    const response = await request(`${IMAGES}/${size}${remote}`, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`TMDB image answered ${response.status}`);
    const output = join(config.dataDir, 'images', name);
    await writeFile(output, Buffer.from(await response.arrayBuffer()));
    return output;
  };

  const rows = db
    .prepare(
      `SELECT id, kind, title, year, poster, backdrop FROM items
       WHERE kind IN ('movie', 'show') AND tmdb_checked = 0`,
    )
    .all() as unknown as Row[];
  if (!rows.length) return;

  try {
    const genres = new Map<number, string>();
    for (const type of ['movie', 'tv']) {
      const list = (await call(`/genre/${type}/list`, { language: config.tmdbLanguage })) as {
        genres: { id: number; name: string }[];
      };
      for (const genre of list.genres) genres.set(genre.id, genre.name);
    }

    for (const row of rows) {
      const type = row.kind === 'movie' ? 'movie' : 'tv';
      const query: Record<string, string> = { query: row.title, language: config.tmdbLanguage };
      if (row.year) query[type === 'movie' ? 'year' : 'first_air_date_year'] = String(row.year);
      const { results } = (await call(`/search/${type}`, query)) as { results: Result[] };
      const match = results[0];
      if (match) {
        // Generated video frames are placeholders, so real artwork replaces them.
        const generated = !row.backdrop || /frame-\d+\.jpg$/.test(row.backdrop);
        const poster =
          !row.poster && match.poster_path
            ? await download(match.poster_path, 'w500', `poster-${row.id}.jpg`)
            : null;
        const backdrop =
          generated && match.backdrop_path
            ? await download(match.backdrop_path, 'w1280', `backdrop-${row.id}.jpg`)
            : null;
        const names = (match.genre_ids ?? []).map((id) => genres.get(id)).filter(Boolean);
        db.prepare(
          `UPDATE items SET overview = COALESCE(overview, ?), rating = COALESCE(rating, ?),
             genres = COALESCE(genres, ?), poster = COALESCE(?, poster),
             backdrop = COALESCE(?, backdrop) WHERE id = ?`,
        ).run(
          match.overview || null,
          match.vote_average || null,
          names.length ? JSON.stringify(names) : null,
          poster,
          backdrop,
          row.id,
        );
      }
      db.prepare('UPDATE items SET tmdb_checked = 1 WHERE id = ?').run(row.id);
    }
  } catch (error) {
    // Unchecked titles are retried on the next scan.
    problems.push(`Metadata lookup stopped: ${(error as Error).message}`);
  }
}
