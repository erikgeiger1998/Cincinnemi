import { mkdir, rename, rmdir, stat } from 'node:fs/promises';
import { basename, dirname, extname, join, relative } from 'node:path';
import type { Db } from './db.ts';
import { HttpError } from './http.ts';
import { languageKey } from './languages.ts';
import { audioTracks, type ItemRow } from './library.ts';
import type { AudioTrack } from './media.ts';
import { comparable, parseEpisodeName, parseMovieName } from './names.ts';

/**
 * One title can have several files, each in another language. The first is the item itself, and the
 * others are its versions. A file that Radarr or Sonarr would replace is set aside in this folder,
 * beside where it was: both programs leave folders that begin with a dot alone.
 */
export const KEPT = '.languages';

/** The folder a video belongs to: for one that was set aside, the folder it came from. */
export function homeOf(path: string): string {
  const folder = dirname(path);
  return basename(dirname(folder)) === KEPT ? dirname(dirname(folder)) : folder;
}

export const isKept = (path: string) => homeOf(path) !== dirname(path);

export type ItemFile = ItemRow & { path: string; version: number };

interface VersionRow {
  id: number;
  item_id: number;
  path: string;
  duration: number | null;
  video_codec: string | null;
  pixel_format: string | null;
  width: number | null;
  height: number | null;
  audio: string | null;
  subtitles: string | null;
  signature: string | null;
  chapters: string | null;
  hdr: number;
}

/** What describes a file, in both the items and the versions table. */
const COLUMNS =
  'path, duration, container, video_codec, pixel_format, width, height, audio, subtitles, signature, chapters, hdr';

/** Subtitles of a version are numbered apart from those of the item, so one number says which file it is in. */
const TRACK_BASE = 1_000_000_000;
const TRACKS = 1000;
export const versionOfTrack = (track: number) => (track >= TRACK_BASE ? Math.floor((track - TRACK_BASE) / TRACKS) : 0);

/** Every file of a title, the item's own first. */
export function filesOf(db: Db, item: ItemRow & { path: string }): ItemFile[] {
  const rows = db.prepare('SELECT * FROM versions WHERE item_id = ? ORDER BY id').all(item.id) as unknown as VersionRow[];
  return [
    { ...item, version: 0 },
    ...rows.map(({ id, item_id: _, ...file }) => ({
      ...item, ...file, version: id,
      subtitles: JSON.stringify(
        (JSON.parse(file.subtitles ?? '[]') as { id: number }[]).map((t) => ({ ...t, id: TRACK_BASE + id * TRACKS + t.id })),
      ),
    })),
  ];
}

export interface Sound {
  file: ItemFile;
  track: AudioTrack;
}

/** The audio tracks of all files of a title in one list. A player's choice is a position in this list. */
export const soundsOf = (files: ItemFile[]): Sound[] =>
  files.flatMap((file) => audioTracks(file).map((track) => ({ file, track })));

const languagesIn = (audio: string | null) =>
  new Set(
    (JSON.parse(audio ?? '[]') as AudioTrack[]).map((t) => languageKey(t.language)).filter((code) => code && code !== 'und'),
  );

/** The languages spoken in any file of an item. */
export function spokenIn(db: Db, itemId: number): Set<string> {
  const rows = db
    .prepare('SELECT audio FROM items WHERE id = ? UNION ALL SELECT audio FROM versions WHERE item_id = ?')
    .all(itemId, itemId) as { audio: string | null }[];
  return new Set(rows.flatMap((row) => [...languagesIn(row.audio)]));
}

export const pathsOf = (db: Db, itemId: number): string[] =>
  (
    db
      .prepare('SELECT path FROM items WHERE id = ? AND path IS NOT NULL UNION ALL SELECT path FROM versions WHERE item_id = ?')
      .all(itemId, itemId) as { path: string }[]
  ).map((row) => row.path);

// ---- Recognising versions ----

interface Candidate {
  id: number;
  kind: string;
  root: string;
  path: string;
  parent_id: number | null;
  season: number | null;
  episode: number | null;
  tmdb_id: number | null;
  duration: number | null;
  audio: string | null;
}

