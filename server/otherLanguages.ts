import { relative, sep } from 'node:path';
import type { Db } from './db.ts';
import type { Discover } from './discover.ts';
import { HttpError } from './http.ts';
import { languageKey } from './languages.ts';
import type { ItemRow } from './library.ts';
import type { AudioTrack } from './media.ts';
import type { Radarr } from './radarr.ts';
import { bestByLanguage, chooseForSeason, type Release, type SeasonChoice } from './releases.ts';
import type { Scanner } from './scanner.ts';
import type { Sonarr } from './sonarr.ts';
import type { User } from './users.ts';
import { pathsOf, putBack, setAside, spokenIn, type Moved } from './versions.ts';

/** A language that can be downloaded for a movie or a season. */
export interface Offer {
  language: string;
  quality: string | null;
  bytes: number;
  /** For a season: how many of the episodes that lack the language this brings. */
  episodes: number | null;
  of: number | null;
}

export interface LanguageProgress {
  id: number;
  language: string;
  state: 'waiting' | 'downloading' | 'importing' | 'downloaded' | 'problem' | 'stopped' | 'unknown' | 'mislabelled';
  percent: number | null;
  message: string | null;
  canCancel: boolean;
}

interface Request {
  id: number;
  item_id: number;
  season: number | null;
  language: string;
  user_id: number | null;
  requested_at: number;
  done_at: number | null;
  wanted: string;
  moved: string;
}

interface Wanted {
  id: number;
  episode: number | null;
  /** The files it had when the language was asked for. A further one is the new download. */
  had: string[];
}

interface Search {
  at: number;
  movie: Map<string, Release>;
  season: Map<string, SeasonChoice>;
}

type Queued = {
  size?: number; sizeleft?: number; errorMessage?: string; trackedDownloadStatus?: string; trackedDownloadState?: string;
  statusMessages?: { messages?: string[] }[];
};

/** Radarr and Sonarr forget a search after half an hour. */
const SEARCH_KEEPS_MS = 25 * 60_000;
/** A download takes a moment to appear in their queue. */
const SETTLING_MS = 3 * 60_000;
const SCAN_AGAIN_MS = 5 * 60_000;
const TELL_FOR_MS = 7 * 86_400_000;

/** The end of a path, as Radarr or Sonarr may see the disk under another name than this server does. */
const tail = (path: string) => path.split(/[\\/]/).filter(Boolean).slice(-2).join('/').toLowerCase();

export interface Services {
  radarr: Radarr | null;
  sonarr: Sonarr | null;
}

/** Finds, downloads and follows further languages for titles that are already in the library. */
export class OtherLanguages {
  #db: Db;
  #scanner: Scanner;
  #discover: Discover;
  #services: () => Services;
  #folders: () => { movies: string[]; shows: string[] };
  #searches = new Map<string, Search>();
  /** Titles whose files are being moved right now. */
  #busy = new Set<number>();
  #scannedAt = new Map<number, number>();

  constructor(
    db: Db, scanner: Scanner, discover: Discover, services: () => Services,
    folders: () => { movies: string[]; shows: string[] },
  ) {
    this.#db = db;
    this.#scanner = scanner;
    this.#discover = discover;
    this.#services = services;
    this.#folders = folders;
  }

  available(item: ItemRow): boolean {
    const { radarr, sonarr } = this.#services();
    return item.kind === 'movie' ? Boolean(radarr) : item.kind === 'show' ? Boolean(sonarr) : false;
  }

  /** Files of this title are being moved, or a download for it is on its way. */
  busy(itemId: number): boolean {
    return (
      this.#busy.has(itemId) ||
      Boolean(this.#db.prepare('SELECT 1 FROM language_requests WHERE item_id = ? AND done_at IS NULL').get(itemId))
    );
  }

  #radarr(): Radarr {
    const { radarr } = this.#services();
    if (!radarr) throw new HttpError(400, 'Radarr is not set up. Ask an administrator.');
    return radarr;
  }

