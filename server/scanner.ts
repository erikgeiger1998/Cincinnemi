import type { Dirent } from 'node:fs';
import { mkdir, readdir, readFile, stat } from 'node:fs/promises';
import { basename, extname, join, relative, sep } from 'node:path';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { listLibraries } from './libraries.ts';
import { grabFrame, probe, type SubtitleTrack } from './media.ts';
import {
  cleanTitle, comparable, findImdbId, isExtraFile, isExtraFolder, parseEpisodeName, parseMovieName, parseSeasonFolder, parseShowName, VIDEO_EXTENSIONS,
} from './names.ts';
import { parseNfo, type Nfo } from './nfo.ts';
import { SUBTITLE_EXTENSIONS } from './subtitles.ts';
import { enrichFromTmdb } from './tmdb.ts';
import { foldVersions, forgetMissing, homeOf, isKept, KEPT } from './versions.ts';

export interface ScanStatus {
  running: boolean;
  processed: number;
  total: number;
  finishedAt: number | null;
  problems: string[];
}

/** Beside a film, a much smaller second video is an extra rather than another film. */
const EXTRA_SHARE = 0.05;
const EXTRA_BYTES = 250_000_000;

interface Folder {
  path: string;
  files: string[];
}

/** The rest a scan takes after each new file while someone is watching, to leave the disk to the player. */
const WATCHING_PAUSE_MS = 3_000;

/** Lists every folder below root. Symbolic links are ignored so a scan cannot leave the library. */
async function walk(root: string, problems: string[]): Promise<Folder[]> {
  const folders: Folder[] = [];
  const queue = [root];
  while (queue.length) {
    const path = queue.pop()!;
    let entries: Dirent[];
    try {
      entries = await readdir(path, { withFileTypes: true });
    } catch (error) {
      problems.push(`Cannot read ${path}: ${(error as Error).message}`);
      continue;
    }
    const files: string[] = [];
    for (const entry of entries) {
      // Versions in other languages wait in a hidden folder, out of the way of Radarr and Sonarr.
      if (entry.name.startsWith('.') && !(entry.name === KEPT && entry.isDirectory())) continue;
      if (entry.isDirectory() && !isExtraFolder(entry.name)) queue.push(join(path, entry.name));
      else if (entry.isFile()) files.push(entry.name);
    }
    folders.push({ path, files: files.sort() });
  }
  return folders;
}

const isVideo = (file: string) =>
  VIDEO_EXTENSIONS.has(extname(file).toLowerCase()) && !isExtraFile(basename(file, extname(file)));

/**
 * Removes small videos that sit next to a film under names that give nothing away.
 * Loose files in the library folder itself are left alone, as are small films of similar size.
 */
async function dropSmallExtras(root: string, folders: Folder[]): Promise<void> {
  for (const folder of folders) {
    const videos = folder.files.filter(isVideo);
    if (folder.path === root || videos.length < 2) continue;
    const sizes = await Promise.all(
      videos.map(async (file) => (await stat(join(folder.path, file)).catch(() => null))?.size ?? 0),
    );
    const largest = Math.max(...sizes);
    const extras = new Set(videos.filter((_, i) => sizes[i]! < largest * EXTRA_SHARE && sizes[i]! < EXTRA_BYTES));
    folder.files = folder.files.filter((file) => !extras.has(file));
  }
}

function findFile(folder: Folder | undefined, names: string[]): string | null {
  if (!folder) return null;
  const lower = new Map(folder.files.map((file) => [file.toLowerCase(), file]));
  for (const name of names) {
    for (const extension of ['.jpg', '.jpeg', '.png', '.webp']) {
      const found = lower.get(`${name}${extension}`.toLowerCase());
      if (found) return join(folder.path, found);
    }
  }
  return null;
}

async function readNfo(folder: Folder | undefined, names: string[]): Promise<Nfo> {
  for (const name of names) {
    const found = folder?.files.find((file) => file.toLowerCase() === `${name.toLowerCase()}.nfo`);
    if (!found) continue;
    try {
      const path = join(folder!.path, found);
      if ((await stat(path)).size < 1_000_000) return parseNfo(await readFile(path, 'utf8'));
    } catch {
      return {};
    }
  }
  return {};
}

