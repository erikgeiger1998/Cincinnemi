import { constants, type Dirent } from 'node:fs';
import { access, readdir, realpath, rm, stat, statfs, unlink, lstat } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import type { Db } from './db.ts';
import { HttpError } from './http.ts';
import { isInside, listLibraries } from './libraries.ts';
import { version } from './library.ts';
import { isExtraFile, isExtraFolder, VIDEO_EXTENSIONS } from './names.ts';
import { SUBTITLE_EXTENSIONS } from './subtitles.ts';

/** Files that only describe a video, and go with it. */
const COMPANIONS = new Set([...SUBTITLE_EXTENSIONS, '.idx', '.sub', '.sup', '.nfo', '.jpg', '.jpeg', '.png', '.webp', '.txt']);
const SUBTITLE_FOLDER = /^(?:subs?|subtitles?)$/i;

const writable = (path: string) => access(path, constants.W_OK).then(() => true, () => false);
const size = async (path: string) => (await stat(path).catch(() => null))?.size ?? 0;

/** Space on the disks that hold the libraries, and what each movie takes. */
export async function storageReport(db: Db) {
  const sizes = new Map(
    (db.prepare('SELECT root, SUM(CAST(signature AS INTEGER)) AS bytes FROM items WHERE path IS NOT NULL GROUP BY root').all() as
      { root: string; bytes: number }[]).map((row) => [row.root, row.bytes]),
  );
  interface Disk {
    total: number | null;
    free: number | null;
    folders: { path: string; kind: string; bytes: number; writable: boolean }[];
  }
  const disks = new Map<string, Disk>();
  for (const library of listLibraries(db)) {
    const info = await stat(library.path).catch(() => null);
    const space = info ? await statfs(library.path).catch(() => null) : null;
    // Folders on the same disk share its space, so they are shown together.
    const key = info ? `disk ${info.dev}` : `missing ${library.path}`;
    const disk = disks.get(key) ?? {
      total: space ? space.blocks * space.bsize : null,
      free: space ? space.bavail * space.bsize : null,
      folders: [],
    };
    disk.folders.push({
      path: library.path,
      kind: library.kind,
      bytes: sizes.get(library.path) ?? 0,
      writable: info ? await writable(library.path) : false,
    });
    disks.set(key, disk);
  }
  const movies = db
    .prepare(
      `SELECT id, title, year, path, CAST(signature AS INTEGER) AS bytes, added_at AS addedAt, poster
       FROM items WHERE kind = 'movie' ORDER BY bytes DESC`,
    )
    .all() as {
      id: number; title: string; year: number | null; path: string; bytes: number | null; addedAt: number;
      poster: string | null;
    }[];
  return {
    disks: [...disks.values()],
    movies: movies.map((movie) => ({
      ...movie,
      poster: movie.poster ? `/api/images/${movie.id}/poster?v=${version(movie.poster)}` : null,
    })),
  };
}

export interface Deletion {
  /** Set when the movie has a folder to itself, which then goes as a whole. */
  folder: string | null;
  files: { path: string; bytes: number }[];
  bytes: number;
  writable: boolean;
}

/** Everything below a folder, or null when something in it is not plainly part of one movie. */
async function ownFolder(folder: string, video: string): Promise<string[] | null> {
  const found: string[] = [];
  const queue = [{ path: folder, extra: false }];
  while (queue.length) {
    const { path, extra } = queue.pop()!;
    let entries: Dirent[];
    try {
      entries = await readdir(path, { withFileTypes: true });
    } catch {
      return null;
    }
    for (const entry of entries) {
      const full = join(path, entry.name);
      if (entry.isDirectory()) {
        if (!extra && !isExtraFolder(entry.name) && !SUBTITLE_FOLDER.test(entry.name)) return null;
        queue.push({ path: full, extra: extra || isExtraFolder(entry.name) });
      } else if (!entry.isFile()) {
        return null;
      } else {
        const extension = extname(entry.name).toLowerCase();
        const known =
          full === video || extra || entry.name.startsWith('.') || COMPANIONS.has(extension) ||
          (VIDEO_EXTENSIONS.has(extension) && isExtraFile(basename(entry.name, extname(entry.name))));
        if (!known) return null;
        found.push(full);
      }
    }
  }
  return found;
}

