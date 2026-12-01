import type { Dirent } from 'node:fs';
import { readdir, realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { HttpError } from './http.ts';

export type LibraryKind = 'movies' | 'shows';

export interface Library {
  id: number;
  kind: LibraryKind;
  path: string;
}

export const listLibraries = (db: Db) =>
  db.prepare('SELECT id, kind, path FROM libraries ORDER BY kind, path').all() as unknown as Library[];

/**
 * Adds the folders from the environment once, on first start. Afterwards the app is in
 * charge, so a library removed there does not come back after a restart.
 */
export function seedLibraries(db: Db, config: Config): void {
  if (db.prepare("SELECT 1 FROM settings WHERE key = 'librariesSeeded'").get()) return;
  const insert = db.prepare('INSERT OR IGNORE INTO libraries (kind, path) VALUES (?, ?)');
  for (const path of config.movieDirs) insert.run('movies', path);
  for (const path of config.showDirs) insert.run('shows', path);
  if (config.movieDirs.length || config.showDirs.length) {
    db.prepare("INSERT INTO settings (key, value) VALUES ('librariesSeeded', 'true')").run();
  }
}

export const isInside = (child: string, parent: string) =>
  child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);

/** Folders that may be browsed: the configured roots and the ones from the environment. */
const allowedRoots = (config: Config) => [...new Set([...config.mediaRoots, ...config.movieDirs, ...config.showDirs])];

const real = (path: string) => realpath(path).catch(() => null);

/** Checks that a folder exists inside an allowed root, following any links to be sure. */
async function checkFolder(config: Config, input: unknown): Promise<string> {
  if (typeof input !== 'string' || !isAbsolute(input) || input.includes('\0') || input.length > 1000) {
    throw new HttpError(
      400,
      sep === '\\' ? 'Enter a full folder path, starting with a drive letter such as C:\\.' : 'Enter a full folder path, starting with /.',
    );
  }
  const path = resolve(input);
  const target = await real(path);
  const refused = new HttpError(
    403,
    `Choose a folder inside: ${allowedRoots(config).join(', ')}. The server setting CINCINNEMI_MEDIA_ROOTS changes this list.`,
  );
  // Decide whether the path is allowed before revealing whether it exists.
  const roots = (await Promise.all(allowedRoots(config).map(real))).filter((root) => root !== null);
  if (!target) {
    if (!allowedRoots(config).some((root) => isInside(path, root))) throw refused;
    throw new HttpError(404, 'That folder does not exist, or the server may not read it.');
  }
  if (!roots.some((root) => isInside(target, root))) throw refused;
  const data = (await real(config.dataDir)) ?? config.dataDir;
  if (isInside(target, data)) throw new HttpError(403, "The server's own data folder cannot be a library.");
  if (!(await stat(target)).isDirectory()) throw new HttpError(400, 'That is a file, not a folder.');
  return path;
}

export async function browseFolders(config: Config, input: string | null) {
  if (!input) {
    const present: string[] = [];
    for (const root of allowedRoots(config)) {
      if ((await stat(root).catch(() => null))?.isDirectory()) present.push(root);
    }
    return { path: null, parent: null, folders: present.map((path) => ({ name: path, path })) };
  }
  const path = await checkFolder(config, input);
  let entries: Dirent[];
  try {
    entries = await readdir(path, { withFileTypes: true });
  } catch {
    throw new HttpError(403, 'The server is not allowed to read that folder.');
  }
  const atRoot = allowedRoots(config).includes(path);
  return {
    path,
    parent: atRoot ? null : dirname(path),
    folders: entries
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => ({ name: entry.name, path: join(path, entry.name) }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

export async function addLibrary(db: Db, config: Config, kind: unknown, input: unknown): Promise<Library> {
  if (kind !== 'movies' && kind !== 'shows') throw new HttpError(400, 'Choose movies or TV shows.');
  const path = await checkFolder(config, input);
  // Nested libraries would list the same video twice.
  const clash = listLibraries(db).find((l) => isInside(path, l.path) || isInside(l.path, path));
  if (clash) throw new HttpError(409, `That folder overlaps the library ${clash.path}.`);
  const result = db.prepare('INSERT INTO libraries (kind, path) VALUES (?, ?)').run(kind, path);
  db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('librariesSeeded', 'true')").run();
  return { id: Number(result.lastInsertRowid), kind, path };
}

/** Forgets a library and the watch history of its titles. Files are never touched. */
export function removeLibrary(db: Db, id: number): void {
  const library = listLibraries(db).find((l) => l.id === id);
  if (!library) throw new HttpError(404, 'That library no longer exists.');
  db.prepare('DELETE FROM libraries WHERE id = ?').run(id);
  db.prepare('DELETE FROM items WHERE root = ?').run(library.path);
}

export async function describeLibraries(db: Db) {
  const count = db.prepare(
    `SELECT COUNT(*) FILTER (WHERE kind = 'movie') AS movies, COUNT(*) FILTER (WHERE kind = 'show') AS shows,
       COUNT(*) FILTER (WHERE kind = 'episode') AS episodes FROM items WHERE root = ?`,
  );
  return Promise.all(
    listLibraries(db).map(async (library) => ({
      ...library,
      available: Boolean((await stat(library.path).catch(() => null))?.isDirectory()),
      ...(count.get(library.path) as { movies: number; shows: number; episodes: number }),
    })),
  );
}
