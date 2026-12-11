import { constants } from 'node:fs';
import { access, cp, mkdir, realpath, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import type { Db } from './db.ts';
import { HttpError } from './http.ts';
import { isInside, listLibraries } from './libraries.ts';
import { parseEpisodeName, parseShowName } from './names.ts';
import { besideFiles } from './storage.ts';

/** Episodes that were put in a movie library, and so are read as movies. */
export interface Misfiled {
  /** The folder that goes as a whole, or the one video file that sits loose in the library. */
  key: string;
  folder: boolean;
  title: string;
  /** Where it is now, as a path below its library. */
  from: string;
  /** The library it is in. */
  root: string;
  episodes: number;
  bytes: number;
}

const writable = (path: string) => access(path, constants.W_OK).then(() => true, () => false);

/** Movies whose file names say they are episodes (S01E02, 1x02), grouped by the folder they share. */
export function findMisfiled(db: Db): Misfiled[] {
  const roots = listLibraries(db).filter((l) => l.kind === 'movies').map((l) => l.path);
  const rows = db
    .prepare("SELECT path, root, CAST(signature AS INTEGER) AS bytes FROM items WHERE kind = 'movie' AND path IS NOT NULL")
    .all() as { path: string; root: string; bytes: number | null }[];
  const episodes = rows.filter(
    (r) => roots.includes(r.root) && parseEpisodeName(basename(r.path, extname(r.path))) !== null,
  );
  const found = new Map<string, Misfiled>();
  for (const row of episodes) {
    const folder = dirname(row.path);
    const inRoot = folder === row.root;
    // A folder is moved whole only if everything the library holds in it is an episode too.
    const there = rows.filter((r) => r.path.startsWith(join(folder, '/')));
    const whole = !inRoot && there.every((r) => episodes.includes(r));
    const key = whole ? folder : row.path;
    const entry = found.get(key) ?? {
      key, folder: whole,
      title: parseShowName(basename(whole ? folder : row.path, whole ? '' : extname(row.path))).title,
      from: key.slice(row.root.length + 1), root: row.root, episodes: 0, bytes: 0,
    };
    entry.episodes += 1;
    entry.bytes += row.bytes ?? 0;
    found.set(key, entry);
  }
  return [...found.values()].sort((a, b) => a.title.localeCompare(b.title));
}

async function move(from: string, to: string): Promise<void> {
  if (await stat(to).catch(() => null)) throw new HttpError(409, 'Something with that name is already in the TV show folder.');
  await mkdir(dirname(to), { recursive: true });
  try {
    await rename(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
    // Another disk: copy first, and remove the original only once the copy is whole.
    await cp(from, to, { recursive: true, errorOnExist: true, force: false });
    await rm(from, { recursive: true });
  }
}

export interface Moved {
  key: string;
  title: string;
  /** The name of the folder the series now has, for telling Sonarr. */
  name: string;
  ok: boolean;
  message?: string;
}

/** Moves the chosen groups (by key, as findMisfiled lists them) into a TV show library. */
export async function moveMisfiled(db: Db, keys: string[], target: string): Promise<Moved[]> {
  const shows = listLibraries(db).filter((l) => l.kind === 'shows');
  if (!shows.some((l) => l.path === target)) throw new HttpError(400, 'Choose one of the TV show folders.');
  if (!(await writable(target))) throw new HttpError(403, 'The server is not allowed to write to that folder.');
  const planned = findMisfiled(db).filter((m) => keys.includes(m.key));
  const results: Moved[] = [];
  for (const item of planned) {
    const name = item.folder ? basename(item.key) : item.title;
    const result: Moved = { key: item.key, title: item.title, name, ok: false };
    try {
      const [real, root] = await Promise.all([realpath(item.key), realpath(item.root)]);
      if (!isInside(real, root)) throw new HttpError(403, 'That is outside its library, so it is left alone.');
      if (!(await writable(dirname(item.key)))) throw new HttpError(403, 'The server is not allowed to move files out of that folder.');
      if (item.folder) await move(item.key, join(target, name));
      else {
        // A loose file goes with the subtitles named after it, into a folder of the series' name.
        for (const file of await besideFiles(item.key)) await move(file, join(target, name, basename(file)));
      }
      result.ok = true;
    } catch (error) {
      result.message = error instanceof Error ? error.message : 'Moving failed.';
    }
    results.push(result);
  }
  return results;
}
