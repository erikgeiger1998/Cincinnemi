import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { accountRoutes } from './accounts.ts';
import { Activity, deviceName } from './activity.ts';
import { adminRoutes } from './admin.ts';
import { RateLimiter } from './auth.ts';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { attachment, Downloads } from './downloads.ts';
import { detectHardware } from './hardware.ts';
import { contentType, HttpError, readJson, sendFile, sendJson } from './http.ts';
import { Images, WIDTHS } from './images.ts';
import { LANGUAGE_CODES, languageKey } from './languages.ts';
import { seedLibraries } from './libraries.ts';
import { audioTracks, Library, subtitleTracks, toCard, type ItemRow } from './library.ts';
import { inputArgs, run, type Marker } from './media.ts';
import { findImdbId } from './names.ts';
import { SubtitleService } from './opensubtitles.ts';
import { Thumbnails } from './thumbnails.ts';
import { Previews, type PreviewSource } from './previews.ts';
import {
  HLS_FILE, isQuality, planPlayback, QUALITIES, readCapabilities, Transcoder, type Playable, type Quality, type Window,
} from './playback.ts';
import { BROWSES, Discover, TYPES, type Browse, type Type } from './discover.ts';
import { POSTER_PATH, proxiedPoster, Radarr, radarrConfigured, type Progress } from './radarr.ts';
import { isInside, SERIES_POSTER_PATH, seriesPosterSource, Sonarr, sonarrConfigured, type SeriesProgress } from './sonarr.ts';
import { createRouter } from './router.ts';
import { Scanner } from './scanner.ts';
import { applyStoredSettings } from './settings.ts';
import { PictureStreams } from './picture.ts';
import { SoundStreams } from './sound.ts';
import { deleteEpisodes, deleteFiles, planDeletion, READ_ONLY, storageReport } from './storage.ts';
import { findMisfiled, moveMisfiled } from './misfiled.ts';
import { needsConversion, readTextSubtitle, toWebVtt } from './subtitles.ts';
import { matchByImdb, unmatchedWhere } from './tmdb.ts';
import { describeAudio, describeTracks } from './tracks.ts';
import type { User } from './users.ts';
import { Matches, type Service } from './matches.ts';
import { OtherLanguages } from './otherLanguages.ts';
import { filesOf, forgetFile, soundsOf, versionOfTrack, type ItemFile, type Sound } from './versions.ts';
import { VERSION } from './version.ts';

/** How long after a player's last request its viewer still counts as watching. */
const WATCHING_MS = 60_000;

