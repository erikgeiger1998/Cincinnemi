import type { Config } from './config.ts';
import type { MovieDetails } from './discover.ts';
import { HttpError } from './http.ts';
import { SEARCH_TIMEOUT_MS, untilTrue, type Release } from './releases.ts';

export interface RadarrMovie {
  tmdbId: number;
  title: string;
  year: number | null;
  overview: string | null;
  poster: string | null;
  genres: string[];
  /** Radarr knows the movie (it was added before). */
  requested: boolean;
  /** The file has been downloaded. */
  downloaded: boolean;
}

interface RadarrApiMovie {
  id?: number;
  tmdbId?: number;
  title?: string;
  year?: number;
  overview?: string;
  images?: { coverType?: string; remoteUrl?: string; url?: string }[];
  hasFile?: boolean;
  monitored?: boolean;
  path?: string;
  movieFile?: { path?: string };
  genres?: string[];
  runtime?: number;
  ratings?: { tmdb?: { value?: number } };
  youTubeTrailerId?: string;
}

export interface QueueRecord {
  id?: number;
  movieId?: number;
  size?: number;
  sizeleft?: number;
  timeleft?: string;
  errorMessage?: string;
  trackedDownloadStatus?: string;
  trackedDownloadState?: string;
  status?: string;
  statusMessages?: { messages?: string[] }[];
}

/** searching: Radarr is looking for a release. */
export interface Progress {
  state: 'searching' | 'downloading' | 'importing' | 'downloaded' | 'problem';
  percent?: number;
  timeLeft?: string;
  message?: string;
  /** Where Radarr keeps the movie. */
  folder?: string;
  /** The video file, as Radarr sees it. */
  file?: string;
  /** Radarr has the movie, but does not look for it. */
  idle?: boolean;
}

/** Posters come from TMDB's image server; the browser gets them through this server instead. */
export function proxiedPoster(remote: string | undefined): string | null {
  const match = /^https:\/\/image\.tmdb\.org\/t\/p\/[\w]+(\/[\w.-]+\.(?:jpg|png))$/.exec(remote ?? '');
  return match ? `/api/radarr/poster?p=${encodeURIComponent(match[1]!)}` : null;
}

export const POSTER_PATH = /^\/[\w.-]+\.(?:jpg|png)$/;

export const radarrConfigured = (config: Config) => Boolean(config.radarrUrl && config.radarrKey);

/** A small client for Radarr's v3 API. */
export class Radarr {
  #config: Config;
  #request: typeof fetch;

  constructor(config: Config, request: typeof fetch = fetch) {
    this.#config = config;
    this.#request = request;
  }

  async #call<T>(path: string, init: { method?: string; body?: unknown; timeout?: number } = {}): Promise<T> {
    if (!radarrConfigured(this.#config)) throw new HttpError(400, 'Radarr is not set up. Ask an administrator.');
    const base = this.#config.radarrUrl.replace(/\/+$/, '');
    let response: Response;
    try {
      response = await this.#request(`${base}/api/v3${path}`, {
        method: init.method ?? 'GET',
        headers: {
          'X-Api-Key': this.#config.radarrKey,
          ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: AbortSignal.timeout(init.timeout ?? 15_000),
      });
    } catch {
      throw new HttpError(502, 'Radarr cannot be reached.');
    }
    if (response.status === 401) throw new HttpError(502, 'Radarr rejected the API key.');
    if (!response.ok) throw new HttpError(502, `Radarr answered with an error (${response.status}).`);
    return (await response.json().catch(() => null)) as T;
  }

  /** Checks the address and key; resolves to Radarr's version. */
  async test(): Promise<string> {
    const status = await this.#call<{ version?: string }>('/system/status');
    return status?.version ?? '';
  }

  async lookup(text: string): Promise<RadarrMovie[]> {
    const found = await this.#call<RadarrApiMovie[]>(`/movie/lookup?term=${encodeURIComponent(text)}`);
    return (Array.isArray(found) ? found : [])
      .filter((m) => m.tmdbId && m.title)
      .slice(0, 24)
      .map((m) => ({
        tmdbId: m.tmdbId!,
        title: m.title!,
        year: m.year || null,
        overview: m.overview ?? null,
        poster: proxiedPoster(m.images?.find((i) => i.coverType === 'poster')?.remoteUrl),
        genres: m.genres ?? [],
        // One that Radarr has but no longer looks for can be asked for again.
        requested: Boolean(m.id) && (Boolean(m.hasFile) || m.monitored !== false),
        downloaded: Boolean(m.hasFile),
      }));
  }

