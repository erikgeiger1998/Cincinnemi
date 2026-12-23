import type { Config } from './config.ts';
import { HttpError } from './http.ts';
import { SEARCH_TIMEOUT_MS, untilTrue, type Release } from './releases.ts';

export interface SonarrSeries {
  tvdbId: number;
  tmdbId: number | null;
  imdbId: string | null;
  title: string;
  year: number | null;
  overview: string | null;
  poster: string | null;
  genres: string[];
  /** Sonarr knows the series (it was added before). */
  requested: boolean;
  /** Sonarr has at least one episode of it. */
  downloaded: boolean;
}

interface SonarrApiSeries {
  id?: number;
  tvdbId?: number;
  tmdbId?: number;
  imdbId?: string;
  title?: string;
  year?: number;
  overview?: string;
  images?: { coverType?: string; remoteUrl?: string }[];
  genres?: string[];
  path?: string;
  statistics?: { episodeFileCount?: number; episodeCount?: number };
}

export interface SeriesQueueRecord {
  id?: number;
  seriesId?: number;
  seasonNumber?: number;
  episodeId?: number;
  size?: number;
  sizeleft?: number;
  timeleft?: string;
  errorMessage?: string;
  trackedDownloadStatus?: string;
  trackedDownloadState?: string;
  statusMessages?: { messages?: string[] }[];
}

export interface SeasonEpisode {
  id: number;
  seasonNumber: number;
  episodeNumber: number;
  hasFile?: boolean;
  monitored?: boolean;
  airDateUtc?: string;
  episodeFile?: { path?: string };
}

export interface SeriesProgress {
  state: 'searching' | 'downloading' | 'importing' | 'downloaded' | 'problem';
  percent?: number;
  timeLeft?: string;
  message?: string;
  /** Where Sonarr keeps the series. */
  folder?: string;
  /** Episodes on disk, out of those that have aired and are wanted. */
  have: number;
  total: number;
}

/** Sonarr's posters come from TheTVDB or TMDB; only paths on those two servers are fetched. */
export const SERIES_POSTER_PATH = /^\/(?:banners\/(?:[\w-]+\/)*[\w-]+|t\/p\/\w+\/[\w-]+)\.(?:jpg|png)$/;