export async function createApp(
  db: Db,
  config: Config,
  options: { window?: Window; fetch?: typeof fetch } = {},
) {
  applyStoredSettings(db, config);
  seedLibraries(db, config);
  const library = new Library(db);
  // Direct playback runs no FFmpeg, so the player's requests are what show that someone is watching.
  let watchedAt = 0;
  const watching = () => transcoder.converting || Date.now() - watchedAt < WATCHING_MS;
  const scanner = new Scanner(db, config, options.fetch, watching);
  const subtitles = new SubtitleService(db, config, options.fetch);
  let hardware = await detectHardware(config);
  const transcoder = new Transcoder(config, options.window, () => hardware);
  await transcoder.prepare();
  const downloads = new Downloads(config, () => hardware);
  await downloads.prepare();
  const previews = new Previews(config, () => hardware, watching);
  await previews.prepare();
  const thumbnails = new Thumbnails(config, watching);
  await thumbnails.prepare();
  const images = new Images(config.ffmpeg, config.dataDir);
  await images.prepare();
  await mkdir(join(config.dataDir, 'subtitles'), { recursive: true });
  await subtitles.prepare();

  let scanTimer: NodeJS.Timeout | undefined;
  let started = false;
  const reschedule = () => {
    clearInterval(scanTimer);
    if (!started || !config.scanIntervalMinutes) return;
    scanTimer = setInterval(() => void scanner.scan(), config.scanIntervalMinutes * 60_000);
    scanTimer.unref();
  };

  const activity = new Activity(db);
  const router = createRouter(db, config, (user, req) => activity.seen(user, req));
  const { open, signedIn, adminOnly, routes, isHttps } = router;
  const searches = new RateLimiter(20, 10 * 60_000);
  const { setupCode } = await accountRoutes(router, db, config, () => {
    if (config.tmdbKey) void scanner.scan();
  }, (userId, req) => activity.log(userId, 'signin', deviceName(req)));
  adminRoutes(router, db, config, {
    library, scanner, transcoder, downloads, reschedule,
    hardware: () => hardware,
    redetect: async () => {
      hardware = await detectHardware(config);
    },
  });

  const findItem = (user: User, id: string | undefined): ItemRow => {
    const item = library.item(user.id, Number(id));
    if (!item) throw new HttpError(404, 'That title is no longer in the library.');
    return item;
  };

  const findVideo = (user: User, id: string | undefined) => {
    const item = findItem(user, id);
    if (!item.path) throw new HttpError(400, 'Choose an episode to play.');
    return item as ItemRow & { path: string };
  };

  const playable = (item: ItemRow & { path: string }): Playable => ({
    id: item.id,
    path: item.path,
    duration: item.duration ?? 0,
    videoCodec: item.video_codec ?? '',
    pixelFormat: item.pixel_format,
    height: item.height,
    audio: audioTracks(item),
    hdr: item.hdr === 1,
  });

  const soundStreams = new SoundStreams(config.ffmpeg);
  const pictureStreams = new PictureStreams(config, () => hardware);
  transcoder.others = () => pictureStreams.count;

  /** The audio track a viewer should hear unless they choose another. */
  const preferredAudio = (user: User, sounds: Sound[]) => {
    const wanted = user.preferences.audioLanguage;
    const found = wanted ? sounds.findIndex(({ track }) => languageKey(track.language) === wanted) : -1;
    return found >= 0 ? found : Math.max(0, sounds.findIndex(({ track }) => track.isDefault));
  };

  /** The file, and the audio track in it, that a viewer gets: the chosen one, or what their profile prefers. */
  const chooseSound = (user: User, item: ItemRow & { path: string }, chosen?: unknown) => {
    const files = filesOf(db, item);
    const sounds = soundsOf(files);
    const position = Number.isInteger(chosen) && sounds[chosen as number] ? (chosen as number) : preferredAudio(user, sounds);
    const sound = sounds[position];
    return { sounds, position, file: sound?.file ?? files[0]!, audioIndex: sound?.track.index ?? 0 };
  };

  /** The file each viewer is playing, when it is not the item's own: its subtitles are the ones to list. */
  const playingVersion = new Map<number, { itemId: number; version: number }>();
  const fileOf = (item: ItemRow & { path: string }, version: number): ItemFile | undefined =>
    filesOf(db, item).find((file) => file.version === version);

  // Apps use this to check that an address really is a Cincinnemi server.
  open('GET', /^\/api\/health$/, ({ res }) => {
    // The TV app asks from its own pages, so this one public answer may be read from anywhere.
    res.setHeader('Access-Control-Allow-Origin', '*');
    sendJson(res, 200, { ok: true, app: 'cincinnemi', version: VERSION });
  });

  // ---- Library ----

  const unmatched = () =>
    db.prepare(`SELECT id, kind, title, year FROM items WHERE ${unmatchedWhere} ORDER BY title`).all();

  signedIn('GET', /^\/api\/home$/, ({ res }, user) => {
    const home = library.home(user.id);
    sendJson(res, 200, { ...home, unmatched: user.isAdmin ? unmatched().length : 0 });
    if (!user.preferences.autoplayPreviews) return;
    // Previews for what is on screen are prepared ahead, the large pictures first.
    const shown = [...home.hero, ...home.rows.flatMap((row) => row.items.slice(0, 6))];
    prepareAhead(user, [...new Set(shown.map((card) => card.id))].slice(0, 30)).catch((error: unknown) =>
      console.error('Preparing previews failed:', error),
    );
  });

  /** The file a title's preview is made from: for a show, its first episode. */
  const previewSource = (user: User, id: number): PreviewSource | null => {
    let item = library.item(user.id, id);
    if (item?.kind === 'show') {
      const episodes = library.episodes(user.id, item.id);
      item = episodes.find((episode) => episode.season !== 0) ?? episodes[0];
    }
    if (!item?.path) return null;
    const tracks = audioTracks(item);
    // The preview is shared by everyone, so it speaks the server's language when the file does.
    const wanted = config.tmdbLanguage.slice(0, 2);
    const spoken = tracks.findIndex((track) => languageKey(track.language) === wanted);
    return {
      id: item.id,
      path: item.path,
      signature: item.signature ?? '',
      duration: item.duration ?? 0,
      hdr: item.hdr === 1,
      audio: tracks.length ? Math.max(0, spoken >= 0 ? spoken : tracks.findIndex((track) => track.isDefault)) : null,
    };
  };

  const prepareAhead = async (user: User, ids: number[]) => {
    for (const id of ids) {
      const source = previewSource(user, id);
      if (source) await previews.get(source, false);
    }
  };

  signedIn('GET', /^\/api\/items\/(\d+)\/preview$/, async ({ res, params }, user) => {
    const source = previewSource(user, findItem(user, params[0]).id);
    const state = source ? await previews.get(source, true) : ({ status: 'unavailable' } as const);
    sendJson(res, 200, {
      status: state.status,
      url: state.status === 'ready' ? `/api/previews/${state.key}.mp4` : null,
    });
  });

  signedIn('GET', /^\/api\/previews\/([\w-]+)\.mp4$/, async ({ req, res, params }) => {
    const file = previews.file(params[0]!);
    if (!file) throw new HttpError(404, 'No such preview.');
    // A changed video gets a new address, so the file behind one never changes.
    await sendFile(req, res, file, { 'Cache-Control': 'private, max-age=604800' });
  });

  signedIn('GET', /^\/api\/collections$/, ({ res }, user) => sendJson(res, 200, library.collections(user.id)));

  signedIn('GET', /^\/api\/collections\/(\d+)$/, ({ res, params }, user) => {
    const collection = library.collection(user.id, Number(params[0]));
    if (!collection) throw new HttpError(404, 'That collection is no longer in the library.');
    sendJson(res, 200, collection);
  });

  signedIn('GET', /^\/api\/collections\/(\d+)\/(poster|backdrop)$/, async ({ req, res, url, params }, user) => {
    const kind = params[1] as 'poster' | 'backdrop';
    const path = library.collectionArt(user.id, Number(params[0]), kind);
    if (!path || !contentType(path).startsWith('image/')) throw new HttpError(404, 'No artwork.');
    const width = WIDTHS.find((w) => w === Number(url.searchParams.get('w'))) ?? WIDTHS[1];
    const file = kind === 'backdrop' ? await images.sized(path, width) : path;
    await sendFile(req, res, file, { 'Cache-Control': 'private, max-age=604800' });
  });

  signedIn('GET', /^\/api\/surprise$/, ({ res }, user) => {
    const card = library.surprise(user.id);
    if (!card) throw new HttpError(404, 'Your library is empty');
    sendJson(res, 200, card);
  });

  adminOnly('GET', /^\/api\/unmatched$/, ({ res }) => sendJson(res, 200, unmatched()));

  adminOnly('POST', /^\/api\/items\/(\d+)\/match$/, async ({ req, res, params }, user) => {
    const item = findItem(user, params[0]);
    if (item.kind === 'episode') throw new HttpError(400, 'Fix the match on the show itself.');
    const { imdbId } = await readJson(req);
    const id = typeof imdbId === 'string' ? findImdbId(imdbId) : null;
    if (!id) throw new HttpError(400, 'Paste an IMDb ID like tt0099785, or the address of the IMDb page.');
    await matchByImdb(db, config, item.id, id, options.fetch);
    sendJson(res, 200, { ok: true });
  });
  signedIn('GET', /^\/api\/movies$/, ({ res }, user) => sendJson(res, 200, library.list(user.id, 'movie')));
  signedIn('GET', /^\/api\/shows$/, ({ res }, user) => sendJson(res, 200, library.list(user.id, 'show')));

  signedIn('GET', /^\/api\/my-list$/, ({ res }, user) => sendJson(res, 200, library.myList(user.id)));

  const listable = (user: User, id: string | undefined) => {
    const item = findItem(user, id);
    if (item.kind === 'episode') throw new HttpError(400, 'Choose the show itself.');
    return item;
  };

  signedIn('POST', /^\/api\/items\/(\d+)\/list$/, async ({ req, res, params }, user) => {
    const { listed } = await readJson(req);
    if (typeof listed !== 'boolean') throw new HttpError(400, 'Say whether it belongs in your list.');
    const item = listable(user, params[0]);
    library.setListed(user.id, item.id, listed);
    if (listed) activity.log(user.id, 'listed', item.title, 60_000);
    sendJson(res, 200, { ok: true });
  });

  signedIn('POST', /^\/api\/items\/(\d+)\/reaction$/, async ({ req, res, params }, user) => {
    const { value } = await readJson(req);
    if (value !== -1 && value !== 0 && value !== 1) throw new HttpError(400, 'Invalid rating.');
    const item = listable(user, params[0]);
    library.setReaction(user.id, item.id, value);
    if (value) activity.log(user.id, value > 0 ? 'liked' : 'disliked', item.title, 60_000);
    sendJson(res, 200, { ok: true });
  });

  signedIn('GET', /^\/api\/search$/, ({ res, url }, user) => {
    const text = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
    // Searching happens while typing, so only the last of a quick run is kept.
    if (text.length > 1) activity.log(user.id, 'search', text, 20_000, true);
    sendJson(res, 200, text ? library.search(user.id, text) : []);
  });

  // ---- Radarr: request a movie, and it appears in the library once downloaded ----

  const radarr = new Radarr(config, options.fetch);
  const sonarr = new Sonarr(config, options.fetch);
  const services = () => ({ radarr: radarrConfigured(config) ? radarr : null, sonarr: sonarrConfigured(config) ? sonarr : null });
  const matches = new Matches(db, services);
  const DAY = 24 * 60 * 60_000;
  let seenDownloads = -1;
  /** When each finished download last made a scan, so one that never matches is not scanned forever. */
  const scannedFor = new Map<number, number>();
  const watchRadarr = async () => {
    if (!radarrConfigured(config)) return;
    try {
      const waiting = (
        db
          .prepare(
            'SELECT r.tmdb_id AS id, r.last_search AS lastSearch, r.requested_at AS requestedAt FROM radarr_requests r WHERE r.done_at IS NULL',
          )
          .all() as { id: number; lastSearch: number | null; requestedAt: number }[]
      );
      let scan = false;
      if (waiting.length) {
        const progress = await radarr.progress();
        for (const { id, lastSearch, requestedAt } of waiting) {
          const state = progress.get(id)?.state;
          if (state === 'searching') {
            // Nothing found yet: Radarr is asked again once a day until it finds a download.
            if (Date.now() - (lastSearch ?? requestedAt) > DAY) {
              db.prepare('UPDATE radarr_requests SET last_search = ? WHERE tmdb_id = ?').run(Date.now(), id);
              await radarr.search(id).catch(() => undefined);
              matches.forget('radarr', id);
            }
            continue;
          }
          if (state !== 'downloaded') continue;
          // Delivered: the request is finished. Radarr stops watching the movie, so deleting the file
          // later does not make it download again.
          if (inLibrary(id)) {
            db.prepare('UPDATE radarr_requests SET done_at = ? WHERE tmdb_id = ? AND done_at IS NULL').run(Date.now(), id);
            await radarr.setMonitored(id, false).catch(() => undefined);
            scannedFor.delete(id);
            continue;
          }
          // A movie Radarr has finished is looked for in the libraries now, and again every ten minutes.
          if (Date.now() - (scannedFor.get(id) ?? 0) > 10 * 60_000) {
            scannedFor.set(id, Date.now());
            scan = true;
          }
        }
      }
      const count = await radarr.downloaded();
      // Movies added in Radarr itself count too.
      if (seenDownloads >= 0 && count !== seenDownloads) scan = true;
      seenDownloads = count;
      if (scan) void scanner.scan();
    } catch {
      /* Radarr may be down; try again next time. */
    }
  };
  let radarrTimer: NodeJS.Timeout | undefined;

  /** Finds out what there is for requests that Radarr or Sonarr could not fill. */
  const watchMatches = async () => {
    const open = (sql: string) => (db.prepare(sql).all() as { id: number }[]).map((r) => r.id);
    await matches
      .tick({
        radarr: open('SELECT tmdb_id AS id FROM radarr_requests WHERE done_at IS NULL ORDER BY requested_at DESC'),
        sonarr: open('SELECT tvdb_id AS id FROM sonarr_requests ORDER BY requested_at DESC'),
      })
      .catch(() => {
        /* Radarr or Sonarr may be down; try again next time. */
      });
  };
  let matchTimer: NodeJS.Timeout | undefined;

  /** What a tile says about something that was asked for, and whether this person can take it back. */
  const requestOf = (user: User, service: Service, id: number) => {
    const row = db
      .prepare(service === 'radarr' ? 'SELECT user_id FROM radarr_requests WHERE tmdb_id = ?' : 'SELECT user_id FROM sonarr_requests WHERE tvdb_id = ?')
      .get(id) as { user_id: number | null } | undefined;
    return {
      id,
      // An administrator can also take back a movie that was added in Radarr itself.
      canCancel: row ? user.isAdmin || row.user_id === user.id : user.isAdmin && service === 'radarr',
      matches: matches.summary(service, id),
    };
  };

  signedIn('GET', /^\/api\/radarr\/search$/, async ({ res, url }, user) => {
    if (!radarrConfigured(config)) return sendJson(res, 200, { enabled: false, languages: [], movies: [] });
    const text = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
    if (!text) return sendJson(res, 200, { enabled: true, languages: Object.keys(config.radarrLanguages), movies: [] });
    if (!searches.allow(`radarr|${user.id}`)) throw new HttpError(429, 'Too many searches. Try again in a few minutes.');
    const have = new Set(
      (db.prepare("SELECT tmdb_id FROM items WHERE kind = 'movie' AND tmdb_id IS NOT NULL").all() as { tmdb_id: number }[])
        .map((r) => r.tmdb_id),
    );
    const movies = (await radarr.lookup(text)).map((m) => ({
      ...m, inLibrary: have.has(m.tmdbId),
      request: m.requested && !m.downloaded ? requestOf(user, 'radarr', m.tmdbId) : null,
    }));
    sendJson(res, 200, { enabled: true, languages: Object.keys(config.radarrLanguages), movies });
  });

  const discover = new Discover(db, config, options.fetch);
  const discovering = new RateLimiter(120, 10 * 60_000);

  signedIn('GET', /^\/api\/discover$/, async ({ res, url }, user) => {
    // Movies need Radarr and TV shows need Sonarr; whichever is set up can be browsed.
    const types = [
      ...(radarrConfigured(config) ? ['movie'] : []),
      ...(sonarrConfigured(config) ? ['tv'] : []),
      ...(radarrConfigured(config) && sonarrConfigured(config) ? ['all'] : []),
    ] as Type[];
    if (!types.length) throw new HttpError(400, 'Radarr is not set up. Ask an administrator.');
    if (!discovering.allow(`discover|${user.id}`)) throw new HttpError(429, 'Too many searches. Try again in a few minutes.');
    const number = (name: string, min: number, max: number) => {
      const value = Number(url.searchParams.get(name));
      return Number.isInteger(value) && value >= min && value <= max ? value : undefined;
    };
    const browse = url.searchParams.get('browse') as Browse;
    const original = url.searchParams.get('original') ?? '';
    const asked = url.searchParams.get('type') as Type;
    // Without a say, an older app gets movies; a server with only Sonarr gets series.
    const type = TYPES.includes(asked) && types.includes(asked) ? asked : types[0]!;
    const { movies, more } = await discover.find(user.id, {
      type,
      browse: BROWSES.includes(browse) ? browse : 'recommended',
      genre: number('genre', 1, 100_000),
      yearFrom: number('from', 1888, 2100),
      yearTo: number('to', 1888, 2100),
      original: LANGUAGE_CODES.includes(original) ? original : undefined,
      market: LANGUAGE_CODES.includes(url.searchParams.get('market') ?? '') ? url.searchParams.get('market')! : undefined,
      page: number('page', 1, 20) ?? 1,
    });
    sendJson(res, 200, {
      types, type, genres: await discover.genres(type), more,
      movies: movies.map((m) => {
        const id = !m.requested ? undefined : m.series
          ? (db.prepare('SELECT tvdb_id AS id FROM sonarr_requests WHERE tmdb_id = ?').get(m.tmdbId) as { id: number } | undefined)?.id
          : m.tmdbId;
        return { ...m, request: id ? requestOf(user, m.series ? 'sonarr' : 'radarr', id) : null };
      }),
      languages: Object.keys(config.radarrLanguages),
      seriesLanguages: Object.keys(config.sonarrLanguages),
    });
  });

  /** A movie's page before it is in the library. */
  signedIn('GET', /^\/api\/discover\/movie\/(\d+)$/, async ({ res, params }, user) => {
    if (!radarrConfigured(config)) throw new HttpError(400, 'Radarr is not set up. Ask an administrator.');
    if (!discovering.allow(`discover|${user.id}`)) throw new HttpError(429, 'Too many searches. Try again in a few minutes.');
    const tmdbId = Number(params[0]);
    const movie = config.tmdbKey
      ? await discover.details(tmdbId, user.preferences.appLanguage || config.tmdbLanguage)
      : await radarr.details(tmdbId);
    sendJson(res, 200, { ...movie, languages: Object.keys(config.radarrLanguages) });
  });

  /** The library's copy of a requested movie: by its TMDB number, or by the file Radarr names. */
  const libraryCopy = (tmdbId: number, file?: string): number | null => {
    const known = db.prepare("SELECT id FROM items WHERE kind = 'movie' AND tmdb_id = ? LIMIT 1").get(tmdbId) as
      | { id: number }
      | undefined;
    if (known) return known.id;
    // Radarr may see the disk under another path, so only the folder and file name are compared.
    const parts = file?.split(/[\\/]/).filter(Boolean) ?? [];
    if (parts.length < 2) return null;
    const end = `/${parts.slice(-2).join('/')}`;
    const found = db
      // A Windows server stores its paths with backslashes.
      .prepare("SELECT id FROM items WHERE kind = 'movie' AND substr(replace(path, char(92), '/'), -length(?)) = ? LIMIT 1")
      .get(end, end) as { id: number } | undefined;
    return found?.id ?? null;
  };

  /** While nothing is being downloaded: what else there is, or that a choice is about to start. */
  const lookedFor = (service: Service, id: number, state: string | undefined) =>
    state === 'searching' ? { starting: matches.starting(service, id), matches: matches.summary(service, id) } : {};

  /** Asked every few seconds while a movie's page is open. */
  signedIn('GET', /^\/api\/discover\/movie\/(\d+)\/status$/, async ({ res, params }, user) => {
    if (!radarrConfigured(config)) throw new HttpError(400, 'Radarr is not set up. Ask an administrator.');
    const tmdbId = Number(params[0]);
    const row = db.prepare('SELECT done_at FROM radarr_requests WHERE tmdb_id = ?').get(tmdbId) as
      | { done_at: number | null }
      | undefined;
    let itemId = libraryCopy(tmdbId);
    let progress: Progress | null = null;
    let problem: string | null = null;
    if (!itemId) {
      try {
        progress = (await radarr.progress()).get(tmdbId) ?? null;
      } catch (error) {
        problem = error instanceof HttpError ? error.message : 'Radarr cannot be reached.';
      }
      // Radarr has it but does not look for it, for example after its file was deleted: it can be asked for.
      if (progress?.idle && (!row || row.done_at) && !matches.starting('radarr', tmdbId)) progress = null;
      if (progress?.state === 'searching') matches.opened('radarr', tmdbId);
      if (progress?.state === 'downloaded') {
        itemId = libraryCopy(tmdbId, progress.file);
        // Read it into the library now instead of waiting for the next look.
        if (!itemId) void watchRadarr();
      }
    }
    sendJson(res, 200, {
      itemId,
      problem,
      progress: progress && {
        state: progress.state, percent: progress.percent, timeLeft: progress.timeLeft,
        message: progress.message, folder: progress.folder,
        ...lookedFor('radarr', tmdbId, progress.state),
      },
      canCancel: requestOf(user, 'radarr', tmdbId).canCancel,
    });
  });

  const posters = new Map<string, Buffer>();
  signedIn('GET', /^\/api\/radarr\/poster$/, async ({ res, url }) => {
    const path = url.searchParams.get('p') ?? '';
    if (!POSTER_PATH.test(path)) throw new HttpError(400, 'Not a poster.');
    const width = ['500', '1280'].find((w) => w === url.searchParams.get('w')) ?? '342';
    const cached = `${width}${path}`;
    let body = posters.get(cached);
    if (!body) {
      let answer: Response;
      try {
        answer = await (options.fetch ?? fetch)(`https://image.tmdb.org/t/p/w${width}${path}`, { signal: AbortSignal.timeout(10_000) });
      } catch {
        throw new HttpError(502, 'The poster cannot be loaded.');
      }
      if (!answer.ok) throw new HttpError(404, 'No such poster.');
      body = Buffer.from(await answer.arrayBuffer());
      if (posters.size >= 200) posters.delete(posters.keys().next().value!);
      posters.set(cached, body);
    }
    res.writeHead(200, {
      'Content-Type': path.endsWith('.png') ? 'image/png' : 'image/jpeg',
      'Content-Length': body.length,
      'Cache-Control': 'private, max-age=604800',
    });
    res.end(body);
  });

  adminOnly('GET', /^\/api\/radarr\/options$/, async ({ res }) => {
    const version = await radarr.test();
    sendJson(res, 200, { version, ...(await radarr.options()) });
  });

  signedIn('GET', /^\/api\/radarr\/requests$/, async ({ res }, user) => {
    if (!radarrConfigured(config)) return sendJson(res, 200, { enabled: false, requests: [] });
    const rows = db
      .prepare(
        `SELECT r.tmdb_id, r.title, r.year, r.poster, r.requested_at, r.language, r.done_at, COALESCE(u.display_name, u.username) AS asked_by,
                (SELECT id FROM items WHERE kind = 'movie' AND tmdb_id = r.tmdb_id LIMIT 1) AS item_id
         FROM radarr_requests r LEFT JOIN users u ON u.id = r.user_id
         WHERE (? = 1 OR r.user_id = ?) ORDER BY r.requested_at DESC`,
      )
      .all(user.isAdmin ? 1 : 0, user.id) as {
        tmdb_id: number; title: string; year: number | null; poster: string | null;
        requested_at: number; language: string | null; done_at: number | null; asked_by: string | null; item_id: number | null;
      }[];
    let progress = new Map<number, Awaited<ReturnType<typeof radarr.progress>> extends Map<number, infer P> ? P : never>();
    let problem: string | null = null;
    try {
      progress = await radarr.progress();
    } catch (error) {
      problem = error instanceof HttpError ? error.message : 'Radarr cannot be reached.';
    }
    if ([...progress.values()].some((p) => p.state === 'downloaded') && rows.some((r) => !r.item_id && !r.done_at)) void watchRadarr();
    sendJson(res, 200, {
      enabled: true,
      problem,
      requests: rows.map((r) => ({
        tmdbId: r.tmdb_id, title: r.title, year: r.year,
        // Requests saved by an earlier version hold the address on TMDB's server.
        poster: r.poster?.startsWith('/api/') ? r.poster : proxiedPoster(r.poster ?? undefined),
        requestedAt: r.requested_at, language: r.language,
        by: r.asked_by, itemId: r.item_id,
        progress: r.item_id ? { state: 'ready' } : r.done_at ? { state: 'done' } : progress.has(r.tmdb_id)
          ? { ...progress.get(r.tmdb_id), ...lookedFor('radarr', r.tmdb_id, progress.get(r.tmdb_id)?.state) }
          : problem ? null : { state: 'removed' },
        // Downloaded, but not found by the scans: it may be in a folder that is not a library here.
        warning:
          !r.item_id && !r.done_at && progress.get(r.tmdb_id)?.state === 'downloaded'
            ? `Radarr saved it in ${progress.get(r.tmdb_id)?.folder ?? 'its folder'}. If it does not appear soon, make sure that folder is inside one of your movie libraries.`
            : null,
      })),
    });
  });

  /** A request its owner made, or any request for an administrator. */
  const ownRequest = (user: User, id: string | undefined) => {
    const row = db.prepare('SELECT tmdb_id, user_id, language, title FROM radarr_requests WHERE tmdb_id = ?').get(Number(id)) as
      | { tmdb_id: number; user_id: number | null; language: string | null; title: string }
      | undefined;
    if (!row) throw new HttpError(404, 'That request no longer exists.');
    if (!user.isAdmin && row.user_id !== user.id) throw new HttpError(403, 'Only the person who asked can change a request.');
    return row;
  };
  /** The same, but an administrator may also act on a movie that was added in Radarr itself. */
  const asked = (user: User, id: number) =>
    user.isAdmin && !db.prepare('SELECT 1 FROM radarr_requests WHERE tmdb_id = ?').get(id) ? null : ownRequest(user, String(id));
  const inLibrary = (tmdbId: number) =>
    Boolean(db.prepare("SELECT 1 FROM items WHERE kind = 'movie' AND tmdb_id = ?").get(tmdbId));

  signedIn('DELETE', /^\/api\/radarr\/requests\/(\d+)$/, async ({ res, params }, user) => {
    const id = Number(params[0]);
    const row = asked(user, id);
    if (inLibrary(id)) throw new HttpError(400, 'That movie is already in the library.');
    const title = await radarr.cancel(id, !row);
    if (!row && title === null) throw new HttpError(404, 'That request no longer exists.');
    activity.log(user.id, 'cancel', row?.title ?? title ?? '');
    db.prepare('DELETE FROM radarr_requests WHERE tmdb_id = ?').run(id);
    matches.forget('radarr', id);
    sendJson(res, 200, { ok: true });
  });

  /** Asks Radarr to look again, or adds the movie again if it was taken out of Radarr. */
  signedIn('POST', /^\/api\/radarr\/requests\/(\d+)\/retry$/, async ({ res, params }, user) => {
    const row = ownRequest(user, params[0]);
    if (!searches.allow(`radarr-add|${user.id}`)) throw new HttpError(429, 'Too many requests. Try again in a few minutes.');
    await radarr.add(row.tmdb_id, row.language && row.language in config.radarrLanguages ? row.language : undefined);
    db.prepare('UPDATE radarr_requests SET done_at = NULL, last_search = ? WHERE tmdb_id = ?').run(Date.now(), row.tmdb_id);
    matches.forget('radarr', row.tmdb_id);
    void watchRadarr();
    sendJson(res, 200, { ok: true });
  });

  signedIn('POST', /^\/api\/radarr\/add$/, async ({ req, res }, user) => {
    const body = await readJson(req);
    const { tmdbId } = body;
    const wanted = typeof body.language === 'string' && body.language in config.radarrLanguages ? body.language : undefined;
    if (body.language !== undefined && body.language !== '' && !wanted) throw new HttpError(400, 'That language is not offered.');
    if (!Number.isInteger(tmdbId) || (tmdbId as number) <= 0) throw new HttpError(400, 'Choose a movie.');
    if (!searches.allow(`radarr-add|${user.id}`)) throw new HttpError(429, 'Too many requests. Try again in a few minutes.');
    await radarr.add(tmdbId as number, wanted);
    const { title, year, poster } = body as { title?: unknown; year?: unknown; poster?: unknown };
    db.prepare(
      'INSERT OR IGNORE INTO radarr_requests (tmdb_id, title, year, poster, user_id, requested_at, language) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(
      tmdbId as number, String(title ?? '').slice(0, 200) || `#${tmdbId}`,
      Number.isInteger(year) ? (year as number) : null,
      typeof poster === 'string' && /^\/api\/radarr\/poster\?p=%2F[\w.-]+$/.test(poster) ? poster : null,
      user.id, Date.now(), wanted ?? null,
    );
    activity.log(user.id, 'request', String(title ?? '').slice(0, 200) || `#${tmdbId}`);
    // Asking for a movie again, for example after deleting it, starts a new request.
    db.prepare('UPDATE radarr_requests SET done_at = NULL, last_search = ? WHERE tmdb_id = ?').run(Date.now(), tmdbId as number);
    matches.forget('radarr', tmdbId as number);
    void watchRadarr();
    sendJson(res, 200, { ok: true });
  });

  // ---- Sonarr: request a series, and its episodes appear in the library as they download ----

  let seenEpisodes = -1;
  const watchSonarr = async () => {
    if (!sonarrConfigured(config)) return;
    try {
      const count = await sonarr.downloaded();
      // Any new episode, requested here or added in Sonarr itself, is read into the library.
      if (seenEpisodes >= 0 && count !== seenEpisodes) void scanner.scan();
      seenEpisodes = count;
    } catch {
      /* Sonarr may be down; try again next time. */
    }
  };
  let sonarrTimer: NodeJS.Timeout | undefined;
  const libraryFolders = () => {
    const rows = db.prepare('SELECT kind, path FROM libraries').all() as { kind: string; path: string }[];
    return {
      movies: rows.filter((r) => r.kind === 'movies').map((r) => r.path),
      shows: rows.filter((r) => r.kind !== 'movies').map((r) => r.path),
    };
  };

  /** The library's copy of a series: by its TMDB or IMDb number, or else by its name and year. */
  const libraryShow = (show: { tmdbId: number | null; imdbId: string | null; title: string; year: number | null }) =>
    (
      db
        .prepare(
          `SELECT id FROM items WHERE kind = 'show'
             AND (tmdb_id = ? OR imdb_id = ? OR (fold(title) = fold(?) AND (year IS NULL OR year = ?)))
           LIMIT 1`,
        )
        .get(show.tmdbId, show.imdbId, show.title, show.year) as { id: number } | undefined
    )?.id ?? null;

  signedIn('GET', /^\/api\/sonarr\/search$/, async ({ res, url }, user) => {
    const languages = Object.keys(config.sonarrLanguages);
    if (!sonarrConfigured(config)) return sendJson(res, 200, { enabled: false, languages: [], series: [] });
    const text = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
    if (!text) return sendJson(res, 200, { enabled: true, languages, series: [] });
    // Counted apart from Radarr's, as one search asks both.
    if (!searches.allow(`sonarr|${user.id}`)) throw new HttpError(429, 'Too many searches. Try again in a few minutes.');
    const series = (await sonarr.lookup(text)).map((s) => ({
      ...s, inLibrary: libraryShow(s) !== null, request: s.requested ? requestOf(user, 'sonarr', s.tvdbId) : null,
    }));
    sendJson(res, 200, { enabled: true, languages, series });
  });

  const seriesPosters = new Map<string, Buffer>();
  signedIn('GET', /^\/api\/sonarr\/poster$/, async ({ res, url }) => {
    const path = url.searchParams.get('p') ?? '';
    if (!SERIES_POSTER_PATH.test(path)) throw new HttpError(400, 'Not a poster.');
    let body = seriesPosters.get(path);
    if (!body) {
      let answer: Response;
      try {
        answer = await (options.fetch ?? fetch)(seriesPosterSource(path), { signal: AbortSignal.timeout(10_000) });
      } catch {
        throw new HttpError(502, 'The poster cannot be loaded.');
      }
      if (!answer.ok) throw new HttpError(404, 'No such poster.');
      body = Buffer.from(await answer.arrayBuffer());
      if (seriesPosters.size >= 100) seriesPosters.delete(seriesPosters.keys().next().value!);
      seriesPosters.set(path, body);
    }
    res.writeHead(200, {
      'Content-Type': path.endsWith('.png') ? 'image/png' : 'image/jpeg',
      'Content-Length': body.length,
      'Cache-Control': 'private, max-age=604800',
    });
    res.end(body);
  });

  adminOnly('GET', /^\/api\/sonarr\/options$/, async ({ res }) => {
    const version = await sonarr.test();
    sendJson(res, 200, { version, ...(await sonarr.options()) });
  });

  signedIn('GET', /^\/api\/sonarr\/requests$/, async ({ res }, user) => {
    if (!sonarrConfigured(config)) return sendJson(res, 200, { enabled: false, requests: [] });
    const rows = db
      .prepare(
        `SELECT r.tvdb_id, r.tmdb_id, r.imdb_id, r.title, r.year, r.poster, r.requested_at, r.language,
                COALESCE(u.display_name, u.username) AS asked_by
         FROM sonarr_requests r LEFT JOIN users u ON u.id = r.user_id
         WHERE (? = 1 OR r.user_id = ?) ORDER BY r.requested_at DESC`,
      )
      .all(user.isAdmin ? 1 : 0, user.id) as {
        tvdb_id: number; tmdb_id: number | null; imdb_id: string | null; title: string; year: number | null;
        poster: string | null; requested_at: number; language: string | null; asked_by: string | null;
      }[];
    const libraries = libraryFolders();
    let progress = new Map<number, SeriesProgress>();
    let problem: string | null = null;
    try {
      progress = await sonarr.progress();
    } catch (error) {
      problem = error instanceof HttpError ? error.message : 'Sonarr cannot be reached.';
    }
    sendJson(res, 200, {
      enabled: true,
      problem,
      requests: rows.map((r) => {
        const itemId = libraryShow({ tmdbId: r.tmdb_id, imdbId: r.imdb_id, title: r.title, year: r.year });
        const now = progress.get(r.tvdb_id);
        // A series is ready once every episode that has aired is here.
        const state = now?.state === 'downloaded' && itemId ? 'ready' : now?.state;
        return {
          tvdbId: r.tvdb_id, year: r.year, poster: r.poster,
          title: r.title.replace(/\s*\((\d{4})\)$/, (all, y: string) => (Number(y) === r.year ? '' : all)) || r.title,
          requestedAt: r.requested_at, language: r.language, by: r.asked_by, itemId,
          progress: now
            ? { state, percent: now.percent, timeLeft: now.timeLeft, message: now.message, have: now.have, total: now.total, ...lookedFor('sonarr', r.tvdb_id, state) }
            : problem ? null : { state: 'removed' },
          warning:
            now?.folder && isInside(now.folder, libraries.movies)
              ? `Sonarr saved it in ${now.folder}, which is inside a movie library here, so its episodes are read as movies. Move the series to a TV show folder in Sonarr (Edit series, Root folder), or choose another folder under Settings, Server.`
              : !itemId && now && now.have > 0
                ? `Sonarr saved it in ${now.folder ?? 'its folder'}. If it does not appear soon, make sure that folder is inside one of your TV show libraries.`
                : null,
        };
      }),
    });
  });

  /** A series request its owner made, or any for an administrator. */
  const ownSeries = (user: User, id: string | undefined) => {
    const row = db.prepare('SELECT tvdb_id, user_id, language, title FROM sonarr_requests WHERE tvdb_id = ?').get(Number(id)) as
      | { tvdb_id: number; user_id: number | null; language: string | null; title: string }
      | undefined;
    if (!row) throw new HttpError(404, 'That request no longer exists.');
    if (!user.isAdmin && row.user_id !== user.id) throw new HttpError(403, 'Only the person who asked can change a request.');
    return row;
  };

  signedIn('DELETE', /^\/api\/sonarr\/requests\/(\d+)$/, async ({ res, params }, user) => {
    const row = ownSeries(user, params[0]);
    await sonarr.remove(row.tvdb_id);
    activity.log(user.id, 'cancel', row.title);
    db.prepare('DELETE FROM sonarr_requests WHERE tvdb_id = ?').run(row.tvdb_id);
    matches.forget('sonarr', row.tvdb_id);
    sendJson(res, 200, { ok: true });
  });

  /** Asks Sonarr to look again, or adds the series again if it was taken out of Sonarr. */
  signedIn('POST', /^\/api\/sonarr\/requests\/(\d+)\/retry$/, async ({ res, params }, user) => {
    const row = ownSeries(user, params[0]);
    if (!searches.allow(`sonarr-add|${user.id}`)) throw new HttpError(429, 'Too many requests. Try again in a few minutes.');
    await sonarr.add(row.tvdb_id, row.language && row.language in config.sonarrLanguages ? row.language : undefined, libraryFolders());
    matches.forget('sonarr', row.tvdb_id);
    void watchSonarr();
    sendJson(res, 200, { ok: true });
  });

  signedIn('POST', /^\/api\/sonarr\/add$/, async ({ req, res }, user) => {
    const body = await readJson(req);
    // A series found by browsing is known by its TMDB number only.
    const tvdbId =
      Number.isInteger(body.tmdbId) && body.tvdbId === undefined && (body.tmdbId as number) > 0
        ? await discover.tvdbId(body.tmdbId as number)
        : body.tvdbId;
    const wanted = typeof body.language === 'string' && body.language in config.sonarrLanguages ? body.language : undefined;
    if (body.language !== undefined && body.language !== '' && !wanted) throw new HttpError(400, 'That language is not offered.');
    if (!Number.isInteger(tvdbId) || (tvdbId as number) <= 0) throw new HttpError(400, 'Choose a series.');
    if (!searches.allow(`sonarr-add|${user.id}`)) throw new HttpError(429, 'Too many requests. Try again in a few minutes.');
    // What is saved comes from Sonarr, not from the browser.
    const series = await sonarr.add(tvdbId as number, wanted, libraryFolders());
    db.prepare(
      `INSERT OR IGNORE INTO sonarr_requests (tvdb_id, tmdb_id, imdb_id, title, year, poster, language, user_id, requested_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      series.tvdbId, series.tmdbId ?? (Number.isInteger(body.tmdbId) ? (body.tmdbId as number) : null), series.imdbId, series.title, series.year, series.poster,
      wanted ?? null, user.id, Date.now(),
    );
    activity.log(user.id, 'request', series.title);
    matches.forget('sonarr', series.tvdbId);
    void watchSonarr();
    sendJson(res, 200, { ok: true, id: series.tvdbId });
  });

  // ---- Choosing something else when there is no exact match ----

  const matchTarget = (user: User, params: (string | undefined)[], season: unknown) => {
    const service = params[0] as Service;
    const id = Number(params[1]);
    if (service === 'radarr') {
      asked(user, id);
      return { service, id, season: null };
    }
    ownSeries(user, params[1]);
    const number = season === null || season === undefined || season === '' ? null : Number(season);
    if (number !== null && (!Number.isInteger(number) || number < 0)) throw new HttpError(400, 'Choose a season.');
    return { service, id, season: number };
  };

  /** What can be downloaded for a request. A series without a season answers with the seasons that miss episodes. */
  signedIn('GET', /^\/api\/(radarr|sonarr)\/requests\/(\d+)\/matches$/, async ({ res, params, url }, user) => {
    const { service, id, season } = matchTarget(user, params, url.searchParams.get('season'));
    if (service === 'sonarr' && season === null) return sendJson(res, 200, { seasons: await matches.seasons(id), matches: [] });
    if (!searches.allow(`matches|${user.id}`)) throw new HttpError(429, 'Too many searches. Try again in a few minutes.');
    const found = await matches.list(service, id, season);
    sendJson(res, 200, {
      matches: found.map(({ guid: _guid, indexerId: _indexer, adminOnly, ...m }) => ({ ...m, blocked: adminOnly && !user.isAdmin })),
    });
  });

  signedIn('POST', /^\/api\/(radarr|sonarr)\/requests\/(\d+)\/matches$/, async ({ req, res, params }, user) => {
    const body = await readJson(req);
    const { service, id, season } = matchTarget(user, params, body.season);
    if (typeof body.key !== 'string') throw new HttpError(400, 'Choose a download.');
    await matches.choose(service, id, season, body.key, user.isAdmin);
    sendJson(res, 200, { ok: true });
  });

  // ---- Other languages: a second file of a title, next to the one that is here ----

  const languages = new OtherLanguages(
    db, scanner, discover,
    services,
    libraryFolders,
  );
  let languageTimer: NodeJS.Timeout | undefined;
  let following = false;
  const watchLanguages = async () => {
    if (following) return;
    following = true;
    await languages.tick().catch((error: unknown) => console.error('Following language downloads failed:', error));
    following = false;
  };
  const seasonOf = (item: ItemRow, value: unknown): number | null => {
    if (item.kind !== 'show') return null;
    const season = Number(value);
    if (value === null || value === undefined || !Number.isInteger(season) || season < 0) throw new HttpError(400, 'Choose a season.');
    return season;
  };

  /** What is spoken in a title now, and which languages are on their way. */
  signedIn('GET', /^\/api\/items\/(\d+)\/languages$/, async ({ res, url, params }, user) => {
    const item = findItem(user, params[0]);
    const season = seasonOf(item, url.searchParams.get('season'));
    sendJson(res, 200, {
      enabled: languages.available(item),
      spoken: languages.spoken(item, season),
      requests: languages.available(item) ? await languages.progress(user, item, season) : [],
    });
  });

  signedIn('POST', /^\/api\/items\/(\d+)\/languages\/check$/, async ({ req, res, params }, user) => {
    const item = findItem(user, params[0]);
    const { season } = await readJson(req);
    if (!searches.allow(`languages|${user.id}`)) throw new HttpError(429, 'Too many searches. Try again in a few minutes.');
    sendJson(res, 200, { offers: await languages.check(item, seasonOf(item, season)) });
  });

  signedIn('POST', /^\/api\/items\/(\d+)\/languages$/, async ({ req, res, params }, user) => {
    const item = findItem(user, params[0]);
    const { season, language } = await readJson(req);
    if (typeof language !== 'string' || !LANGUAGE_CODES.includes(language)) throw new HttpError(400, 'Choose one of the listed languages.');
    await languages.download(user, item, seasonOf(item, season), language);
    activity.log(user.id, 'request', `${item.title} (${language.toUpperCase()})`);
    sendJson(res, 200, { ok: true });
  });

  signedIn('DELETE', /^\/api\/items\/(\d+)\/languages\/(\d+)$/, async ({ res, params }, user) => {
    const item = findItem(user, params[0]);
    await languages.cancel(user, item, Number(params[1]));
    activity.log(user.id, 'cancel', item.title);
    sendJson(res, 200, { ok: true });
  });

  signedIn('GET', /^\/api\/items\/(\d+)$/, ({ res, params }, user) => {
    const item = findItem(user, params[0]);
    const people = JSON.parse(item.people ?? '{}') as { cast?: string[]; directors?: string[] };
    const extras = {
      cast: people.cast ?? [],
      directors: people.directors ?? [],
      similar: item.kind === 'episode' ? [] : library.similar(user.id, item),
    };
    if (item.kind !== 'show') {
      sendJson(res, 200, {
        ...toCard(item),
        ...extras,
        videoCodec: item.video_codec,
        audio: describeAudio(
          item.path ? soundsOf(filesOf(db, item as ItemRow & { path: string })).map(({ track }) => track) : [],
          user.preferences.appLanguage || 'en',
        ).map(({ language, title, codec, channels }) => ({ language, title, codec, channels })),
        subtitles: subtitleChoices(user, item).subtitles.map((t) => t.name),
      });
      return;
    }
    const next = library.upNext(user.id, item.id);
    sendJson(res, 200, {
      ...toCard(item),
      ...extras,
      episodes: library.episodes(user.id, item.id).map(toCard),
      seasons: library.seasons(user.id, item.id),
      upNext: next ? toCard(next) : null,
    });
  });

  signedIn('POST', /^\/api\/items\/(\d+)\/watched$/, async ({ req, res, params }, user) => {
    const { watched } = await readJson(req);
    if (typeof watched !== 'boolean') throw new HttpError(400, 'Say whether it was watched.');
    library.setWatched(user.id, findItem(user, params[0]).id, watched);
    sendJson(res, 200, { ok: true });
  });

  signedIn('POST', /^\/api\/items\/(\d+)\/hide$/, ({ res, params }, user) => {
    library.hideFromContinue(user.id, findItem(user, params[0]));
    sendJson(res, 200, { ok: true });
  });

  signedIn('GET', /^\/api\/images\/(\d+)\/season-(\d+)$/, async ({ req, res, params }, user) => {
    const path = library.seasonPoster(user.id, Number(params[0]), Number(params[1]));
    if (!path || !contentType(path).startsWith('image/')) throw new HttpError(404, 'No artwork.');
    await sendFile(req, res, path, { 'Cache-Control': 'private, max-age=604800' });
  });

  signedIn('GET', /^\/api\/images\/(\d+)\/(poster|backdrop|logo)$/, async ({ req, res, url, params }, user) => {
    const item = findItem(user, params[0]);
    const path = {
      poster: item.poster ?? item.show_poster,
      backdrop: item.backdrop ?? item.show_backdrop,
      logo: item.logo,
    }[params[1] as 'poster' | 'backdrop' | 'logo'];
    if (!path || !contentType(path).startsWith('image/')) throw new HttpError(404, 'No artwork.');
    // Wide pictures are never sent larger than a screen; posters and logos are small already.
    const width = WIDTHS.find((w) => w === Number(url.searchParams.get('w'))) ?? WIDTHS[1];
    const file = params[1] === 'backdrop' ? await images.sized(path, width) : path;
    await sendFile(req, res, file, { 'Cache-Control': 'private, max-age=604800' });
  });

  // ---- Playback ----

  /** The subtitle list for a viewer, and which track their profile asks for. */
  function subtitleChoices(user: User, item: ItemRow) {
    const tracks = describeTracks(
      subtitles.tracks(user.id, item.id, subtitleTracks(item)),
      user.preferences.appLanguage || 'en',
    );
    const wanted = user.preferences.subtitleLanguage;
    const preferred = wanted ? tracks.find((t) => t.code === wanted && !t.forced) : undefined;
    return { subtitles: tracks, preferredSubtitle: preferred?.id ?? null };
  }

  /** The languages subtitles can be downloaded in, the viewer's own first. */
  function subtitleLanguages(user: User) {
    const locale = user.preferences.appLanguage || 'en';
    const names = new Intl.DisplayNames([locale], { type: 'language' });
    const own = user.preferences.downloadLanguages.filter((code) => LANGUAGE_CODES.includes(code));
    return [...new Set([...own, ...LANGUAGE_CODES])].map((code) => {
      const name = names.of(code) ?? code;
      return { code, name: name.charAt(0).toLocaleUpperCase(locale) + name.slice(1) };
    });
  }

  signedIn('GET', /^\/api\/subtitle-account$/, ({ res }, user) => {
    sendJson(res, 200, { available: subtitles.available, account: subtitles.account(user.id) });
  });

  signedIn('POST', /^\/api\/subtitle-account$/, async ({ req, res }, user) => {
    const { username, password } = await readJson(req);
    if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password ||
        username.length > 100 || password.length > 200) {
      throw new HttpError(400, 'Enter your OpenSubtitles username and password.');
    }
    if (!searches.allow(`link|${user.id}`)) throw new HttpError(429, 'Too many attempts. Try again later.');
    await subtitles.link(user.id, username.trim(), password);
    sendJson(res, 200, { ok: true });
  });

  signedIn('DELETE', /^\/api\/subtitle-account$/, ({ res }, user) => {
    subtitles.unlink(user.id);
    sendJson(res, 200, { ok: true });
  });

  signedIn('POST', /^\/api\/items\/(\d+)\/subtitles$/, async ({ req, res, params }, user) => {
    const item = findVideo(user, params[0]);
    const { again, language } = await readJson(req);
    if (language !== undefined && typeof language !== 'string') throw new HttpError(400, 'Choose one of the listed languages.');
    if (!searches.allow(`search|${user.id}`)) throw new HttpError(429, 'Too many searches. Try again in a few minutes.');
    const playing = playingVersion.get(user.id);
    const file = (playing?.itemId === item.id && fileOf(item, playing.version)) || item;
    const result = await subtitles.fetch(
      user.id, item.id, subtitleTracks(file), user.preferences.downloadLanguages, again === true, language,
    );
    sendJson(res, 200, { ...result, ...subtitleChoices(user, file) });
  });

  signedIn('POST', /^\/api\/play\/(\d+)$/, async ({ req, res, params }, user) => {
    const item = findVideo(user, params[0]);
    const body = await readJson(req);
    // Another language may be in another file; the player only sees one list of audio tracks.
    const { sounds, position: soundIndex, file, audioIndex } = chooseSound(user, item, body.audio);
    const media = playable(file);
    if (!(await stat(media.path).catch(() => null))) {
      throw new HttpError(404, 'The video file is missing. Check that your media storage is mounted.');
    }

    const requested = typeof body.position === 'number' ? body.position : (item.position ?? 0);
    const position = Number.isFinite(requested)
      ? Math.max(0, Math.min(requested, Math.max(0, media.duration - 5)))
      : 0;
    const { autoplayNext } = user.preferences;
    let plan = planPlayback(media, audioIndex, readCapabilities(body.caps));
    // The player asks for a full conversion after the browser rejects the first attempt.
    if (body.compatible === true) plan = { mode: 'hls', copyVideo: false };
    // A lower quality is always a conversion, so that it needs less of the connection. A picture
    // that is smaller than the choice has nothing to save, and plays as usual.
    const quality =
      isQuality(body.quality) && QUALITIES[body.quality].height <= (media.height ?? 4320) ? body.quality : null;
    if (quality) plan = { mode: 'hls', copyVideo: false };

    // A television beside an HDMI input draws the film itself, from /api/picture and /api/sound.
    if (body.drawn === true) plan = { mode: 'direct' };

    const replaces = typeof body.replaces === 'string' ? body.replaces : undefined;
    const stream =
      plan.mode === 'direct'
        ? { url: `/api/stream/${item.id}${file.version ? `?v=${file.version}` : ''}`, sessionId: null, start: 0, accelerated: false }
        : await transcoder
            .start(user.id, media, position, audioIndex, plan.copyVideo, replaces, quality ?? '1080')
            .then(({ sessionId, start, accelerated }) => ({
              url: `/api/hls/${sessionId}/index.m3u8`, sessionId, start, accelerated,
            }));
    if (plan.mode === 'direct' && replaces && transcoder.touch(replaces, user.id)) {
      await transcoder.stop(replaces);
    }

    playingVersion.set(user.id, { itemId: item.id, version: file.version });
    watchedAt = Date.now();
    const name = downloadName(item);
    activity.log(user.id, 'play', name, 30 * 60_000);
    activity.watching(user, req, {
      itemId: item.id, title: name, position, duration: media.duration, converting: plan.mode !== 'direct',
    });

    // Pictures for the timeline are made behind the scenes, the first time a film is played.
    void thumbnails.request(item).catch(() => {});
    const next = library.nextEpisode(user.id, item);
    const sequel = library.nextInCollection(user.id, item);
    const scanned = subtitleTracks(file);
    sendJson(res, 200, {
      ...stream,
      mode: plan.mode,
      converting: plan.mode === 'direct' ? 'none' : plan.copyVideo ? 'audio' : 'video',
      position,
      duration: media.duration,
      item: toCard(item),
      audioIndex: soundIndex,
      audio: describeAudio(sounds.map(({ track }) => track), user.preferences.appLanguage || 'en'),
      markers: JSON.parse(file.chapters ?? '[]') as Marker[],
      ...subtitleChoices(user, file),
      fetchSubtitles: subtitles.shouldFetch(user.id, item.id, scanned, user.preferences.downloadLanguages),
      subtitleDownloads: subtitles.available,
      subtitleLanguages: subtitleLanguages(user),
      subtitleStyle: {
        size: user.preferences.subtitleSize,
        height: user.preferences.subtitleHeight,
        color: user.preferences.subtitleColor,
      },
      quality: quality ?? 'auto',
      // Only qualities below the picture's own size make sense.
      qualities: [
        'auto',
        ...(Object.keys(QUALITIES) as Quality[])
          .filter((q) => QUALITIES[q].height <= (media.height ?? 4320))
          .sort((a, b) => QUALITIES[b].height - QUALITIES[a].height),
      ],
      autoplayNext,
      next: next ? toCard(next) : null,
      // Apart from `next`, which is always an episode.
      nextFilm: sequel ? toCard(sequel) : null,
    });
  });

  // ---- Pictures for moving along the timeline ----

  signedIn('GET', /^\/api\/items\/(\d+)\/thumbnails$/, async ({ res, params }, user) => {
    const item = findVideo(user, params[0]);
    sendJson(res, 200, (await thumbnails.info(item)) ?? { pending: true });
  });

  signedIn('GET', /^\/api\/items\/(\d+)\/thumbnails\/(\d+)\.jpg$/, async ({ req, res, params }, user) => {
    const item = findVideo(user, params[0]);
    const path = await thumbnails.sheet(item, Number(params[1]));
    if (!path) throw new HttpError(404, 'No such picture.');
    await sendFile(req, res, path, { 'Cache-Control': 'private, max-age=604800' });
  });

  signedIn('DELETE', /^\/api\/sessions\/([\w-]+)$/, async ({ res, params }, user) => {
    if (transcoder.touch(params[0]!, user.id)) await transcoder.stop(params[0]!);
    sendJson(res, 200, { ok: true });
  });

  signedIn('POST', /^\/api\/progress\/(\d+)$/, async ({ req, res, params }, user) => {
    const item = findVideo(user, params[0]);
    const { position, sessionId, userId } = await readJson(req);
    // Another tab may have switched profiles; do not write history into the wrong one.
    if (userId !== undefined && userId !== user.id) {
      throw new HttpError(409, 'Someone else is now signed in on this device.');
    }
    if (typeof position !== 'number' || !Number.isFinite(position) || position < 0) {
      throw new HttpError(400, 'Invalid position.');
    }
    // Progress reports double as the heartbeat that keeps a paused conversion alive.
    const alive = typeof sessionId === 'string' ? transcoder.report(sessionId, user.id, position) : true;
    watchedAt = Date.now();
    library.saveProgress(user.id, item, position);
    activity.watching(user, req, {
      itemId: item.id, title: downloadName(item), position, duration: item.duration ?? 0,
    });
    sendJson(res, 200, { ok: true, alive });
  });

  signedIn('GET', /^\/api\/stream\/(\d+)$/, async ({ req, res, url, params }, user) => {
    watchedAt = Date.now();
    const file = fileOf(findVideo(user, params[0]), Number(url.searchParams.get('v')) || 0);
    if (!file) throw new HttpError(404, 'The video file is missing. Check that your media storage is mounted.');
    await sendFile(req, res, file.path, { 'Cache-Control': 'private, no-cache' });
  });

  // The picture by itself, for a television that draws the film beside an HDMI input.
  signedIn('GET', /^\/api\/picture\/(\d+)$/, async ({ res, url, params }, user) => {
    const item = findVideo(user, params[0]);
    const { file } = chooseSound(user, item, Number(url.searchParams.get('audio') ?? NaN));
    const at = Number(url.searchParams.get('at') ?? 0);
    if (!Number.isFinite(at) || at < 0) throw new HttpError(400, 'Invalid position.');
    if (!(await stat(file.path).catch(() => null))) {
      throw new HttpError(404, 'The video file is missing. Check that your media storage is mounted.');
    }
    const player = `${user.id}:${(url.searchParams.get('player') ?? '').slice(0, 40)}`;
    pictureStreams.stop(player);
    if (transcoder.crowded) {
      throw new HttpError(503, 'The server is already converting as many videos as it can. Try again later, or play another title.');
    }
    watchedAt = Date.now();
    pictureStreams.send(player, res, file.path, file.hdr === 1, Math.min(at, Math.max(0, (file.duration ?? at) - 1)));
  });

  // The sound by itself, as plain samples, for a television that shows the film beside an HDMI input.
  signedIn('GET', /^\/api\/sound\/(\d+)$/, async ({ res, url, params }, user) => {
    const item = findVideo(user, params[0]);
    const { file, audioIndex } = chooseSound(user, item, Number(url.searchParams.get('audio') ?? NaN));
    const at = Number(url.searchParams.get('at') ?? 0);
    if (!Number.isFinite(at) || at < 0) throw new HttpError(400, 'Invalid position.');
    if (!audioTracks(file).length || !(await stat(file.path).catch(() => null))) {
      throw new HttpError(404, 'This film has no sound.');
    }
    watchedAt = Date.now();
    soundStreams.send(user.id, res, file.path, audioIndex, Math.min(at, Math.max(0, (file.duration ?? at) - 1)));
  });

  signedIn('GET', /^\/api\/hls\/([\w-]+)\/([\w.]+)$/, async ({ req, res, params }, user) => {
    const [sessionId, file] = params as [string, string];
    const dir = HLS_FILE.test(file) ? transcoder.touch(sessionId, user.id) : null;
    if (!dir) throw new HttpError(404, 'This stream has ended.');
    if (file !== 'index.m3u8') {
      await sendFile(req, res, join(dir, file), { 'Cache-Control': 'private, no-store' });
      return;
    }
    const playlist = await readFile(join(dir, file), 'utf8').catch(() => null);
    if (playlist === null) throw new HttpError(404, 'This stream has ended.');
    // Without this, some players treat a growing playlist as live and jump to its end.
    const body = playlist.replace('#EXTM3U\n', '#EXTM3U\n#EXT-X-START:TIME-OFFSET=0,PRECISE=YES\n');
    res.writeHead(200, { 'Content-Type': contentType(file), 'Cache-Control': 'no-store' });
    res.end(body);
  });

  signedIn('GET', /^\/api\/subtitles\/(\d+)\/(\d+)$/, async ({ res, url, params }, user) => {
    const item = fileOf(findVideo(user, params[0]), versionOfTrack(Number(params[1])));
    if (!item) throw new HttpError(404, 'No such subtitles.');
    const available = subtitles.tracks(user.id, item.id, subtitleTracks(item));
    const track = available.find((t) => t.id === Number(params[1]));
    if (!track) throw new HttpError(404, 'No such subtitles.');
    const offset = Number(url.searchParams.get('offset')) || 0;

    let text: string;
    if (track.file && !needsConversion(track.file)) {
      text = await readTextSubtitle(track.file, config.subtitleEncoding).catch(() => {
        throw new HttpError(404, 'The subtitle file is missing.');
      });
    } else {
      // Converting means reading the whole video, so keep the result.
      const version = (item.signature ?? '').replace(/\W/g, '-');
      const cache = join(config.dataDir, 'subtitles', `${item.id}-${track.id}-${version}.vtt`);
      text = await readFile(cache, 'utf8').catch(async () => {
        const source = track.file ?? item.path;
        const map = track.file ? [] : ['-map', `0:s:${track.stream}`];
        const { stdout } = await run(
          config.ffmpeg,
          ['-v', 'error', '-nostdin', ...inputArgs(source), ...map, '-f', 'webvtt', 'pipe:1'],
          { maxBuffer: 32 * 1024 * 1024, timeout: 10 * 60_000 },
        );
        const temporary = `${cache}.${randomBytes(4).toString('hex')}`;
        await writeFile(temporary, stdout);
        await rename(temporary, cache);
        return stdout;
      });
    }
    const headers: Record<string, string> = {
      'Content-Type': 'text/vtt; charset=utf-8',
      'Cache-Control': 'private, no-cache',
    };
    if (url.searchParams.has('download')) {
      allowed();
      headers['Content-Disposition'] = attachment(`${downloadName(item)}.${track.language ?? 'subtitles'}.vtt`);
    }
    res.writeHead(200, headers);
    res.end(toWebVtt(text, offset));
  });

  // ---- Downloads for watching without a connection ----

  const allowed = () => {
    if (!config.allowDownloads) throw new HttpError(403, 'Downloads are turned off on this server.');
  };

  const downloadName = (item: ItemRow) => {
    const two = (n: number | null) => String(n ?? 0).padStart(2, '0');
    if (item.kind === 'episode') {
      return `${item.show_title} S${two(item.season)}E${two(item.episode)} ${item.title}`;
    }
    return item.year ? `${item.title} (${item.year})` : item.title;
  };

  signedIn('GET', /^\/api\/items\/(\d+)\/download$/, async ({ res, params }, user) => {
    const { file: item } = chooseSound(user, findVideo(user, params[0]));
    sendJson(res, 200, {
      allowed: config.allowDownloads,
      name: downloadName(item),
      size: (await stat(item.path).catch(() => null))?.size ?? null,
      container: extname(item.path).slice(1).toUpperCase(),
      copy: downloads.status(user.id, item.id),
      subtitles: subtitleChoices(user, item).subtitles,
    });
  });

  signedIn('GET', /^\/api\/items\/(\d+)\/download\/original$/, async ({ req, res, params }, user) => {
    allowed();
    const { file: item } = chooseSound(user, findVideo(user, params[0]));
    activity.log(user.id, 'download', downloadName(item), 30 * 60_000);
    await sendFile(req, res, item.path, {
      'Content-Disposition': attachment(`${downloadName(item)}${extname(item.path)}`),
      'Cache-Control': 'private, no-cache',
    });
  });

  signedIn('POST', /^\/api\/items\/(\d+)\/download\/copy$/, async ({ req, res, params }, user) => {
    allowed();
    await readJson(req);
    const { file: item, audioIndex, position } = chooseSound(user, findVideo(user, params[0]));
    const media = playable(item);
    if (!(await stat(media.path).catch(() => null))) {
      throw new HttpError(404, 'The video file is missing. Check that your media storage is mounted.');
    }
    await downloads.request(user.id, {
      id: item.id, path: media.path, duration: media.duration, hdr: media.hdr === true,
      audioIndex, sound: position,
    });
    activity.log(user.id, 'download', downloadName(item), 30 * 60_000);
    sendJson(res, 202, { ok: true });
  });

  signedIn('DELETE', /^\/api\/items\/(\d+)\/download\/copy$/, async ({ res, params }, user) => {
    await downloads.cancel(user.id, findVideo(user, params[0]).id);
    sendJson(res, 200, { ok: true });
  });

  signedIn('GET', /^\/api\/items\/(\d+)\/download\/copy\/file$/, async ({ req, res, params }, user) => {
    allowed();
    const item = findVideo(user, params[0]);
    await sendFile(req, res, downloads.path(user.id, item.id), {
      'Content-Disposition': attachment(`${downloadName(item)}.mp4`),
      'Cache-Control': 'private, no-cache',
    });
  });

  // ---- Administration: disk space, deleting movies, and what people are doing ----

  adminOnly('GET', /^\/api\/activity$/, ({ res }) => sendJson(res, 200, activity.report()));

  adminOnly('GET', /^\/api\/storage$/, async ({ res }) => sendJson(res, 200, await storageReport(db)));

  adminOnly('GET', /^\/api\/storage\/movies\/(\d+)$/, async ({ res, params }) => {
    sendJson(res, 200, await planDeletion(db, Number(params[0])));
  });

  adminOnly('DELETE', /^\/api\/storage\/movies\/(\d+)$/, async ({ res, url, params }, user) => {
    const id = Number(params[0]);
    // Of a movie in several languages, some can stay: "?files=0,3" deletes only those.
    const asked = url.searchParams.get('files');
    const only = asked === null ? undefined : asked.split(',').filter((n) => /^\d+$/.test(n)).map(Number);
    const plan = await planDeletion(db, id, only);
    if (!plan.writable) throw new HttpError(403, READ_ONLY);
    const movie = db.prepare('SELECT title, path, tmdb_id FROM items WHERE id = ?').get(id) as {
      title: string; path: string; tmdb_id: number | null;
    };
    const goes = only ? plan.versions.filter((file) => only.includes(file.version)) : plan.versions;
    if (goes.length < plan.versions.length) {
      if (languages.busy(id)) throw new HttpError(409, 'A language is being downloaded for this movie. Wait for it, or cancel it first.');
      await deleteFiles(plan, goes[0]!.path);
      for (const file of goes) forgetFile(db, id, file.path);
      activity.log(user.id, 'delete', `${movie.title} (${goes.flatMap((file) => file.languages).join(', ').toUpperCase() || '?'})`);
      let warning: string | null = null;
      if (movie.tmdb_id && radarrConfigured(config)) {
        await radarr.fileDeleted(movie.tmdb_id).catch(() => {
          warning = 'The files are deleted, but Radarr could not be told. Remove the movie there, or it may be downloaded again.';
        });
      }
      return sendJson(res, 200, { ok: true, warning });
    }
    await deleteFiles(plan, movie.path);
    db.prepare('DELETE FROM items WHERE id = ?').run(id);
    activity.forgetItem(id);
    activity.log(user.id, 'delete', movie.title);

    // Radarr would fetch the movie again if it still wanted it.
    let warning: string | null = null;
    const other = movie.tmdb_id && inLibrary(movie.tmdb_id);
    if (movie.tmdb_id && !other) {
      db.prepare('DELETE FROM radarr_requests WHERE tmdb_id = ?').run(movie.tmdb_id);
      if (radarrConfigured(config)) {
        await radarr.remove(movie.tmdb_id).catch(() => {
          warning = 'The files are deleted, but Radarr could not be told. Remove the movie there, or it may be downloaded again.';
        });
      }
    }
    sendJson(res, 200, { ok: true, warning });
  });

  /** Deletes episodes (a whole show, a season or single ones) from the disk. */
  adminOnly('POST', /^\/api\/storage\/episodes\/delete$/, async ({ req, res }, user) => {
    const body = await readJson(req, 512 * 1024);
    const ids = Array.isArray(body.ids) ? body.ids.filter((i): i is number => Number.isInteger(i)) : [];
    if (!ids.length) throw new HttpError(400, 'Choose what to delete.');
    const result = await deleteEpisodes(db, ids);
    let warning: string | null = null;
    for (const show of result.shows) {
      activity.log(user.id, 'delete', show.title);
      if (show.whole && show.tmdbId) db.prepare('DELETE FROM sonarr_requests WHERE tmdb_id = ?').run(show.tmdbId);
      if (!sonarrConfigured(config)) continue;
      // Sonarr would fetch what was deleted again if it still wanted it.
      const told = await sonarr.forget(show, show.episodes, show.whole).catch(() => null);
      if (told === null) {
        warning = 'The files are deleted, but Sonarr could not be told. Remove them there, or they may be downloaded again.';
      }
    }
    sendJson(res, 200, { ok: true, deleted: result.deleted, warning });
  });

  /** Episodes that sit in a movie library, and where they can go. */
  adminOnly('GET', /^\/api\/storage\/series$/, ({ res }) => {
    const shows = libraryFolders().shows;
    // The folder Sonarr saves in comes first, when one of the TV show folders matches it.
    const preferred = config.sonarrRootFolder
      ? (shows.find((s) => isInside(config.sonarrRootFolder, [s]) || isInside(s, [config.sonarrRootFolder])) ?? null)
      : null;
    sendJson(res, 200, {
      found: findMisfiled(db),
      targets: shows,
      target: preferred ?? shows[0] ?? null,
    });
  });

  adminOnly('POST', /^\/api\/storage\/series$/, async ({ req, res }, user) => {
    const body = await readJson(req, 512 * 1024);
    const keys = Array.isArray(body.keys) ? body.keys.filter((k): k is string => typeof k === 'string') : [];
    if (!keys.length || typeof body.to !== 'string') throw new HttpError(400, 'Choose what to move and where.');
    const results = await moveMisfiled(db, keys, body.to);
    let warning: string | null = null;
    const moved = results.filter((r) => r.ok);
    if (moved.length) {
      if (sonarrConfigured(config)) {
        // Sonarr is told, or it would look for the episodes again where it left them.
        const told = await Promise.all(
          moved.map((m) => sonarr.relocate(m.name, libraryFolders()).catch(() => null)),
        );
        if (told.includes(null)) warning = 'Moved, but Sonarr could not be told for some series. Update their folder in Sonarr.';
      }
      for (const m of moved) activity.log(user.id, 'move', m.title);
      void scanner.scan();
    }
    sendJson(res, 200, { results, warning });
  });

  // ---- Request handling ----

  /** Refuses state changes started by other websites. */
  function checkOrigin(req: IncomingMessage): void {
    const site = req.headers['sec-fetch-site'];
    if (site) {
      if (site !== 'same-origin' && site !== 'none') throw new HttpError(403, 'Cross-site request refused.');
      return;
    }
    const origin = req.headers.origin;
    if (!origin) return;
    const host = (config.trustProxy && req.headers['x-forwarded-host']) || req.headers.host;
    if (!URL.canParse(origin) || new URL(origin).host !== host) {
      throw new HttpError(403, 'Cross-site request refused.');
    }
  }

  async function serveWeb(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<void> {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed.');
    const root = resolve(config.webDir);
    let file: string;
    try {
      file = resolve(root, `.${decodeURIComponent(pathname)}`);
    } catch {
      throw new HttpError(400, 'Bad address.');
    }
    const inside = file.startsWith(root + sep) && !file.includes('\0');
    const exists = inside && (await stat(file).catch(() => null))?.isFile();
    if (!exists) {
      if (pathname.startsWith('/assets/')) throw new HttpError(404, 'File not found.');
      file = join(root, 'index.html');
    }
    await sendFile(req, res, file, {
      'Cache-Control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    // The LG television app shows Cincinnemi in a frame of its own, beside an HDMI input.
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob: ext:; worker-src 'self' blob:; " +
        "style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'; " +
        // "ext:" is an HDMI input on LG televisions; other browsers have no such address.
        // Trailers are the only thing loaded from elsewhere, and only when someone opens one.
        "frame-src https://www.youtube-nocookie.com 'self'",
    );
    if (isHttps(req)) res.setHeader('Strict-Transport-Security', 'max-age=31536000');

    const url = new URL(`http://localhost${req.url?.startsWith('/') ? req.url : '/'}`);
    if (!url.pathname.startsWith('/api/')) return serveWeb(req, res, url.pathname);

    const method = req.method === 'HEAD' ? 'GET' : (req.method ?? 'GET');
    if (method !== 'GET') checkOrigin(req);
    for (const route of routes) {
      if (route.method !== method) continue;
      const match = route.pattern.exec(url.pathname);
      if (match) return route.handler({ req, res, url, params: match.slice(1) });
    }
    throw new HttpError(404, 'Not found.');
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      const known = error instanceof HttpError;
      if (!known) console.error(`${req.method} ${req.url?.split('?')[0]} failed:`, error);
      if (res.headersSent) res.destroy();
      else {
        sendJson(res, known ? error.status : 500, {
          error: known ? error.message : 'Something went wrong on the server.',
        });
      }
    });
  });
  // A broken request from one client is answered and forgotten.
  server.on('clientError', (_error, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    else socket.destroy();
  });
  server.headersTimeout = 30_000;
  server.requestTimeout = 60_000;

  return {
    server,
    scanner,
    transcoder,
    setupCode,
    /** Looks once whether languages that were asked for have arrived. */
    followLanguages: watchLanguages,
    /** Looks once for what else there is for requests without a download. */
    lookForMatches: watchMatches,
    /** Scans the libraries now and then at the configured interval. */
    start() {
      started = true;
      void scanner.scan();
      reschedule();
      void watchRadarr();
      radarrTimer = setInterval(() => void watchRadarr(), 30_000);
      radarrTimer.unref();
      void watchSonarr();
      sonarrTimer = setInterval(() => void watchSonarr(), 30_000);
      sonarrTimer.unref();
      languageTimer = setInterval(() => void watchLanguages(), 30_000);
      languageTimer.unref();
      matchTimer = setInterval(() => void watchMatches(), 30_000);
      matchTimer.unref();
    },
    async close() {
      clearInterval(scanTimer);
      clearInterval(radarrTimer);
      clearInterval(sonarrTimer);
      clearInterval(languageTimer);
      clearInterval(matchTimer);
      soundStreams.close();
      pictureStreams.close();
      await transcoder.close();
      await downloads.close();
      await previews.close();
      await thumbnails.close();
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}