  /** What Radarr knows about one movie, for servers without a TMDB key. */
  async details(tmdbId: number): Promise<MovieDetails> {
    const found = await this.#call<RadarrApiMovie[]>(`/movie/lookup?term=${encodeURIComponent(`tmdb:${tmdbId}`)}`);
    const movie = (Array.isArray(found) ? found : []).find((m) => m.tmdbId === tmdbId);
    if (!movie?.title) throw new HttpError(404, 'Radarr does not know that movie.');
    const image = (type: string) => movie.images?.find((i) => i.coverType === type)?.remoteUrl;
    const wide = proxiedPoster(image('fanart'));
    return {
      tmdbId,
      title: movie.title,
      year: movie.year || null,
      overview: movie.overview || null,
      genres: movie.genres ?? [],
      rating: movie.ratings?.tmdb?.value || null,
      duration: movie.runtime ? movie.runtime * 60 : null,
      poster: proxiedPoster(image('poster')),
      backdrop: wide ? `${wide}&w=1280` : null,
      logo: null,
      trailer: /^[\w-]{6,20}$/.test(movie.youTubeTrailerId ?? '') ? movie.youTubeTrailerId! : null,
      cast: [],
      directors: [],
    };
  }

  /** Adds the movie to Radarr and tells it to look for a download right away. */
  async add(tmdbId: number, language?: string): Promise<void> {
    const found = await this.#call<RadarrApiMovie[]>(`/movie/lookup?term=${encodeURIComponent(`tmdb:${tmdbId}`)}`);
    const movie = Array.isArray(found) ? found.find((m) => m.tmdbId === tmdbId) : undefined;
    if (!movie) throw new HttpError(404, 'Radarr does not know that movie.');
    if (movie.id) {
      // Already in Radarr: watch it again, and ask it to look for a download.
      await this.setMonitored(tmdbId, true);
      await this.#call('/command', { method: 'POST', body: { name: 'MoviesSearch', movieIds: [movie.id] } });
      return;
    }
    await this.#create(movie, language, true);
  }