/** The film's own file and the files named after it, when it shares a folder with others. */
export async function besideFiles(video: string): Promise<string[]> {
  const folder = dirname(video);
  const entries = (await readdir(folder, { withFileTypes: true })).filter((entry) => entry.isFile());
  const stemOf = (name: string) => basename(name, extname(name));
  const named = (name: string, stem: string) => stemOf(name) === stem || name.startsWith(`${stem}.`) || name.startsWith(`${stem}-`);
  const own = stemOf(basename(video));
  // "Film.2.srt" belongs to "Film.2.mkv", not to "Film.mkv".
  const longer = entries
    .filter((entry) => VIDEO_EXTENSIONS.has(extname(entry.name).toLowerCase()))
    .map((entry) => stemOf(entry.name))
    .filter((stem) => stem !== own && stem.length > own.length);
  const beside = entries
    .filter((entry) => COMPANIONS.has(extname(entry.name).toLowerCase()))
    .filter((entry) => named(entry.name, own) && !longer.some((stem) => named(entry.name, stem)))
    .map((entry) => join(folder, entry.name));
  return [video, ...beside];
}

/** What deleting a movie would remove from the disk. Nothing is changed. */
export async function planDeletion(db: Db, id: number): Promise<Deletion> {
  const item = db.prepare("SELECT path, root FROM items WHERE id = ? AND kind = 'movie'").get(id) as
    | { path: string; root: string }
    | undefined;
  if (!item) throw new HttpError(404, 'That movie is no longer in the library.');
  if (!listLibraries(db).some((library) => library.path === item.root)) {
    throw new HttpError(404, 'That movie is no longer in the library.');
  }
  const info = await lstat(item.path).catch(() => null);
  if (!info?.isFile()) throw new HttpError(404, 'The video file is missing. Check that your media storage is mounted.');
  const [target, root] = await Promise.all([realpath(item.path), realpath(item.root)]);
  if (!isInside(target, root)) throw new HttpError(403, 'That file is outside its library, so it is not deleted.');

  const folder = dirname(item.path);
  const others = db
    .prepare("SELECT COUNT(*) AS n FROM items WHERE id != ? AND path IS NOT NULL AND substr(path, 1, length(?)) = ?")
    .get(id, join(folder, '/'), join(folder, '/')) as { n: number };
  const whole = folder !== item.root && others.n === 0 ? await ownFolder(folder, item.path) : null;
  const paths = whole ?? (await besideFiles(item.path));
  const files = await Promise.all(paths.map(async (path) => ({ path, bytes: await size(path) })));
  return {
    folder: whole ? folder : null,
    files,
    bytes: files.reduce((sum, file) => sum + file.bytes, 0),
    writable: (await writable(folder)) && (!whole || (await writable(dirname(folder)))),
  };
}

export const READ_ONLY =
  'The server is not allowed to delete from this folder. Make the media folder writable for it first.';

/** Removes the files of a planned deletion. The video goes first: if that fails, nothing else is touched. */
export async function deleteFiles(plan: Deletion, video: string): Promise<void> {
  if (!plan.writable) throw new HttpError(403, READ_ONLY);
  try {
    await unlink(video);
    if (plan.folder) await rm(plan.folder, { recursive: true, force: true });
    else for (const file of plan.files) if (file.path !== video) await rm(file.path, { force: true });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? '';
    if (['EROFS', 'EACCES', 'EPERM'].includes(code)) throw new HttpError(403, READ_ONLY);
    throw error;
  }
}