const LANGUAGE = /^[a-z]{2,3}(?:-[a-z]{2})?$/i;

/** Records which details an .nfo file supplied. */
const suppliedBy = (nfo: Nfo) =>
  (['title', 'year', 'overview', 'genres', 'rating'] as const).filter((field) => nfo[field] !== undefined).join(',');

function externalSubtitles(folder: Folder, stem: string): SubtitleTrack[] {
  const tracks: SubtitleTrack[] = [];
  const videos = folder.files.filter(isVideo);
  for (const file of folder.files) {
    const extension = extname(file).toLowerCase();
    if (!SUBTITLE_EXTENSIONS.has(extension)) continue;
    const name = file.slice(0, -extension.length);
    const matches = name === stem || name.startsWith(`${stem}.`);
    // A lone film in its folder may have subtitles under any name.
    if (!matches && videos.length !== 1) continue;
    const suffix = (matches ? name.slice(stem.length) : name).split('.').filter(Boolean);
    const language = suffix.find((part) => LANGUAGE.test(part)) ?? null;
    tracks.push({ id: 0, language, label: suffix.join(' ') || 'Subtitles', file: join(folder.path, file) });
  }
  return tracks;
}

interface FileJob {
  folder: Folder;
  file: string;
  path: string;
}

export class Scanner {
  status: ScanStatus = { running: false, processed: 0, total: 0, finishedAt: null, problems: [] };
  #db: Db;
  #config: Config;
  #request: typeof fetch;
  #watching: () => boolean;
  /** Files read in full, which is what competes with a player for the disk. */
  #probed = 0;
  #current: Promise<void> | null = null;
  #pending = new Set<number | 'all'>();
  /** Files that were moved during a scan, which it may have looked for in their earlier place. */
  #moved = new Set<string>();

  constructor(db: Db, config: Config, request: typeof fetch = fetch, watching: () => boolean = () => false) {
    this.#db = db;
    this.#config = config;
    this.#request = request;
    this.#watching = watching;
  }

  /**
   * Scans one library, or all of them. A request made during a scan runs right after it.
   * Resolves when nothing is left to scan.
   */
  scan(libraryId?: number): Promise<void> {
    this.#pending.add(libraryId ?? 'all');
    this.#current ??= this.#drain();
    return this.#current;
  }

  /** Tells a scan that is running now that these files exist, although it did not come across them. */
  keep(paths: string[]): void {
    for (const path of paths) this.#moved.add(path);
  }

  /** Looks titles up again, keeping matches that an administrator chose. */
  refresh(libraryId?: number): Promise<void> {
    const only = libraryId === undefined ? '' : 'WHERE root = (SELECT path FROM libraries WHERE id = ?)';
    this.#db
      .prepare(
        `UPDATE items SET tmdb_checked = 0,
           tmdb_id = CASE WHEN manual_match THEN tmdb_id ELSE NULL END ${only}`,
      )
      .run(...(libraryId === undefined ? [] : [libraryId]));
    return this.scan(libraryId);
  }