export function seriesPoster(remote: string | undefined): string | null {
  const match = /^https:\/\/(?:artworks\.thetvdb\.com|image\.tmdb\.org)(\/[^?#]+)$/.exec(remote ?? '');
  return match && SERIES_POSTER_PATH.test(match[1]!) ? `/api/sonarr/poster?p=${encodeURIComponent(match[1]!)}` : null;
}

export const seriesPosterSource = (path: string) =>
  `https://${path.startsWith('/banners/') ? 'artworks.thetvdb.com' : 'image.tmdb.org'}${path}`;

const norm = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '');
const last = (path: string) => norm(path).split('/').pop()!.toLowerCase();
/**
 * Whether a folder is inside, or has the name of, one of the library folders. Sonarr may see the disk
 * under another path than this server does (in Docker, say), so the name counts too: "Filmek" is "Filmek".
 */
export const isInside = (path: string, folders: string[]) =>
  folders.some(
    (f) =>
      norm(path) === norm(f) || norm(path).startsWith(`${norm(f)}/`) ||
      norm(path).toLowerCase().split('/').includes(last(f)),
  );

/**
 * Which of Sonarr's folders to save series in when none was chosen: one inside a TV show library, else
 * one that is not inside a movie library (episodes there would be read as movies), else the first.
 */
export function chooseFolder(folders: { path: string }[], libraries: { movies: string[]; shows: string[] }): string | undefined {
  const paths = folders.map((f) => f.path);
  return (
    paths.find((p) => isInside(p, libraries.shows)) ??
    paths.find((p) => !isInside(p, libraries.movies)) ??
    paths[0]
  );
}

export const sonarrConfigured = (config: Config) => Boolean(config.sonarrUrl && config.sonarrKey);

const present = (s: SonarrApiSeries): SonarrSeries => ({
  tvdbId: s.tvdbId!,
  tmdbId: s.tmdbId || null,
  imdbId: s.imdbId || null,
  // Sonarr writes a year into the title of a show that shares its name with another.
  title: s.title!.replace(/\s*\((\d{4})\)$/, (all, y: string) => (Number(y) === s.year ? '' : all)) || s.title!,
  year: s.year || null,
  overview: s.overview ?? null,
  poster: seriesPoster(s.images?.find((i) => i.coverType === 'poster')?.remoteUrl),
  genres: s.genres ?? [],
  requested: Boolean(s.id),
  downloaded: Boolean(s.statistics?.episodeFileCount),
});

/** A small client for Sonarr's v3 API (Sonarr 4). */
export class Sonarr {
  #config: Config;
  #request: typeof fetch;

  constructor(config: Config, request: typeof fetch = fetch) {
    this.#config = config;
    this.#request = request;
  }

  async #call<T>(path: string, init: { method?: string; body?: unknown; timeout?: number } = {}): Promise<T> {
    if (!sonarrConfigured(this.#config)) throw new HttpError(400, 'Sonarr is not set up. Ask an administrator.');
    const base = this.#config.sonarrUrl.replace(/\/+$/, '');
    let response: Response;
    try {
      response = await this.#request(`${base}/api/v3${path}`, {
        method: init.method ?? 'GET',
        headers: {
          'X-Api-Key': this.#config.sonarrKey,
          ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: AbortSignal.timeout(init.timeout ?? 15_000),
      });
    } catch {
      throw new HttpError(502, 'Sonarr cannot be reached.');
    }
    if (response.status === 401) throw new HttpError(502, 'Sonarr rejected the API key.');
    if (!response.ok) throw new HttpError(502, `Sonarr answered with an error (${response.status}).`);
    return (await response.json().catch(() => null)) as T;
  }

  /** Checks the address and key; resolves to Sonarr's version. */
  async test(): Promise<string> {
    const status = await this.#call<{ version?: string }>('/system/status');
    return status?.version ?? '';
  }

  async #find(term: string): Promise<SonarrApiSeries[]> {
    const found = await this.#call<SonarrApiSeries[]>(`/series/lookup?term=${encodeURIComponent(term)}`);
    return (Array.isArray(found) ? found : []).filter((s) => s.tvdbId && s.title);
  }

  async lookup(text: string): Promise<SonarrSeries[]> {
    return (await this.#find(text)).slice(0, 24).map(present);
  }

  /** Adds the series to Sonarr, with every season, and tells it to look for the episodes right away. */
  async add(
    tvdbId: number, language?: string, libraries: { movies: string[]; shows: string[] } = { movies: [], shows: [] },
  ): Promise<SonarrSeries> {
    const series = (await this.#find(`tvdb:${tvdbId}`)).find((s) => s.tvdbId === tvdbId);
    if (!series) throw new HttpError(404, 'Sonarr does not know that series.');
    if (series.id) {
      // Already in Sonarr: ask it to look for missing episodes again.
      await this.#call('/command', { method: 'POST', body: { name: 'SeriesSearch', seriesId: series.id } });
      return present(series);
    }
    await this.#create(series, language, libraries, true);
    return present(series);
  }

  /** Adds a series Sonarr does not have yet, and either looks for all its episodes or leaves it at that. */
  async #create(
    series: SonarrApiSeries, language: string | undefined, libraries: { movies: string[]; shows: string[] }, search: boolean,
  ): Promise<SonarrApiSeries | null> {
    const { profiles, folders } = await this.options();
    const rootFolderPath = this.#config.sonarrRootFolder || chooseFolder(folders, libraries);
    const qualityProfileId =
      (language ? this.#config.sonarrLanguages[language] : undefined) || this.#config.sonarrProfileId || profiles[0]?.id;
    if (!rootFolderPath || qualityProfileId === undefined) {
      throw new HttpError(502, 'Sonarr has no root folder or quality profile set up.');
    }
    return this.#call<SonarrApiSeries | null>('/series', {
      method: 'POST',
      body: {
        ...series, rootFolderPath, qualityProfileId, monitored: search, seasonFolder: true,
        addOptions: { monitor: search ? 'all' : 'none', searchForMissingEpisodes: search },
      },
    });
  }

  // ---- Another language for a season that is in the library ----

  /** Finds a show of the library among Sonarr's series, by its numbers or else by its folder. */
  async #known(show: { tmdbId: number | null; imdbId: string | null; folder: string }): Promise<SonarrApiSeries | undefined> {
    const all = await this.#call<SonarrApiSeries[]>('/series');
    return (Array.isArray(all) ? all : []).find(
      (s) =>
        s.id && ((show.tmdbId && s.tmdbId === show.tmdbId) || (show.imdbId && s.imdbId === show.imdbId) ||
          (s.path && norm(s.path).split('/').pop()!.toLowerCase() === show.folder.toLowerCase())),
    );
  }

  async idOf(show: { tmdbId: number | null; imdbId: string | null; folder: string }): Promise<number | null> {
    return (await this.#known(show))?.id ?? null;
  }

  /** Adds a series without looking for its episodes, and waits until Sonarr has read its list of them. */
  async addQuietly(tvdbId: number, language: string | undefined, libraries: { movies: string[]; shows: string[] }): Promise<number> {
    const series = (await this.#find(`tvdb:${tvdbId}`)).find((s) => s.tvdbId === tvdbId);
    if (!series) throw new HttpError(404, 'Sonarr does not know that series.');
    const id = series.id || (await this.#create(series, language, libraries, false))?.id;
    if (!id) throw new HttpError(502, 'Sonarr did not add the series.');
    await untilTrue(async () => (await this.#call<unknown[]>(`/episode?seriesId=${id}`))?.length > 0);
    return id;
  }

  /** The episodes of a season, with the file Sonarr has for each. */
  async season(id: number, season: number): Promise<SeasonEpisode[]> {
    const found = await this.#call<SeasonEpisode[]>(`/episode?seriesId=${id}&seasonNumber=${season}&includeEpisodeFile=true`);
    return (Array.isArray(found) ? found : []).filter((e) => e.seasonNumber === season);
  }

  /** Everything Sonarr's indexers offer for a season now. This asks them all, so it takes a while. */
  async releases(id: number, season: number): Promise<Release[]> {
    const found = await this.#call<Release[]>(`/release?seriesId=${id}&seasonNumber=${season}`, { timeout: SEARCH_TIMEOUT_MS });
    return Array.isArray(found) ? found : [];
  }

  /** Downloads one release from the last search. Sonarr remembers a search for half an hour. */
  async grab(release: Pick<Release, 'guid' | 'indexerId'>): Promise<void> {
    await this.#call('/release', {
      method: 'POST', body: { guid: release.guid, indexerId: release.indexerId }, timeout: 60_000,
    });
  }

  /** Stops Sonarr from replacing or fetching these episodes by itself. */
  async leaveAlone(episodeIds: number[]): Promise<void> {
    if (episodeIds.length) await this.#call('/episode/monitor', { method: 'PUT', body: { episodeIds, monitored: false } });
  }

  async rescan(id: number): Promise<void> {
    await this.#call('/command', { method: 'POST', body: { name: 'RescanSeries', seriesId: id } });
  }

  /** Has Sonarr look at the disk again, and waits until it has noticed that these episodes are gone. */
  async forgetFiles(id: number, season: number, episodeIds: number[]): Promise<boolean> {
    await this.rescan(id);
    return untilTrue(async () => !(await this.season(id, season)).some((e) => episodeIds.includes(e.id) && e.hasFile));
  }

  async queueOf(id: number, season: number): Promise<SeriesQueueRecord[]> {
    const queue = await this.#call<{ records?: SeriesQueueRecord[] }>('/queue?page=1&pageSize=500');
    return (queue?.records ?? []).filter((r) => r.seriesId === id && (r.seasonNumber === undefined || r.seasonNumber === season));
  }

  async cancelDownloads(id: number, season: number, episodeIds: number[]): Promise<void> {
    for (const record of await this.queueOf(id, season)) {
      if (!record.id || (record.episodeId && !episodeIds.includes(record.episodeId))) continue;
      // A season pack is listed once per episode, and leaves the queue as a whole.
      await this.#call(`/queue/${record.id}?removeFromClient=true&blocklist=false&skipRedownload=true`, { method: 'DELETE' }).catch(() => {});
    }
  }

  /** Sonarr's number for a series in its own list. */
  async idByTvdb(tvdbId: number): Promise<number | null> {
    const all = await this.#call<SonarrApiSeries[]>('/series');
    return (Array.isArray(all) ? all : []).find((s) => s.tvdbId === tvdbId)?.id ?? null;
  }

  /** By season, the episodes that have aired and are wanted, but are not here. */
  async missing(id: number): Promise<Map<number, number[]>> {
    const all = await this.#call<SeasonEpisode[]>(`/episode?seriesId=${id}`);
    const result = new Map<number, number[]>();
    for (const e of Array.isArray(all) ? all : []) {
      if (e.hasFile || e.monitored === false || !e.airDateUtc || Date.parse(e.airDateUtc) > Date.now()) continue;
      result.set(e.seasonNumber, [...(result.get(e.seasonNumber) ?? []), e.episodeNumber]);
    }
    // Specials last: they matter least.
    return new Map([...result].sort(([a], [b]) => (a || Infinity) - (b || Infinity)));
  }

  /** Takes the series out of Sonarr, and its downloads out of the download program. Files on disk are kept. */
  async remove(tvdbId: number): Promise<void> {
    const id = await this.idByTvdb(tvdbId);
    if (!id) return;
    const jobs = async () =>
      ((await this.#call<{ records?: SeriesQueueRecord[] }>('/queue?page=1&pageSize=500'))?.records ?? []).filter((r) => r.seriesId === id && r.id);
    let failure: unknown;
    for (const record of await jobs()) {
      // A season pack is listed once per episode, and leaves the queue as a whole.
      await this.#call(`/queue/${record.id}?removeFromClient=true&blocklist=false&skipRedownload=true`, { method: 'DELETE' }).catch((error: unknown) => {
        failure = error;
      });
    }
    // A download that goes on must not be hidden.
    if (failure && (await jobs()).length) throw failure;
    await this.#call(`/series/${id}?deleteFiles=false`, { method: 'DELETE' });
  }

  /**
   * Tells Sonarr that a series moved: it keeps tracking the folder it knew, and would download
   * every episode again if the files vanished from it. Resolves to whether Sonarr knew the series.
   */
  async relocate(folderName: string, libraries: { movies: string[]; shows: string[] }): Promise<boolean> {
    const all = await this.#call<SonarrApiSeries[]>('/series');
    const series = (Array.isArray(all) ? all : []).find(
      (s) => s.id && s.path && norm(s.path).split('/').pop()!.toLowerCase() === folderName.toLowerCase(),
    );
    if (!series) return false;
    const { folders } = await this.options();
    const root = this.#config.sonarrRootFolder || chooseFolder(folders, libraries);
    if (!root || isInside(series.path!, [root])) return false;
    const path = `${norm(root)}/${folderName}`;
    await this.#call(`/series/${series.id}?moveFiles=false`, { method: 'PUT', body: { ...series, path, rootFolderPath: root } });
    await this.#call('/command', { method: 'POST', body: { name: 'RescanSeries', seriesId: series.id } });
    return true;
  }

  /**
   * Tells Sonarr that episodes were deleted from the disk: it would download them again. A show with
   * nothing left is taken out of Sonarr; otherwise the deleted episodes stop being monitored.
   */
  async forget(
    show: { tmdbId: number | null; imdbId: string | null; folder: string },
    episodes: { season: number; episode: number }[],
    whole: boolean,
  ): Promise<boolean> {
    const series = await this.#known(show);
    if (!series?.id) return false;
    if (whole) {
      await this.#call(`/series/${series.id}?deleteFiles=false`, { method: 'DELETE' });
      return true;
    }
    const known = await this.#call<{ id: number; seasonNumber: number; episodeNumber: number }[]>(`/episode?seriesId=${series.id}`);
    const ids = (Array.isArray(known) ? known : [])
      .filter((k) => episodes.some((e) => e.season === k.seasonNumber && e.episode === k.episodeNumber))
      .map((k) => k.id);
    if (ids.length) await this.#call('/episode/monitor', { method: 'PUT', body: { episodeIds: ids, monitored: false } });
    await this.#call('/command', { method: 'POST', body: { name: 'RescanSeries', seriesId: series.id } });
    return true;
  }

  /** What an administrator can choose between. */
  async options(): Promise<{ profiles: { id: number; name: string }[]; folders: { path: string }[] }> {
    const [profiles, folders] = await Promise.all([
      this.#call<{ id: number; name: string }[]>('/qualityprofile'),
      this.#call<{ path: string }[]>('/rootfolder'),
    ]);
    return {
      profiles: (profiles ?? []).map(({ id, name }) => ({ id, name })),
      folders: (folders ?? []).map(({ path }) => ({ path })),
    };
  }

  /** Where each series stands in Sonarr, by TheTVDB number. */
  async progress(): Promise<Map<number, SeriesProgress>> {
    const [all, queue] = await Promise.all([
      this.#call<SonarrApiSeries[]>('/series'),
      this.#call<{ records?: SeriesQueueRecord[] }>('/queue?page=1&pageSize=500'),
    ]);
    const queued = new Map<number, SeriesQueueRecord[]>();
    for (const record of queue?.records ?? []) {
      if (record.seriesId) queued.set(record.seriesId, [...(queued.get(record.seriesId) ?? []), record]);
    }
    const result = new Map<number, SeriesProgress>();
    for (const series of Array.isArray(all) ? all : []) {
      if (!series.tvdbId) continue;
      const have = series.statistics?.episodeFileCount ?? 0;
      const total = series.statistics?.episodeCount ?? 0;
      const common = { have, total, folder: series.path };
      const jobs = (series.id ? queued.get(series.id) : undefined) ?? [];
      if (!jobs.length) {
        result.set(series.tvdbId, { ...common, state: total > 0 && have >= total ? 'downloaded' : 'searching' });
        continue;
      }
      const failed = jobs.find((j) => j.trackedDownloadStatus === 'warning' || j.trackedDownloadStatus === 'error');
      // A season pack is listed once for each of its episodes, so shares are averaged, not added up.
      const shares = jobs.map((j) => (j.size ? 1 - (j.sizeleft ?? 0) / j.size : 0));
      const finished = jobs.every(
        (j) =>
          ['importPending', 'importing', 'imported'].includes(j.trackedDownloadState ?? '') ||
          (Boolean(j.size) && j.sizeleft === 0),
      );
      result.set(series.tvdbId, {
        ...common,
        state: failed ? 'problem' : finished ? 'importing' : 'downloading',
        percent: finished ? 100 : Math.floor((shares.reduce((a, b) => a + b, 0) / jobs.length) * 100),
        timeLeft: jobs.map((j) => j.timeleft ?? '').sort().at(-1) || undefined,
        message: failed
          ? (failed.statusMessages?.[0]?.messages?.[0] ?? failed.errorMessage ?? 'Sonarr reports a problem.')
          : undefined,
      });
    }
    return result;
  }

  /** How many episodes Sonarr has on disk. */
  async downloaded(): Promise<number> {
    const all = await this.#call<SonarrApiSeries[]>('/series');
    return (Array.isArray(all) ? all : []).reduce((sum, s) => sum + (s.statistics?.episodeFileCount ?? 0), 0);
  }
}