/** Cuts and television speed change the length a little; a different film differs by more. */
const similarLength = (a: number | null, b: number | null) =>
  !a || !b || Math.abs(a - b) <= Math.max(a, b) * 0.1;

/**
 * Turns items that are the same title in another language into versions of one item: a file beside one
 * that was set aside, or two files of one title that do not speak the same languages. Two copies in
 * the same language, such as a film in two parts, stay as they are.
 */
export function foldVersions(db: Db): void {
  const rows = db
    .prepare(
      `SELECT id, kind, root, path, parent_id, season, episode, tmdb_id, duration, audio
       FROM items WHERE path IS NOT NULL ORDER BY id`,
    )
    .all() as unknown as Candidate[];
  const plain = new Map<string, number>();
  for (const row of rows) if (!isKept(row.path)) plain.set(homeOf(row.path), (plain.get(homeOf(row.path)) ?? 0) + 1);

  const groups = new Map<string, Candidate[]>();
  const group = (key: string, row: Candidate) => groups.set(key, [...(groups.get(key) ?? []), row]);
  for (const row of rows) {
    const stem = basename(row.path, extname(row.path));
    const home = homeOf(row.path);
    if (row.kind === 'episode') {
      group(`episode ${row.parent_id} ${row.season} ${row.episode}`, row);
      continue;
    }
    const name = parseMovieName(stem);
    // A film alone in its folder is known by the folder, whatever the new file is called.
    if (home !== row.root && (plain.get(home) ?? 0) <= 1) group(`folder ${home}`, row);
    else group(`name ${home} ${comparable(name.title)} ${name.year}`, row);
    if (row.tmdb_id && !parseEpisodeName(stem)) group(`tmdb ${row.root} ${row.tmdb_id}`, row);
  }

  const gone = new Set<number>();
  for (const [key, all] of groups) {
    const [first, ...others] = all.filter((row) => !gone.has(row.id));
    if (!first) continue;
    const spoken = new Set([...spokenIn(db, first.id)]);
    const paths = pathsOf(db, first.id);
    for (const other of others) {
      const own = languagesIn(other.audio);
      const setAside =
        !key.startsWith('tmdb') &&
        paths.some((p) => homeOf(p) === homeOf(other.path) && (isKept(p) || isKept(other.path)));
      const adds = spoken.size > 0 && [...own].some((code) => !spoken.has(code));
      if (!setAside && !(adds && similarLength(first.duration, other.duration))) continue;
      merge(db, first.id, other.id);
      gone.add(other.id);
      paths.push(other.path);
      for (const code of own) spoken.add(code);
    }
  }
}