  /** Adds a movie Radarr does not have yet, and either looks for a download or leaves it at that. */
  async #create(movie: RadarrApiMovie, language: string | undefined, search: boolean): Promise<RadarrApiMovie | null> {
    const { profiles, folders } = await this.options();
    const rootFolderPath = this.#config.radarrRootFolder || folders[0]?.path;
    const qualityProfileId =
      (language ? this.#config.radarrLanguages[language] : undefined) || this.#config.radarrProfileId || profiles[0]?.id;
    if (!rootFolderPath || qualityProfileId === undefined) {
      throw new HttpError(502, 'Radarr has no root folder or quality profile set up.');
    }
    return this.#call<RadarrApiMovie | null>('/movie', {
      method: 'POST',
      body: {
        ...movie, rootFolderPath, qualityProfileId, monitored: search,
        minimumAvailability: this.#config.radarrAvailability,
        addOptions: { searchForMovie: search } },
    });
  }

  // ---- Another language for a movie that is in the library ----

  /** Radarr's number for a movie in its own list. */
  async idOf(tmdbId: number): Promise<number | null> {
    const own = await this.#call<RadarrApiMovie[]>(`/movie?tmdbId=${tmdbId}`);
    return (Array.isArray(own) ? own : []).find((m) => m.tmdbId === tmdbId)?.id ?? null;
  }

  /** Radarr's number for a movie, adding it (without looking for a download) when Radarr does not know it. */
  async ensure(tmdbId: number, language?: string): Promise<number> {
    // Its own list first: a lookup asks a server on the internet.
    const known = await this.idOf(tmdbId);
    if (known) return known;
    const found = await this.#call<RadarrApiMovie[]>(`/movie/lookup?term=${encodeURIComponent(`tmdb:${tmdbId}`)}`);
    const movie = (Array.isArray(found) ? found : []).find((m) => m.tmdbId === tmdbId);
    if (!movie) throw new HttpError(404, 'Radarr does not know that movie.');
    const id = movie.id || (await this.#create(movie, language, false))?.id;
    if (!id) throw new HttpError(502, 'Radarr did not add the movie.');
    return id;
  }

  /** Everything Radarr's indexers offer for a movie now. This asks them all, so it takes a while. */
  async releases(id: number): Promise<Release[]> {
    const found = await this.#call<Release[]>(`/release?movieId=${id}`, { timeout: SEARCH_TIMEOUT_MS });
    return Array.isArray(found) ? found : [];
  }

  /** Downloads one release from the last search. Radarr remembers a search for half an hour. */
  async grab(release: Pick<Release, 'guid' | 'indexerId'>): Promise<void> {
    await this.#call('/release', {
      method: 'POST', body: { guid: release.guid, indexerId: release.indexerId }, timeout: 60_000,
    });
  }

  /** The file Radarr has for a movie, as Radarr sees the disk. */
  async file(id: number): Promise<string | null> {
    const movie = await this.#call<RadarrApiMovie | null>(`/movie/${id}`);
    return movie?.hasFile ? (movie.movieFile?.path ?? null) : null;
  }

  /** Has Radarr look at the disk again, and waits until it has noticed that its file is gone. */
  async forgetFile(id: number): Promise<boolean> {
    await this.rescan(id);
    return untilTrue(async () => !(await this.#call<RadarrApiMovie | null>(`/movie/${id}`))?.hasFile);
  }

  /** One of a movie's files was deleted: Radarr looks at the disk again, and does not fetch it once more. */
  async fileDeleted(tmdbId: number): Promise<void> {
    const id = await this.#idOf(tmdbId);
    if (!id) return;
    await this.setMonitored(tmdbId, false);
    await this.rescan(id);
  }

  async rescan(id: number): Promise<void> {
    await this.#call('/command', { method: 'POST', body: { name: 'RescanMovie', movieId: id } });
  }

  async queueOf(id: number): Promise<QueueRecord[]> {
    const queue = await this.#call<{ records?: QueueRecord[] }>('/queue?page=1&pageSize=200');
    return (queue?.records ?? []).filter((record) => record.movieId === id);
  }

  async cancelDownloads(id: number): Promise<void> {
    for (const record of await this.queueOf(id)) {
      if (record.id) await this.#call(`/queue/${record.id}?removeFromClient=true&blocklist=false&skipRedownload=true`, { method: 'DELETE' });
    }
  }

  /** Radarr's own number for a movie it already knows. */
  async #idOf(tmdbId: number): Promise<number | undefined> {
    const found = await this.#call<RadarrApiMovie[]>(`/movie/lookup?term=${encodeURIComponent(`tmdb:${tmdbId}`)}`);
    return (Array.isArray(found) ? found : []).find((m) => m.tmdbId === tmdbId)?.id;
  }

  /** Tells Radarr to keep (or stop) looking for a movie. An unmonitored movie is never downloaded again. */
  async setMonitored(tmdbId: number, monitored: boolean): Promise<void> {
    const id = await this.#idOf(tmdbId);
    if (!id) return;
    const movie = await this.#call<RadarrApiMovie | null>(`/movie/${id}`);
    if (!movie || movie.monitored === monitored) return;
    await this.#call(`/movie/${id}`, { method: 'PUT', body: { ...movie, monitored } });
  }

  /** Asks Radarr to look for a download of a movie it already knows. */
  async search(tmdbId: number): Promise<void> {
    const id = await this.#idOf(tmdbId);
    if (id) await this.#call('/command', { method: 'POST', body: { name: 'MoviesSearch', movieIds: [id] } });
  }

  /**
   * Gives up on a movie: its download is taken out of the download program, and the movie out of Radarr.
   * Files already on disk are kept. Resolves to the title, or null when Radarr did not have it.
   */
  async cancel(tmdbId: number, unfinishedOnly = false): Promise<string | null> {
    const own = await this.#call<RadarrApiMovie[]>(`/movie?tmdbId=${tmdbId}`);
    const movie = (Array.isArray(own) ? own : []).find((m) => m.tmdbId === tmdbId);
    if (!movie?.id) return null;
    if (movie.hasFile && unfinishedOnly) throw new HttpError(400, 'That movie has already been downloaded.');
    try {
      await this.cancelDownloads(movie.id);
    } catch (error) {
      // It may have left the queue by itself. A download that goes on must not be hidden, though.
      if ((await this.queueOf(movie.id)).length) throw error;
    }
    await this.#call(`/movie/${movie.id}?deleteFiles=false&addImportExclusion=false`, { method: 'DELETE' });
    return movie.title ?? '';
  }

  /** Takes the movie out of Radarr. Files already on disk are kept. */
  async remove(tmdbId: number): Promise<void> {
    const found = await this.#call<RadarrApiMovie[]>(`/movie/lookup?term=${encodeURIComponent(`tmdb:${tmdbId}`)}`);
    const id = (Array.isArray(found) ? found : []).find((m) => m.tmdbId === tmdbId)?.id;
    if (!id) return;
    await this.#call(`/movie/${id}?deleteFiles=false&addImportExclusion=false`, { method: 'DELETE' });
  }

  /**
   * Caps the size Radarr accepts for every quality, and makes it prefer the cap over larger files.
   * Radarr measures size in megabytes per minute of film, so an average two-hour film is assumed.
   */
  async limitSize(gb: number): Promise<void> {
    if (gb <= 0) return;
    const perMinute = Math.max(1, Math.floor((gb * 1000) / 120));
    const definitions = await this.#call<
      { id: number; minSize?: number; maxSize?: number | null; preferredSize?: number | null }[]
    >('/qualitydefinition');
    const changed = (definitions ?? [])
      .filter((d) => !d.maxSize || d.maxSize > perMinute)
      .map((d) => ({
        ...d,
        maxSize: Math.max(perMinute, (d.minSize ?? 0) + 1),
        preferredSize: Math.max(Math.min(d.preferredSize || perMinute, perMinute) , (d.minSize ?? 0) + 1),
      }));
    if (changed.length) await this.#call('/qualitydefinition/update', { method: 'PUT', body: changed });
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

  /** Where each requested movie stands in Radarr, by TMDB number. */
  async progress(): Promise<Map<number, Progress>> {
    const [movies, queue] = await Promise.all([
      this.#call<RadarrApiMovie[]>('/movie'),
      this.#call<{ records?: QueueRecord[] }>('/queue?page=1&pageSize=200'),
    ]);
    const queued = new Map<number, QueueRecord>();
    for (const record of queue?.records ?? []) if (record.movieId) queued.set(record.movieId, record);
    const result = new Map<number, Progress>();
    for (const movie of Array.isArray(movies) ? movies : []) {
      if (!movie.tmdbId) continue;
      const job = movie.id ? queued.get(movie.id) : undefined;
      if (movie.hasFile) {
        const file = movie.movieFile?.path ?? movie.path;
        result.set(movie.tmdbId, {
          state: 'downloaded',
          folder: file ? file.replace(/[\\/][^\\/]*$/, '') : undefined,
          file: movie.movieFile?.path,
        });
      } else if (job) {
        const failed = job.trackedDownloadStatus === 'warning' || job.trackedDownloadStatus === 'error';
        // The download is complete, and Radarr is about to move it into place.
        const finished =
          ['importPending', 'importing', 'imported'].includes(job.trackedDownloadState ?? '') ||
          (Boolean(job.size) && job.sizeleft === 0);
        result.set(movie.tmdbId, {
          state: failed ? 'problem' : finished ? 'importing' : 'downloading',
          percent: finished ? 100 : job.size ? Math.floor((1 - (job.sizeleft ?? 0) / job.size) * 100) : 0,
          timeLeft: job.timeleft,
          message: failed ? (job.statusMessages?.[0]?.messages?.[0] ?? job.errorMessage ?? 'Radarr reports a problem.') : undefined,
        });
      } else result.set(movie.tmdbId, movie.monitored === false ? { state: 'searching', idle: true } : { state: 'searching' });
    }
    return result;
  }

  /** How many movies Radarr has finished downloading. */
  async downloaded(): Promise<number> {
    const all = await this.#call<RadarrApiMovie[]>('/movie');
    return (Array.isArray(all) ? all : []).filter((m) => m.hasFile).length;
  }
}