  async #drain(): Promise<void> {
    this.status = { running: true, processed: 0, total: 0, finishedAt: null, problems: [] };
    try {
      await mkdir(join(this.#config.dataDir, 'images'), { recursive: true });
      while (this.#pending.size) {
        const wanted = new Set(this.#pending);
        this.#pending.clear();
        await this.#run(wanted);
      }
    } catch (error) {
      this.#pending.clear();
      this.status.problems.push((error as Error).message);
      console.error('Scan failed:', error);
    } finally {
      this.status.running = false;
      this.status.finishedAt = Date.now();
      this.#current = null;
    }
  }

  async #run(wanted: Set<number | 'all'>): Promise<void> {
    this.#forgetRemovedRoots();
    for (const library of listLibraries(this.#db)) {
      if (!wanted.has('all') && !wanted.has(library.id)) continue;
      await this.#scanRoot(library.path, library.kind === 'movies' ? 'movie' : 'episode');
    }
    // A library may have been removed while it was being scanned.
    this.#forgetRemovedRoots();
    this.#db.exec(
      `DELETE FROM items WHERE kind = 'show'
       AND id NOT IN (SELECT parent_id FROM items WHERE parent_id IS NOT NULL)`,
    );
    foldVersions(this.#db);
    if (this.#config.tmdbKey) {
      await enrichFromTmdb(this.#db, this.#config, this.status.problems, this.#request);
      // Now that titles are identified, files in different folders can be recognised as one film.
      foldVersions(this.#db);
    }
  }

  #forgetRemovedRoots(): void {
    this.#db.exec('DELETE FROM items WHERE root NOT IN (SELECT path FROM libraries)');
  }

  async #scanRoot(root: string, kind: 'movie' | 'episode'): Promise<void> {
    const problemsBefore = this.status.problems.length;
    this.#moved.clear();
    const folders = await walk(root, this.status.problems);
    const complete = this.status.problems.length === problemsBefore;
    if (kind === 'movie') await dropSmallExtras(root, folders);
    const byPath = new Map(folders.map((folder) => [folder.path, folder]));
    const jobs: FileJob[] = folders.flatMap((folder) =>
      folder.files.filter(isVideo).map((file) => {
        const path = join(folder.path, file);
        if (!isKept(path)) return { folder, file, path };
        // A version that was set aside is described by the folder it came from.
        const home = homeOf(path);
        const beside = (byPath.get(home)?.files ?? []).filter((name) => !isVideo(name));
        return { folder: { path: home, files: [...beside, file] }, file, path };
      }),
    );

    // An empty or unreadable root usually means a missing mount. Keep what we know.
    if (!jobs.length) {
      this.status.problems.push(`No videos found in ${root}; existing entries were kept.`);
      return;
    }
    this.status.total += jobs.length;

    const seen = new Set<string>();
    let next = 0;
    const worker = async (number: number) => {
      while (next < jobs.length) {
        // While someone watches, one file is read at a time.
        if (number > 0 && this.#watching()) return;
        const probed = this.#probed;
        const job = jobs[next++]!;
        seen.add(job.path);
        try {
          if (kind === 'movie') await this.#addMovie(root, job);
          else await this.#addEpisode(root, job, byPath);
        } catch (error) {
          this.status.problems.push(`${job.path}: ${(error as Error).message.split('\n')[0]}`);
        }
        this.status.processed++;
        if (this.#probed > probed && this.#watching()) await new Promise((done) => setTimeout(done, WATCHING_PAUSE_MS));
      }
    };
    await Promise.all(Array.from({ length: 3 }, (_, number) => worker(number)));

    if (!complete) return;
    forgetMissing(this.#db, root, (path) => seen.has(path) || this.#moved.has(path));
  }

  async #addMovie(root: string, job: FileJob): Promise<void> {
    const stem = basename(job.file, extname(job.file));
    const alone = job.folder.files.filter(isVideo).length === 1 && job.folder.path !== root;
    const fromFile = parseMovieName(stem);
    const fromFolder = alone ? parseMovieName(basename(job.folder.path)) : null;
    const name = fromFolder?.year ? fromFolder : fromFile;
    const nfo = await readNfo(job.folder, alone ? [stem, 'movie'] : [stem]);
    const poster = findFile(job.folder, [`${stem}-poster`, ...(alone ? ['poster', 'folder', 'cover'] : [stem])]);
    const backdrop = findFile(job.folder, [
      `${stem}-fanart`,
      `${stem}-backdrop`,
      ...(alone ? ['fanart', 'backdrop'] : []),
    ]);
    await this.#save(job, {
      kind: 'movie',
      root,
      parentId: null,
      season: null,
      episode: null,
      title: name.title,
      year: name.year,
      imdbId: nfo.imdbId ?? findImdbId(`${basename(job.folder.path)} ${stem}`),
      nfo,
      poster,
      backdrop,
    });
  }

  async #addEpisode(root: string, job: FileJob, folders: Map<string, Folder>): Promise<void> {
    const stem = basename(job.file, extname(job.file));
    const parts = relative(root, job.folder.path).split(sep).filter(Boolean);
    const parsed = parseEpisodeName(stem, parts.length > 1 ? parts.at(-1) : undefined);
    if (!parsed) throw new Error('No season and episode number in the name (expected e.g. S01E02).');

    // The show is the first folder below the library; loose files name it themselves.
    // Only "Season 1" and the like; a show may well be called "24".
    const plainSeason =
      parts[0] &&
      /^(?:specials|(?:season|series|sezon(?:ul)?|s|[ée]vad)[\s._-]*\d{1,2}|\d{1,2}[\s._-]*[ée]vad)$/i.test(parts[0]);
    const showFolderName = parts[0] && !plainSeason ? parts[0] : null;
    const looseName = cleanTitle(stem.split(/s\d{1,2}[\s._-]*e\d|\d{1,2}x\d{2}|\d{1,2}[\s._-]*[ée]vad/i)[0] ?? '');
    const name = parseShowName(showFolderName ?? (looseName || 'Unknown show'));
    const showPath = showFolderName ? join(root, showFolderName) : null;
    const showFolder = showPath ? folders.get(showPath) : undefined;
    // Folders for different seasons of one show share a name, and so one entry.
    const key = `show:${root}:${comparable(name.title)}:${name.year ?? ''}`;
    // An entry made by an earlier version moves to the new key.
    const earlierKey = `show:${showPath ?? `${root}:${name.title.toLowerCase()}`}`;
    this.#db.prepare('UPDATE OR IGNORE items SET key = ? WHERE key = ?').run(key, earlierKey);
    const nfo = await readNfo(showFolder, ['tvshow']);

    const imdbId = nfo.imdbId ?? findImdbId(showFolderName ?? '');
    this.#db
      .prepare(
        `INSERT INTO items (kind, key, root, title, year, overview, genres, rating, poster, backdrop,
           imdb_id, nfo_fields, added_at)
         VALUES ('show', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(key) DO NOTHING`,
      )
      .run(
        key,
        root,
        nfo.title ?? name.title,
        nfo.year ?? name.year,
        nfo.overview ?? null,
        nfo.genres ? JSON.stringify(nfo.genres) : null,
        nfo.rating ?? null,
        findFile(showFolder, ['poster', 'folder', 'cover']),
        findFile(showFolder, ['fanart', 'backdrop']),
        imdbId,
        suppliedBy(nfo),
        Date.now(),
      );
    this.#applyLocal(key, nfo, name, imdbId, findFile(showFolder, ['poster', 'folder', 'cover']),
      findFile(showFolder, ['fanart', 'backdrop']));
    const show = this.#db.prepare('SELECT id FROM items WHERE key = ?').get(key) as { id: number };
    this.#mergeShow(earlierKey, show.id);

    const episodeNfo = await readNfo(job.folder, [stem]);
    const still = findFile(job.folder, [`${stem}-thumb`, stem]);
    await this.#save(job, {
      kind: 'episode',
      root,
      parentId: show.id,
      season: parsed.season,
      episode: parsed.episode,
      title: parsed.title ?? `Episode ${parsed.episode}`,
      year: null,
      imdbId: null,
      nfo: episodeNfo,
      poster: null,
      backdrop: still,
    });
    // A new episode brings its show back to "recently added".
    this.#db
      .prepare(
        `UPDATE items SET added_at = (SELECT MAX(added_at) FROM items WHERE parent_id = ?) WHERE id = ?`,
      )
      .run(show.id, show.id);
  }

  /** Keeps list and rating marks when several earlier entries turn out to be one show. */
  #mergeShow(earlierKey: string, showId: number): void {
    const earlier = this.#db.prepare('SELECT id FROM items WHERE key = ? AND id != ?').get(earlierKey, showId) as
      | { id: number }
      | undefined;
    if (!earlier) return;
    this.#db
      .prepare(
        `INSERT OR IGNORE INTO my_list (user_id, item_id, added_at)
         SELECT user_id, ?, added_at FROM my_list WHERE item_id = ?`,
      )
      .run(showId, earlier.id);
    this.#db
      .prepare(
        `INSERT OR IGNORE INTO reactions (user_id, item_id, value)
         SELECT user_id, ?, value FROM reactions WHERE item_id = ?`,
      )
      .run(showId, earlier.id);
  }

  /**
   * Applies what the media folder says about a known title. Details from TMDB stay unless
   * an .nfo file provides them, and nothing overrides a match chosen by hand.
   */
  #applyLocal(
    key: string,
    nfo: Nfo,
    name: { title: string; year: number | null },
    imdbId: string | null,
    poster: string | null,
    backdrop: string | null,
  ): void {
    this.#db
      .prepare(
        `UPDATE items SET
           title = COALESCE(:title, CASE WHEN tmdb_id IS NULL THEN :fileTitle ELSE title END),
           year = COALESCE(:year, CASE WHEN tmdb_id IS NULL THEN :fileYear ELSE year END),
           overview = COALESCE(:overview, overview), genres = COALESCE(:genres, genres), rating = COALESCE(:rating, rating),
           poster = COALESCE(:poster, poster), backdrop = COALESCE(:backdrop, backdrop),
           -- A newly supplied ID, or a better reading of the name, means looking it up again.
           tmdb_checked = CASE
             WHEN :imdbId IS NOT NULL AND :imdbId IS NOT imdb_id THEN 0
             WHEN tmdb_id IS NULL AND :title IS NULL AND lower(title) IS NOT lower(:fileTitle) THEN 0
             ELSE tmdb_checked END,
           tmdb_id = CASE WHEN :imdbId IS NOT NULL AND :imdbId IS NOT imdb_id THEN NULL ELSE tmdb_id END,
           imdb_id = COALESCE(:imdbId, imdb_id), nfo_fields = :supplied
         WHERE key = :key AND manual_match = 0`,
      )
      .run({
        title: nfo.title ?? null, fileTitle: name.title, year: nfo.year ?? null, fileYear: name.year,
        overview: nfo.overview ?? null, genres: nfo.genres ? JSON.stringify(nfo.genres) : null,
        rating: nfo.rating ?? null, poster, backdrop, imdbId, supplied: suppliedBy(nfo), key,
      });
  }

  /** Brings a file up to date that is a version of an item. False when it is not one. */
  async #saveVersion(job: FileJob, signature: string, beside: SubtitleTrack[]): Promise<boolean> {
    const version = this.#db.prepare('SELECT id, signature, subtitles FROM versions WHERE path = ?').get(job.path) as
      | { id: number; signature: string | null; subtitles: string | null }
      | undefined;
    if (!version) return false;
    const number = (tracks: SubtitleTrack[]) => JSON.stringify(tracks.map((track, id) => ({ ...track, id })));
    if (version.signature === signature) {
      const embedded = (JSON.parse(version.subtitles ?? '[]') as SubtitleTrack[]).filter((t) => t.stream !== undefined);
      this.#db.prepare('UPDATE versions SET subtitles = ? WHERE id = ?').run(number([...beside, ...embedded]), version.id);
      return true;
    }
    this.#probed++;
    const media = await probe(this.#config.ffprobe, job.path);
    this.#db
      .prepare(
        `UPDATE versions SET duration = ?, container = ?, video_codec = ?, pixel_format = ?, width = ?, height = ?,
           audio = ?, subtitles = ?, signature = ?, chapters = ?, hdr = ? WHERE id = ?`,
      )
      .run(
        media.duration, media.container, media.videoCodec, media.pixelFormat, media.width, media.height,
        JSON.stringify(media.audio), number([...beside, ...media.subtitles]), signature,
        JSON.stringify(media.markers), media.hdr ? 1 : 0, version.id,
      );
    return true;
  }

  async #save(
    job: FileJob,
    item: {
      kind: 'movie' | 'episode';
      root: string;
      parentId: number | null;
      season: number | null;
      episode: number | null;
      title: string;
      year: number | null;
      imdbId: string | null;
      nfo: Nfo;
      poster: string | null;
      backdrop: string | null;
    },
  ): Promise<void> {
    const info = await stat(job.path);
    const key = `file:${job.path}`;
    const signature = `${info.size}:${Math.round(info.mtimeMs)}`;
    const subtitles = externalSubtitles(job.folder, basename(job.file, extname(job.file)));
    if (await this.#saveVersion(job, signature, subtitles)) return;
    const existing = this.#db
      .prepare('SELECT id, signature, subtitles, backdrop FROM items WHERE key = ?')
      .get(key) as { id: number; signature: string; subtitles: string; backdrop: string | null } | undefined;

    if (existing?.signature === signature) {
      const embedded = (JSON.parse(existing.subtitles) as SubtitleTrack[]).filter((t) => t.stream !== undefined);
      const tracks = [...subtitles, ...embedded].map((track, id) => ({ ...track, id }));
      this.#db
        .prepare('UPDATE items SET subtitles = ?, parent_id = ?, season = ?, episode = ? WHERE id = ?')
        .run(JSON.stringify(tracks), item.parentId, item.season, item.episode, existing.id);
      this.#applyLocal(key, item.nfo, item, item.imdbId, item.poster, item.backdrop);
      return;
    }

    this.#probed++;
    const media = await probe(this.#config.ffprobe, job.path);
    const tracks = [...subtitles, ...media.subtitles].map((track, id) => ({ ...track, id }));
    // Files added in the past sort by their own date, so a first scan stays meaningful.
    const addedAt = Math.min(Math.round(info.mtimeMs), Date.now());

    this.#db
      .prepare(
        `INSERT INTO items (kind, key, root, path, parent_id, season, episode, title, year, overview,
           genres, rating, poster, backdrop, duration, container, video_codec, pixel_format, width,
           height, audio, subtitles, signature, added_at, imdb_id, nfo_fields, chapters, hdr)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           duration = excluded.duration, container = excluded.container,
           video_codec = excluded.video_codec, pixel_format = excluded.pixel_format,
           width = excluded.width, height = excluded.height, audio = excluded.audio,
           subtitles = excluded.subtitles, signature = excluded.signature, chapters = excluded.chapters, hdr = excluded.hdr, parent_id = excluded.parent_id,
           season = excluded.season, episode = excluded.episode`,
      )
      .run(
        item.kind, key, item.root, job.path, item.parentId, item.season, item.episode,
        item.nfo.title ?? item.title, item.nfo.year ?? item.year, item.nfo.overview ?? null,
        item.nfo.genres ? JSON.stringify(item.nfo.genres) : null, item.nfo.rating ?? null,
        item.poster, item.backdrop, media.duration, media.container, media.videoCodec,
        media.pixelFormat, media.width, media.height, JSON.stringify(media.audio),
        JSON.stringify(tracks), signature, addedAt, item.imdbId, suppliedBy(item.nfo), JSON.stringify(media.markers),
        media.hdr ? 1 : 0,
      );
    if (existing) this.#applyLocal(key, item.nfo, item, item.imdbId, item.poster, item.backdrop);

    if (!item.backdrop && !existing?.backdrop) {
      const { id } = this.#db.prepare('SELECT id FROM items WHERE key = ?').get(key) as { id: number };
      const output = join(this.#config.dataDir, 'images', `frame-${id}.jpg`);
      try {
        await grabFrame(this.#config.ffmpeg, job.path, media.duration * 0.2, output);
        await stat(output);
        this.#db.prepare('UPDATE items SET backdrop = ? WHERE id = ?').run(output, id);
        if (item.parentId) {
          this.#db
            .prepare('UPDATE items SET backdrop = ? WHERE id = ? AND backdrop IS NULL')
            .run(output, item.parentId);
        }
      } catch {
        // Artwork is optional; the interface draws a title card instead.
      }
    }
  }
}
