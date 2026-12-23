import { constants, type Dirent } from 'node:fs';
import { access, readdir, realpath, rm, stat, statfs, unlink, lstat } from 'node:fs/promises';
import { basename, dirname, extname, join, relative, sep } from 'node:path';
import type { Db } from './db.ts';
import { HttpError } from './http.ts';
import { isInside, listLibraries } from './libraries.ts';
import { version } from './library.ts';
import { isExtraFile, isExtraFolder, VIDEO_EXTENSIONS } from './names.ts';
import { SUBTITLE_EXTENSIONS } from './subtitles.ts';
import { homeOf, KEPT, removeEmptyKept, storedFiles, type StoredFile } from './versions.ts';

/** Files that only describe a video, and go with it. */
const COMPANIONS = new Set([...SUBTITLE_EXTENSIONS, '.idx', '.sub', '.sup', '.nfo', '.jpg', '.jpeg', '.png', '.webp', '.txt']);
const SUBTITLE_FOLDER = /^(?:subs?|subtitles?)$/i;

const writable = (path: string) => access(path, constants.W_OK).then(() => true, () => false);
const size = async (path: string) => (await stat(path).catch(() => null))?.size ?? 0;

/** Space on the disks that hold the libraries, and what each movie takes. */
export async function storageReport(db: Db) {
  const sizes = new Map(
    (db.prepare(
      `SELECT root, SUM(bytes) AS bytes FROM (
         SELECT root, CAST(signature AS INTEGER) AS bytes FROM items WHERE path IS NOT NULL
         UNION ALL SELECT root, CAST(versions.signature AS INTEGER) FROM versions JOIN items ON items.id = item_id
       ) GROUP BY root`,
    ).all() as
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
  // Most titles have one file. The others are listed with each of their languages.
  const several = new Set((db.prepare('SELECT DISTINCT item_id AS id FROM versions').all() as { id: number }[]).map((r) => r.id));
  const withFiles = <T extends { id: number; bytes: number | null }>(row: T) => {
    const files = several.has(row.id) ? storedFiles(db, row.id) : [];
    return { ...row, bytes: files.length ? files.reduce((sum, file) => sum + file.bytes, 0) : row.bytes, files };
  };
  const movies = db
    .prepare(
      `SELECT id, title, year, path, CAST(signature AS INTEGER) AS bytes, added_at AS addedAt, poster
       FROM items WHERE kind = 'movie' ORDER BY bytes DESC`,
    )
    .all() as {
      id: number; title: string; year: number | null; path: string; bytes: number | null; addedAt: number;
      poster: string | null;
    }[];
  const episodes = db
    .prepare(
      `SELECT id, parent_id AS showId, season, episode, title, path, CAST(signature AS INTEGER) AS bytes
       FROM items WHERE kind = 'episode' AND path IS NOT NULL ORDER BY season, episode`,
    )
    .all() as {
      id: number; showId: number; season: number | null; episode: number | null; title: string | null; path: string;
      bytes: number | null;
    }[];
  const shows = (
    db.prepare("SELECT id, title, year, poster FROM items WHERE kind = 'show'").all() as {
      id: number; title: string; year: number | null; poster: string | null;
    }[]
  ).map((show) => {
    const own = episodes.filter((e) => e.showId === show.id).map(withFiles);
    const seasons = new Map<number, typeof own>();
    for (const e of own) seasons.set(e.season ?? 0, [...(seasons.get(e.season ?? 0) ?? []), e]);
    return {
      id: show.id, title: show.title, year: show.year,
      poster: show.poster ? `/api/images/${show.id}/poster?v=${version(show.poster)}` : null,
      bytes: own.reduce((sum, e) => sum + (e.bytes ?? 0), 0),
      episodes: own.length,
      seasons: [...seasons].map(([season, list]) => ({
        season,
        bytes: list.reduce((sum, e) => sum + (e.bytes ?? 0), 0),
        episodes: list.map((e) => ({ id: e.id, episode: e.episode ?? 0, title: e.title, bytes: e.bytes ?? 0, path: e.path, files: e.files })),
      })),
    };
  });
  return {
    shows,
    disks: [...disks.values()],
    movies: movies
      .map((movie) => ({
        ...withFiles(movie),
        poster: movie.poster ? `/api/images/${movie.id}/poster?v=${version(movie.poster)}` : null,
      }))
      .sort((a, b) => (b.bytes ?? 0) - (a.bytes ?? 0)),
  };
}

export interface Deletion {
  /** Set when the movie has a folder to itself, which then goes as a whole. */
  folder: string | null;
  files: { path: string; bytes: number }[];
  bytes: number;
  writable: boolean;
  /** Every video of the movie, one for each language, wherever it is. */
  versions: StoredFile[];
}

/** Everything below a folder, or null when something in it is not plainly part of one movie. */
async function ownFolder(folder: string, videos: string[]): Promise<string[] | null> {
  const found: string[] = [];
  const queue = [{ path: folder, extra: false, kept: false }];
  while (queue.length) {
    const { path, extra, kept } = queue.pop()!;
    let entries: Dirent[];
    try {
      entries = await readdir(path, { withFileTypes: true });
    } catch {
      return null;
    }
    for (const entry of entries) {
      const full = join(path, entry.name);
      if (entry.isDirectory()) {
        const inKept = kept || entry.name === KEPT;
        if (!extra && !inKept && !isExtraFolder(entry.name) && !SUBTITLE_FOLDER.test(entry.name)) return null;
        queue.push({ path: full, extra: extra || isExtraFolder(entry.name), kept: inKept });
      } else if (!entry.isFile()) {
        return null;
      } else {
        const extension = extname(entry.name).toLowerCase();
        const known =
          videos.includes(full) || extra || entry.name.startsWith('.') || COMPANIONS.has(extension) ||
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

/** The checks before a video is deleted: it is a file, and really inside its library. */
async function checkInside(path: string, root: string): Promise<void> {
  const info = await lstat(path).catch(() => null);
  if (!info?.isFile()) throw new HttpError(404, 'The video file is missing. Check that your media storage is mounted.');
  const [target, realRoot] = await Promise.all([realpath(path), realpath(root)]);
  if (!isInside(target, realRoot)) throw new HttpError(403, 'That file is outside its library, so it is not deleted.');
}

/**
 * What deleting a movie would remove from the disk. Nothing is changed. A movie that is here in several
 * languages can lose only some of them: `only` names those, by the numbers in `versions`.
 */
export async function planDeletion(db: Db, id: number, only?: number[]): Promise<Deletion> {
  const item = db.prepare("SELECT path, root FROM items WHERE id = ? AND kind = 'movie'").get(id) as
    | { path: string; root: string }
    | undefined;
  if (!item) throw new HttpError(404, 'That movie is no longer in the library.');
  if (!listLibraries(db).some((library) => library.path === item.root)) {
    throw new HttpError(404, 'That movie is no longer in the library.');
  }
  const versions = storedFiles(db, id);
  const chosen = only ? versions.filter((file) => only.includes(file.version)) : versions;
  if (!chosen.length) throw new HttpError(400, 'Choose what to delete.');
  for (const file of chosen) await checkInside(file.path, item.root);
  const videos = chosen.map((file) => file.path);
  const stays = versions.filter((file) => !chosen.includes(file)).map((file) => file.path);

  const folder = homeOf(item.path);
  const inside = join(folder, '/');
  const others = db
    .prepare(
      `SELECT COUNT(*) AS n FROM (
         SELECT id, path FROM items WHERE path IS NOT NULL UNION ALL SELECT item_id, path FROM versions
       ) WHERE id != ? AND substr(path, 1, length(?)) = ?`,
    )
    .get(id, inside, inside) as { n: number };
  const whole = !stays.length && folder !== item.root && others.n === 0 ? await ownFolder(folder, videos) : null;
  const paths = new Set(whole ?? []);
  for (const video of videos) {
    if (paths.has(video)) continue;
    // Subtitles and artwork stay while another file of the same name still needs them.
    const shared = stays.some((other) => stem(other) === stem(video));
    for (const path of shared ? [video] : await besideFiles(video)) if (!stays.includes(path)) paths.add(path);
  }
  const files = await Promise.all([...paths].map(async (path) => ({ path, bytes: await size(path) })));
  const folders = await Promise.all([...new Set(files.map((file) => dirname(file.path)))].map(writable));
  return {
    folder: whole ? folder : null,
    files,
    bytes: files.reduce((sum, file) => sum + file.bytes, 0),
    writable: folders.every(Boolean) && (!whole || (await writable(dirname(folder)))),
    versions,
  };
}

const stem = (path: string) => basename(path, extname(path));

export const READ_ONLY =
  'The server is not allowed to delete from this folder. Make the media folder writable for it first.';

/** Removes the files of a planned deletion. The video goes first: if that fails, nothing else is touched. */
export async function deleteFiles(plan: Deletion, video: string): Promise<void> {
  if (!plan.writable) throw new HttpError(403, READ_ONLY);
  try {
    await unlink(video);
    for (const file of plan.files) {
      if (file.path === video || (plan.folder && isInside(file.path, plan.folder))) continue;
      await rm(file.path, { force: true });
    }
    if (plan.folder) await rm(plan.folder, { recursive: true, force: true });
    else for (const file of plan.files) await removeEmptyKept(file.path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? '';
    if (['EROFS', 'EACCES', 'EPERM'].includes(code)) throw new HttpError(403, READ_ONLY);
    throw error;
  }
}

/** Whether anything in a folder is a video that belongs to the library (and not an extra). */
async function holdsVideo(folder: string): Promise<boolean> {
  for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
    if (entry.isDirectory()) {
      if (!isExtraFolder(entry.name) && (await holdsVideo(join(folder, entry.name)))) return true;
    } else if (VIDEO_EXTENSIONS.has(extname(entry.name).toLowerCase()) && !isExtraFile(basename(entry.name, extname(entry.name)))) {
      return true;
    }
  }
  return false;
}

export interface DeletedEpisodes {
  deleted: number;
  /** Each show that lost episodes, so that Sonarr can be told. */
  shows: {
    id: number; title: string; tmdbId: number | null; imdbId: string | null;
    /** The folder the show has in its library. */
    folder: string;
    /** Nothing of the show is left. */
    whole: boolean;
    episodes: { season: number; episode: number }[];
  }[];
}

/**
 * Deletes episodes from the disk and the library: each video with the files named after it, then any
 * folder (a season, the show) that has no video left. Nothing is touched unless every folder can be written to.
 */
export async function deleteEpisodes(db: Db, ids: number[]): Promise<DeletedEpisodes> {
  const roots = listLibraries(db).filter((l) => l.kind === 'shows').map((l) => l.path);
  const rows = ids
    .map((id) =>
      db.prepare("SELECT id, parent_id AS showId, season, episode, path, root FROM items WHERE id = ? AND kind = 'episode'").get(id) as
        | { id: number; showId: number; season: number | null; episode: number | null; path: string; root: string }
        | undefined,
    )
    .filter((row): row is NonNullable<typeof row> => Boolean(row) && roots.includes(row!.root));
  if (!rows.length) throw new HttpError(404, 'Those episodes are no longer in the library.');

  // An episode goes in every language it is here in.
  const videos = rows.flatMap((row) => storedFiles(db, row.id).map((file) => ({ path: file.path, root: row.root })));
  for (const { path, root } of videos) {
    await checkInside(path, root);
    if (!(await writable(dirname(path)))) throw new HttpError(403, READ_ONLY);
  }

  try {
    for (const { path } of videos) {
      const files = await besideFiles(path);
      await unlink(path);
      for (const file of files) if (file !== path) await rm(file, { force: true });
      await removeEmptyKept(path);
    }
    // Folders with no video left go, innermost first, up to the library folder.
    const folders = new Set<string>();
    for (const { path, root } of videos) {
      for (let dir = dirname(path); dir !== root && isInside(dir, root); dir = dirname(dir)) folders.add(dir);
    }
    for (const dir of [...folders].sort((a, b) => b.length - a.length)) {
      if (!(await stat(dir).catch(() => null))) continue;
      if (!(await holdsVideo(dir))) await rm(dir, { recursive: true, force: true });
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? '';
    if (['EROFS', 'EACCES', 'EPERM'].includes(code)) throw new HttpError(403, READ_ONLY);
    throw error;
  }

  const shows: DeletedEpisodes['shows'] = [];
  for (const showId of new Set(rows.map((r) => r.showId))) {
    const mine = rows.filter((r) => r.showId === showId);
    for (const row of mine) db.prepare('DELETE FROM items WHERE id = ?').run(row.id);
    const left = (db.prepare("SELECT COUNT(*) AS n FROM items WHERE parent_id = ? AND kind = 'episode'").get(showId) as { n: number }).n;
    const show = db.prepare('SELECT title, tmdb_id, imdb_id FROM items WHERE id = ?').get(showId) as
      | { title: string; tmdb_id: number | null; imdb_id: string | null }
      | undefined;
    if (!left) db.prepare('DELETE FROM items WHERE id = ?').run(showId);
    if (!show) continue;
    shows.push({
      id: showId, title: show.title, tmdbId: show.tmdb_id, imdbId: show.imdb_id,
      folder: relative(mine[0]!.root, mine[0]!.path).split(sep)[0]!,
      whole: left === 0,
      episodes: mine.map((r) => ({ season: r.season ?? 0, episode: r.episode ?? 0 })),
    });
  }
  return { deleted: rows.length, shows };
}