  #sonarr(): Sonarr {
    const { sonarr } = this.#services();
    if (!sonarr) throw new HttpError(400, 'Sonarr is not set up. Ask an administrator.');
    return sonarr;
  }

  #episodes(showId: number, season: number): { id: number; episode: number; path: string; root: string }[] {
    return this.#db
      .prepare(
        `SELECT id, episode, path, root FROM items WHERE parent_id = ? AND season = ? AND kind = 'episode'
         AND path IS NOT NULL ORDER BY episode`,
      )
      .all(showId, season) as { id: number; episode: number; path: string; root: string }[];
  }

  /** The languages the library has. For a season, with the number of episodes that have each. */
  spoken(item: ItemRow, season: number | null): { language: string; episodes: number | null }[] {
    if (item.kind !== 'show') return [...spokenIn(this.#db, item.id)].map((language) => ({ language, episodes: null }));
    const counts = new Map<string, number>();
    for (const { id } of this.#episodes(item.id, season ?? 1)) {
      for (const code of spokenIn(this.#db, id)) counts.set(code, (counts.get(code) ?? 0) + 1);
    }
    return [...counts].map(([language, episodes]) => ({ language, episodes }));
  }

  // ---- Looking ----

  #seriesOf(item: ItemRow) {
    const any = this.#db.prepare('SELECT path, root FROM items WHERE parent_id = ? AND path IS NOT NULL LIMIT 1').get(item.id) as
      | { path: string; root: string }
      | undefined;
    const folder = any ? relative(any.root, any.path).split(sep)[0]! : '';
    return { tmdbId: item.tmdb_id, imdbId: item.imdb_id, folder };
  }

  async #sonarrId(item: ItemRow, add: boolean, language?: string): Promise<number> {
    const sonarr = this.#sonarr();
    const known = await sonarr.idOf(this.#seriesOf(item));
    if (known !== null) return known;
    if (!add || !item.tmdb_id) throw new HttpError(409, 'Sonarr does not know this series. Add it there first.');
    return sonarr.addQuietly(await this.#discover.tvdbId(item.tmdb_id), language, this.#folders());
  }

  /** Asks the indexers which languages this title can be downloaded in. */
  async check(item: ItemRow, season: number | null): Promise<Offer[]> {
    const search: Search = { at: Date.now(), movie: new Map(), season: new Map() };
    let offers: Offer[];
    if (item.kind === 'movie') {
      if (!item.tmdb_id) throw new HttpError(400, 'This movie has not been identified yet. Add its IMDb ID first.');
      const radarr = this.#radarr();
      const have = spokenIn(this.#db, item.id);
      search.movie = bestByLanguage(await radarr.releases(await radarr.ensure(item.tmdb_id)));
      for (const code of have) search.movie.delete(code);
      offers = [...search.movie].map(([language, release]) => ({
        language, quality: release.quality?.quality?.name ?? null, bytes: release.size ?? 0, episodes: null, of: null,
      }));
    } else {
      if (season === null) throw new HttpError(400, 'Choose a season.');
      const episodes = this.#episodes(item.id, season);
      const spoken = new Map(episodes.map((e) => [e.episode, spokenIn(this.#db, e.id)]));
      const lacking = (language: string) => [...spoken].filter(([, has]) => !has.has(language)).map(([episode]) => episode);
      const id = await this.#sonarrId(item, true);
      search.season = chooseForSeason(await this.#sonarr().releases(id, season), season, lacking);
      offers = [...search.season].map(([language, choice]) => ({
        language,
        quality: choice.releases[0]!.release.quality?.quality?.name ?? null,
        bytes: choice.releases.reduce((sum, r) => sum + (r.release.size ?? 0), 0),
        episodes: choice.episodes.length,
        of: lacking(language).length,
      }));
    }
    for (const [key, old] of this.#searches) if (Date.now() - old.at > SEARCH_KEEPS_MS) this.#searches.delete(key);
    this.#searches.set(`${item.id}:${season}`, search);
    return offers;
  }

  // ---- Downloading ----

  /** Downloads a language that the last check found, next to the files the library has. */
  async download(user: User, item: ItemRow, season: number | null, language: string): Promise<void> {
    const search = this.#searches.get(`${item.id}:${season}`);
    if (!search || Date.now() - search.at > SEARCH_KEEPS_MS) {
      throw new HttpError(409, 'Check the languages again first. What was found is no longer up to date.');
    }
    // Two downloads for one title at once would replace each other in Radarr or Sonarr.
    if (this.#busy.has(item.id) || this.#pending(item.id, season).length) {
      throw new HttpError(409, 'Another language is being downloaded for this title. Wait for it, or cancel it first.');
    }
    this.#busy.add(item.id);
    try {
      const { wanted, moved } =
        item.kind === 'movie'
          ? await this.#downloadMovie(item, search.movie.get(language))
          : await this.#downloadSeason(item, season!, search.season.get(language));
      this.#db
        .prepare(
          `INSERT INTO language_requests (item_id, season, language, user_id, requested_at, wanted, moved)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(item.id, season, language, user.id, Date.now(), JSON.stringify(wanted), JSON.stringify(moved));
    } finally {
      this.#busy.delete(item.id);
    }
  }

  async #setAside(path: string, moved: Moved[]): Promise<void> {
    const one = await setAside(this.#db, path);
    moved.push(one);
    this.#scanner.keep([one.to]);
  }

  async #putBack(moved: Moved[]): Promise<void> {
    for (const one of moved) {
      if (await putBack(this.#db, one)) this.#scanner.keep([one.from]);
    }
  }

  #wanted(items: { id: number; episode: number | null }[]): Wanted[] {
    return items.map(({ id, episode }) => ({ id, episode, had: pathsOf(this.#db, id) }));
  }

  /** The file of an item that Radarr or Sonarr has under this path. */
  #ours(itemId: number, theirs: string): string {
    const found = pathsOf(this.#db, itemId).find((path) => tail(path) === tail(theirs));
    if (found) return found;
    throw new HttpError(
      409, `${theirs} is not a file of this title here, so it cannot be kept safe. Make sure that its folder is inside one of your libraries.`,
    );
  }

  async #downloadMovie(item: ItemRow, release: Release | undefined) {
    if (!release || !item.tmdb_id) throw new HttpError(404, 'That language was not found.');
    const radarr = this.#radarr();
    const id = await radarr.ensure(item.tmdb_id);
    // Radarr must not fetch the movie again by itself while its file is set aside.
    await radarr.setMonitored(item.tmdb_id, false);
    const theirs = await radarr.file(id);
    const moved: Moved[] = [];
    try {
      if (theirs) {
        await this.#setAside(this.#ours(item.id, theirs), moved);
        if (!(await radarr.forgetFile(id))) throw new HttpError(502, 'Radarr did not notice that its file was moved, so nothing was downloaded.');
      }
      await radarr.grab(release);
    } catch (error) {
      await this.#putBack(moved);
      if (moved.length) await radarr.rescan(id).catch(() => {});
      throw error;
    }
    // An unfinished request for the movie itself would search for it again.
    this.#db.prepare('UPDATE radarr_requests SET done_at = COALESCE(done_at, ?) WHERE tmdb_id = ?').run(Date.now(), item.tmdb_id);
    return { wanted: this.#wanted([{ id: item.id, episode: null }]), moved };
  }

  async #downloadSeason(item: ItemRow, season: number, choice: SeasonChoice | undefined) {
    if (!choice) throw new HttpError(404, 'That language was not found.');
    const sonarr = this.#sonarr();
    const id = await this.#sonarrId(item, false);
    const ours = this.#episodes(item.id, season).filter((e) => choice.episodes.includes(e.episode));
    const theirs = (await sonarr.season(id, season)).filter((e) => choice.episodes.includes(e.episodeNumber));
    // Which files are in the way, checked for every episode before anything is moved. One file can hold two episodes.
    const inTheWay = new Map<string, number[]>();
    for (const e of theirs) {
      const own = ours.find((o) => o.episode === e.episodeNumber);
      if (!e.hasFile || !e.episodeFile?.path || !own) continue;
      const shared = [...inTheWay.keys()].find((path) => tail(path) === tail(e.episodeFile!.path!));
      const path = shared ?? this.#ours(own.id, e.episodeFile.path);
      inTheWay.set(path, [...(inTheWay.get(path) ?? []), e.episodeNumber]);
    }
    await sonarr.leaveAlone(theirs.map((e) => e.id));
    const moved: Moved[] = [];
    const got = new Set<number>();
    let failure: unknown = null;
    try {
      for (const path of inTheWay.keys()) await this.#setAside(path, moved);
      if (moved.length && !(await sonarr.forgetFiles(id, season, theirs.map((e) => e.id)))) {
        throw new HttpError(502, 'Sonarr did not notice that its files were moved, so nothing was downloaded.');
      }
      for (const { release, episodes } of choice.releases) {
        try {
          await sonarr.grab(release);
          for (const episode of episodes) got.add(episode);
        } catch (error) {
          failure = error;
        }
      }
      if (!got.size) throw failure;
    } catch (error) {
      await this.#putBack(moved);
      if (moved.length) await sonarr.rescan(id).catch(() => {});
      throw error;
    }
    // Episodes whose download could not be started get their file back.
    const back = moved.filter((m) => !(inTheWay.get(m.from) ?? []).some((episode) => got.has(episode)));
    if (back.length) {
      await this.#putBack(back);
      await sonarr.rescan(id).catch(() => {});
    }
    return { wanted: this.#wanted(ours.filter((e) => got.has(e.episode))), moved: moved.filter((m) => !back.includes(m)) };
  }

  // ---- Following ----

  #pending(itemId: number, season: number | null): Request[] {
    return this.#db
      .prepare('SELECT * FROM language_requests WHERE item_id = ? AND season IS ? AND done_at IS NULL ORDER BY id')
      .all(itemId, season) as unknown as Request[];
  }

  #item(id: number): ItemRow | undefined {
    return this.#db.prepare('SELECT * FROM items WHERE id = ?').get(id) as unknown as ItemRow | undefined;
  }

  /** Files that came for an item since its language was asked for. */
  #arrived(wanted: Wanted): string[] {
    return pathsOf(this.#db, wanted.id).filter((path) => !wanted.had.includes(path));
  }

  async #state(request: Request, item: ItemRow): Promise<Pick<LanguageProgress, 'state' | 'percent' | 'message'>> {
    let jobs: Queued[];
    let landed: boolean;
    if (item.kind === 'movie') {
      const radarr = this.#radarr();
      const id = await radarr.ensure(item.tmdb_id!);
      jobs = await radarr.queueOf(id);
      landed = !jobs.length && (await radarr.file(id)) !== null;
    } else {
      const wanted = (JSON.parse(request.wanted) as Wanted[]).map((w) => w.episode);
      const sonarr = this.#sonarr();
      const id = await this.#sonarrId(item, false);
      const episodes = (await sonarr.season(id, request.season!)).filter((e) => wanted.includes(e.episodeNumber));
      jobs = (await sonarr.queueOf(id, request.season!)).filter((j) => !j.episodeId || episodes.some((e) => e.id === j.episodeId));
      landed = !jobs.length && episodes.length > 0 && episodes.every((e) => e.hasFile);
    }
    if (landed) return { state: 'downloaded', percent: 100, message: null };
    if (!jobs.length) {
      const fresh = Date.now() - request.requested_at < SETTLING_MS;
      return { state: fresh ? 'waiting' : 'stopped', percent: null, message: null };
    }
    const failed = jobs.find((j) => j.trackedDownloadStatus === 'warning' || j.trackedDownloadStatus === 'error');
    const finished = jobs.every(
      (j) =>
        ['importPending', 'importing', 'imported'].includes(j.trackedDownloadState ?? '') || (Boolean(j.size) && j.sizeleft === 0),
    );
    const share = jobs.reduce((sum, j) => sum + (j.size ? 1 - (j.sizeleft ?? 0) / j.size : 0), 0) / jobs.length;
    return {
      state: failed ? 'problem' : finished ? 'importing' : 'downloading',
      percent: finished ? 100 : Math.floor(share * 100),
      message: failed ? (failed.statusMessages?.[0]?.messages?.[0] ?? failed.errorMessage ?? null) : null,
    };
  }

  /** What was asked for and is on its way, or arrived without the language it promised. */
  async progress(user: User, item: ItemRow, season: number | null): Promise<LanguageProgress[]> {
    const rows = this.#db
      .prepare('SELECT * FROM language_requests WHERE item_id = ? AND season IS ? AND (done_at IS NULL OR done_at > ?) ORDER BY id')
      .all(item.id, season, Date.now() - TELL_FOR_MS) as unknown as Request[];
    const result: LanguageProgress[] = [];
    for (const row of rows) {
      const common = { id: row.id, language: row.language, canCancel: user.isAdmin || row.user_id === user.id };
      if (row.done_at || this.#finish(row)) {
        const wanted = JSON.parse(row.wanted) as Wanted[];
        if (wanted.some((w) => spokenIn(this.#db, w.id).has(row.language))) continue;
        result.push({ ...common, state: 'mislabelled', percent: null, message: null, canCancel: false });
        continue;
      }
      const state = await this.#state(row, item).catch((error: unknown) => ({
        state: 'unknown' as const, percent: null, message: error instanceof HttpError ? error.message : null,
      }));
      result.push({ ...common, ...state });
    }
    return result;
  }

  /** Stops a download, and returns the files that were set aside to where they were. */
  async cancel(user: User, item: ItemRow, id: number): Promise<void> {
    const row = this.#db.prepare('SELECT * FROM language_requests WHERE id = ? AND item_id = ? AND done_at IS NULL').get(id, item.id) as
      | Request
      | undefined;
    if (!row) throw new HttpError(404, 'That request no longer exists.');
    if (!user.isAdmin && row.user_id !== user.id) throw new HttpError(403, 'Only the person who asked can change a request.');
    if (this.#busy.has(item.id)) throw new HttpError(409, 'Another language is being downloaded for this title. Wait for it, or cancel it first.');
    this.#busy.add(item.id);
    try {
      const moved = JSON.parse(row.moved) as Moved[];
      if (item.kind === 'movie') {
        const radarr = this.#radarr();
        const movie = await radarr.ensure(item.tmdb_id!);
        await radarr.cancelDownloads(movie);
        // When the new file has arrived after all, both are kept.
        if ((await radarr.file(movie)) === null) await this.#putBack(moved);
        await radarr.rescan(movie);
      } else {
        const sonarr = this.#sonarr();
        const series = await this.#sonarrId(item, false);
        const wanted = JSON.parse(row.wanted) as Wanted[];
        const before = (await sonarr.season(series, row.season!)).filter((e) => wanted.some((w) => w.episode === e.episodeNumber));
        await sonarr.cancelDownloads(series, row.season!, before.map((e) => e.id));
        const landed = new Set((await sonarr.season(series, row.season!)).filter((e) => e.hasFile).map((e) => e.episodeNumber));
        const arrived = new Set(wanted.filter((w) => w.episode !== null && landed.has(w.episode)).flatMap((w) => w.had));
        await this.#putBack(moved.filter((m) => !arrived.has(m.to)));
        await sonarr.rescan(series);
      }
      this.#db.prepare('DELETE FROM language_requests WHERE id = ?').run(row.id);
      void this.#scanner.scan();
    } finally {
      this.#busy.delete(item.id);
    }
  }

  /** Marks a request as done once everything it asked for is in the library. */
  #finish(row: Request): boolean {
    // An episode that has since been deleted is not waited for.
    const left = (JSON.parse(row.wanted) as Wanted[]).filter((w) => this.#item(w.id));
    for (const one of left) for (const path of this.#arrived(one)) this.#nameSound(path, row.language);
    if (!left.every((one) => this.#arrived(one).length)) return false;
    row.done_at = Date.now();
    this.#db.prepare('UPDATE language_requests SET done_at = ? WHERE id = ?').run(row.done_at, row.id);
    this.#scannedAt.delete(row.id);
    return true;
  }

  /** Finishes requests whose files are in the library, and looks for those that have landed on the disk. */
  async tick(): Promise<void> {
    const rows = this.#db.prepare('SELECT * FROM language_requests WHERE done_at IS NULL').all() as unknown as Request[];
    for (const row of rows) {
      const item = this.#item(row.item_id);
      if (!item) continue;
      if (this.#finish(row)) continue;
      const { state } = await this.#state(row, item).catch(() => ({ state: 'unknown' }));
      if (state === 'downloaded' && Date.now() - (this.#scannedAt.get(row.id) ?? 0) > SCAN_AGAIN_MS) {
        this.#scannedAt.set(row.id, Date.now());
        void this.#scanner.scan();
      }
    }
  }

  /** A file with one audio track that names no language speaks the one it was downloaded for. */
  #nameSound(path: string, language: string): void {
    for (const table of ['items', 'versions']) {
      const row = this.#db.prepare(`SELECT id, audio FROM ${table} WHERE path = ?`).get(path) as
        | { id: number; audio: string | null }
        | undefined;
      const tracks = JSON.parse(row?.audio ?? '[]') as AudioTrack[];
      if (!row || tracks.length !== 1 || !['', 'und'].includes(languageKey(tracks[0]!.language))) continue;
      this.#db.prepare(`UPDATE ${table} SET audio = ? WHERE id = ?`).run(JSON.stringify([{ ...tracks[0], language }]), row.id);
    }
  }
}