/** Makes one item a version of another, keeping what people did with it. */
function merge(db: Db, into: number, from: number): void {
  db.exec('BEGIN');
  try {
    db.prepare(`INSERT INTO versions (item_id, ${COLUMNS}) SELECT ?, ${COLUMNS} FROM items WHERE id = ?`).run(into, from);
    db.prepare('UPDATE versions SET item_id = ? WHERE item_id = ?').run(into, from);
    for (const table of ['progress', 'my_list', 'reactions', 'downloaded_subtitles']) {
      db.prepare(`UPDATE OR IGNORE ${table} SET item_id = ? WHERE item_id = ?`).run(into, from);
    }
    db.prepare('DELETE FROM items WHERE id = ?').run(from);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/** Forgets files that are gone. An item whose own file is gone lives on with another of its versions. */
export function forgetMissing(db: Db, root: string, exists: (path: string) => boolean): void {
  const versions = db
    .prepare('SELECT versions.id, versions.path FROM versions JOIN items ON items.id = item_id WHERE items.root = ?')
    .all(root) as { id: number; path: string }[];
  for (const row of versions) if (!exists(row.path)) db.prepare('DELETE FROM versions WHERE id = ?').run(row.id);

  const items = db.prepare('SELECT id, path FROM items WHERE root = ? AND path IS NOT NULL').all(root) as {
    id: number; path: string;
  }[];
  for (const item of items) {
    if (exists(item.path)) continue;
    const next = db.prepare('SELECT id, path FROM versions WHERE item_id = ? ORDER BY id LIMIT 1').get(item.id) as
      | { id: number; path: string }
      | undefined;
    if (!next) {
      db.prepare('DELETE FROM items WHERE id = ?').run(item.id);
      continue;
    }
    db.prepare(
      `UPDATE items SET key = ?, (${COLUMNS}) = (SELECT ${COLUMNS} FROM versions WHERE id = ?) WHERE id = ?`,
    ).run(`file:${next.path}`, next.id, item.id);
    db.prepare('DELETE FROM versions WHERE id = ?').run(next.id);
  }
}

// ---- Describing files, for the administrator's Storage page ----

export interface StoredFile {
  /** 0 for the item's own file. */
  version: number;
  path: string;
  bytes: number;
  languages: string[];
  /** The hidden folder it waits in, as a path below the library, when it was set aside. */
  hidden: string | null;
}

export function storedFiles(db: Db, itemId: number): StoredFile[] {
  const rows = db
    .prepare(
      `SELECT 0 AS version, path, root, audio, CAST(signature AS INTEGER) AS bytes FROM items WHERE id = ? AND path IS NOT NULL
       UNION ALL SELECT versions.id, versions.path, root, versions.audio, CAST(versions.signature AS INTEGER)
       FROM versions JOIN items ON items.id = item_id WHERE item_id = ? ORDER BY version`,
    )
    .all(itemId, itemId) as { version: number; path: string; root: string; audio: string | null; bytes: number | null }[];
  return rows.map(({ version, path, root, audio, bytes }) => ({
    version, path, bytes: bytes ?? 0, languages: [...languagesIn(audio)],
    hidden: isKept(path) ? relative(root, dirname(path)) : null,
  }));
}

/** Forgets one file of an item. The item lives on with the others, or goes with its last one. */
export function forgetFile(db: Db, itemId: number, path: string): void {
  const item = db.prepare('SELECT root FROM items WHERE id = ?').get(itemId) as { root: string } | undefined;
  if (item) forgetMissing(db, item.root, (other) => other !== path);
}

// ---- Setting files aside ----

export interface Moved {
  from: string;
  to: string;
}

const NOT_WRITABLE =
  'The server may not move files in the media folder, so the version you have cannot be kept. Make the media folder writable for it first.';

async function move(db: Db, from: string, to: string): Promise<void> {
  if (await stat(to).catch(() => null)) throw new HttpError(409, 'A file with that name is already there, so nothing was changed.');
  try {
    await mkdir(dirname(to), { recursive: true });
    await rename(from, to);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? '';
    if (['EROFS', 'EACCES', 'EPERM'].includes(code)) throw new HttpError(403, NOT_WRITABLE);
    if (code === 'EBUSY') throw new HttpError(409, 'The file is in use. Try again when nobody is watching it.');
    throw error;
  }
  // The item stays the same, with everyone's progress.
  db.prepare('UPDATE items SET path = ?, key = ? WHERE path = ?').run(to, `file:${to}`, from);
  db.prepare('UPDATE versions SET path = ? WHERE path = ?').run(to, from);
}

/** Moves a file out of the way of Radarr or Sonarr, on the same disk. Nothing is copied or deleted. */
export async function setAside(db: Db, path: string): Promise<Moved> {
  const row = db
    .prepare('SELECT audio FROM items WHERE path = ? UNION ALL SELECT audio FROM versions WHERE path = ?')
    .get(path, path) as { audio: string | null } | undefined;
  const code = [...languagesIn(row?.audio ?? null)][0] ?? 'other';
  const to = join(dirname(path), KEPT, /^[a-z]{2,3}$/.test(code) ? code : 'other', basename(path));
  await move(db, path, to);
  return { from: path, to };
}

/** Returns a file to where it was, unless something else has taken its place. */
export async function putBack(db: Db, { from, to }: Moved): Promise<boolean> {
  if (!(await stat(to).catch(() => null)) || (await stat(from).catch(() => null))) return false;
  await move(db, to, from);
  await removeEmptyKept(to);
  return true;
}

/** Removes the folders of a file that was set aside, once they are empty. */
export async function removeEmptyKept(path: string): Promise<void> {
  if (!isKept(path)) return;
  for (const folder of [dirname(path), dirname(dirname(path))]) await rmdir(folder).catch(() => {});
}
