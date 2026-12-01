import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join, resolve, sep } from 'node:path';
import {
  createSession, endSession, endUserSessions, hashPassword, RateLimiter, safeEqual, SESSION_DAYS,
  sessionUser, validateCredentials, validatePassword, verifyPassword, type User,
} from './auth.ts';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { contentType, HttpError, parseCookies, readJson, sendFile, sendJson } from './http.ts';
import { audioTracks, Library, subtitleTracks, toCard, type ItemRow } from './library.ts';
import { inputArgs, run } from './media.ts';
import { HLS_FILE, planPlayback, Transcoder, type Playable } from './playback.ts';
import { Scanner } from './scanner.ts';
import { needsConversion, readTextSubtitle, toWebVtt } from './subtitles.ts';

const COOKIE = 'cincinnemi_session';

interface Context {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  params: string[];
}

type Handler = (context: Context) => Promise<void> | void;
type UserHandler = (context: Context, user: User) => Promise<void> | void;

export async function createApp(db: Db, config: Config) {
  const library = new Library(db);
  const scanner = new Scanner(db, config);
  const transcoder = new Transcoder(config);
  await transcoder.prepare();
  await mkdir(join(config.dataDir, 'subtitles'), { recursive: true });

  const userCount = () => (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
  /** Proves that whoever creates the first account can read the server's log. */
  const setupCode = userCount() === 0 ? randomBytes(9).toString('base64url') : null;
  // Verifying against this keeps unknown usernames as slow as known ones.
  const decoyHash = await hashPassword(randomBytes(16).toString('hex'));

  const perAddress = new RateLimiter(40, 15 * 60_000);
  const perAccount = new RateLimiter(10, 15 * 60_000);

  const clientAddress = (req: IncomingMessage) => {
    const forwarded = config.trustProxy ? String(req.headers['x-forwarded-for'] ?? '') : '';
    // The last entry is the one added by your own proxy; earlier ones can be forged.
    return forwarded.split(',').at(-1)!.trim() || req.socket.remoteAddress || 'unknown';
  };

  const isHttps = (req: IncomingMessage) =>
    config.trustProxy && String(req.headers['x-forwarded-proto'] ?? '').split(',')[0]!.trim() === 'https';

  const cookie = (req: IncomingMessage, value: string, maxAge: number) => {
    const secure = config.secureCookies === 'always' || (config.secureCookies === 'auto' && isHttps(req));
    return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
  };

  const signIn = (req: IncomingMessage, res: ServerResponse, userId: number) => {
    res.setHeader('Set-Cookie', cookie(req, createSession(db, userId), SESSION_DAYS * 86_400));
    sendJson(res, 200, { ok: true });
  };

  const token = (req: IncomingMessage) => parseCookies(req.headers.cookie)[COOKIE];

  const routes: { method: string; pattern: RegExp; handler: Handler }[] = [];
  const open = (method: string, pattern: RegExp, handler: Handler) =>
    routes.push({ method, pattern, handler });
  const signedIn = (method: string, pattern: RegExp, handler: UserHandler) =>
    open(method, pattern, (context) => {
      const user = sessionUser(db, token(context.req));
      if (!user) throw new HttpError(401, 'Sign in to continue.');
      return handler(context, user);
    });
  const adminOnly = (method: string, pattern: RegExp, handler: UserHandler) =>
    signedIn(method, pattern, (context, user) => {
      if (!user.isAdmin) throw new HttpError(403, 'Only an administrator can do that.');
      return handler(context, user);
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
  });

  // ---- Accounts ----

  open('GET', /^\/api\/health$/, ({ res }) => sendJson(res, 200, { ok: true }));

  open('GET', /^\/api\/status$/, ({ req, res }) => {
    sendJson(res, 200, {
      setupRequired: userCount() === 0,
      user: sessionUser(db, token(req)),
      tmdb: Boolean(config.tmdbKey),
    });
  });

  open('POST', /^\/api\/setup$/, async ({ req, res }) => {
    if (userCount() > 0) throw new HttpError(409, 'This server is already set up.');
    if (!perAddress.allow(clientAddress(req))) throw new HttpError(429, 'Too many attempts. Try again later.');
    const { code, username, password } = await readJson(req);
    if (!setupCode || typeof code !== 'string' || !safeEqual(code.trim(), setupCode)) {
      throw new HttpError(403, 'That setup code is not correct. It is printed in the server log.');
    }
    const problem = validateCredentials(username, password);
    if (problem) throw new HttpError(400, problem);
    const hash = await hashPassword(password as string);
    const result = db
      .prepare(
        `INSERT INTO users (username, password_hash, is_admin, created_at)
         SELECT ?, ?, 1, ? WHERE NOT EXISTS (SELECT 1 FROM users)`,
      )
      .run(username as string, hash, Date.now());
    if (!result.changes) throw new HttpError(409, 'This server is already set up.');
    signIn(req, res, Number(result.lastInsertRowid));
  });

  open('POST', /^\/api\/login$/, async ({ req, res }) => {
    const { username, password } = await readJson(req);
    if (typeof username !== 'string' || typeof password !== 'string' || password.length > 200) {
      throw new HttpError(400, 'Enter your username and password.');
    }
    const address = clientAddress(req);
    const account = `${address}|${username.toLowerCase().slice(0, 64)}`;
    if (!perAddress.allow(address) || !perAccount.allow(account)) {
      throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');
    }
    const row = db.prepare('SELECT id, password_hash FROM users WHERE username = ?').get(username) as
      | { id: number; password_hash: string }
      | undefined;
    const correct = await verifyPassword(password, row?.password_hash ?? decoyHash);
    if (!row || !correct) {
      console.warn(`Failed sign-in from ${address}`);
      throw new HttpError(401, 'Wrong username or password.');
    }
    perAccount.reset(account);
    signIn(req, res, row.id);
  });

  open('POST', /^\/api\/logout$/, async ({ req, res }) => {
    const current = token(req);
    const user = sessionUser(db, current);
    if (user) await transcoder.stopUser(user.id);
    if (current) endSession(db, current);
    res.setHeader('Set-Cookie', cookie(req, '', 0));
    sendJson(res, 200, { ok: true });
  });

  signedIn('POST', /^\/api\/password$/, async ({ req, res }, user) => {
    const { current, next } = await readJson(req);
    if (!perAccount.allow(`password|${user.id}`)) throw new HttpError(429, 'Too many attempts. Try again later.');
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id) as {
      password_hash: string;
    };
    if (typeof current !== 'string' || !(await verifyPassword(current, row.password_hash))) {
      throw new HttpError(403, 'Your current password is not correct.');
    }
    const problem = validatePassword(next);
    if (problem) throw new HttpError(400, problem);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(next as string), user.id);
    endUserSessions(db, user.id, token(req));
    sendJson(res, 200, { ok: true });
  });

  adminOnly('GET', /^\/api\/users$/, ({ res }) => {
    const users = db.prepare('SELECT id, username, is_admin FROM users ORDER BY username').all() as {
      id: number;
      username: string;
      is_admin: number;
    }[];
    sendJson(res, 200, users.map((u) => ({ id: u.id, username: u.username, isAdmin: u.is_admin === 1 })));
  });

  adminOnly('POST', /^\/api\/users$/, async ({ req, res }) => {
    const { username, password, isAdmin } = await readJson(req);
    const problem = validateCredentials(username, password);
    if (problem) throw new HttpError(400, problem);
    const hash = await hashPassword(password as string);
    const result = db
      .prepare(
        `INSERT INTO users (username, password_hash, is_admin, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(username) DO NOTHING`,
      )
      .run(username as string, hash, isAdmin === true ? 1 : 0, Date.now());
    if (!result.changes) throw new HttpError(409, 'That username is taken.');
    sendJson(res, 201, { ok: true });
  });

  adminOnly('DELETE', /^\/api\/users\/(\d+)$/, async ({ res, params }, user) => {
    const id = Number(params[0]);
    if (id === user.id) throw new HttpError(400, 'You cannot delete your own account.');
    await transcoder.stopUser(id);
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
    sendJson(res, 200, { ok: true });
  });

  // ---- Library ----

  adminOnly('GET', /^\/api\/scan$/, ({ res }) => {
    sendJson(res, 200, {
      ...scanner.status,
      problems: scanner.status.problems.slice(0, 100),
      counts: library.counts(),
      folders: { movies: config.movieDirs, shows: config.showDirs },
    });
  });

  adminOnly('POST', /^\/api\/scan$/, ({ res }) => {
    void scanner.scan();
    sendJson(res, 202, { ok: true });
  });

  signedIn('GET', /^\/api\/home$/, ({ res }, user) => sendJson(res, 200, library.home(user.id)));
  signedIn('GET', /^\/api\/movies$/, ({ res }, user) => sendJson(res, 200, library.list(user.id, 'movie')));
  signedIn('GET', /^\/api\/shows$/, ({ res }, user) => sendJson(res, 200, library.list(user.id, 'show')));

  signedIn('GET', /^\/api\/search$/, ({ res, url }, user) => {
    const text = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
    sendJson(res, 200, text ? library.search(user.id, text) : []);
  });

  signedIn('GET', /^\/api\/items\/(\d+)$/, ({ res, params }, user) => {
    const item = findItem(user, params[0]);
    if (item.kind !== 'show') {
      sendJson(res, 200, {
        ...toCard(item),
        videoCodec: item.video_codec,
        audio: audioTracks(item).map(({ language, title, codec, channels }) => ({ language, title, codec, channels })),
        subtitles: subtitleTracks(item).map(({ label }) => label),
      });
      return;
    }
    const next = library.upNext(user.id, item.id);
    sendJson(res, 200, {
      ...toCard(item),
      episodes: library.episodes(user.id, item.id).map(toCard),
      upNext: next ? toCard(next) : null,
    });
  });

  signedIn('POST', /^\/api\/items\/(\d+)\/watched$/, async ({ req, res, params }, user) => {
    const { watched } = await readJson(req);
    if (typeof watched !== 'boolean') throw new HttpError(400, 'Say whether it was watched.');
    library.setWatched(user.id, findItem(user, params[0]).id, watched);
    sendJson(res, 200, { ok: true });
  });

  signedIn('GET', /^\/api\/images\/(\d+)\/(poster|backdrop)$/, async ({ req, res, params }, user) => {
    const item = findItem(user, params[0]);
    const path =
      params[1] === 'poster' ? (item.poster ?? item.show_poster) : (item.backdrop ?? item.show_backdrop);
    if (!path || !contentType(path).startsWith('image/')) throw new HttpError(404, 'No artwork.');
    await sendFile(req, res, path, { 'Cache-Control': 'private, max-age=604800' });
  });

  // ---- Playback ----

  signedIn('POST', /^\/api\/play\/(\d+)$/, async ({ req, res, params }, user) => {
    const item = findVideo(user, params[0]);
    const body = await readJson(req);
    const media = playable(item);
    if (!(await stat(media.path).catch(() => null))) {
      throw new HttpError(404, 'The video file is missing. Check that your media storage is mounted.');
    }

    const requested = typeof body.position === 'number' ? body.position : (item.position ?? 0);
    const position = Number.isFinite(requested)
      ? Math.max(0, Math.min(requested, Math.max(0, media.duration - 5)))
      : 0;
    const fallback = Math.max(0, media.audio.findIndex((track) => track.isDefault));
    const audioIndex =
      Number.isInteger(body.audio) && media.audio[body.audio as number] ? (body.audio as number) : fallback;
    const caps = (typeof body.caps === 'object' && body.caps ? body.caps : {}) as Record<string, unknown>;
    let plan = planPlayback(media, audioIndex, { hevc: caps.hevc === true, av1: caps.av1 === true });
    // The player asks for a full conversion after the browser rejects the first attempt.
    if (body.compatible === true) plan = { mode: 'hls', copyVideo: false };

    const replaces = typeof body.replaces === 'string' ? body.replaces : undefined;
    const stream =
      plan.mode === 'direct'
        ? { url: `/api/stream/${item.id}`, sessionId: null, start: 0 }
        : await transcoder
            .start(user.id, media, position, audioIndex, plan.copyVideo, replaces)
            .then(({ sessionId, start }) => ({ url: `/api/hls/${sessionId}/index.m3u8`, sessionId, start }));
    if (plan.mode === 'direct' && replaces && transcoder.touch(replaces, user.id)) {
      await transcoder.stop(replaces);
    }

    const next = library.nextEpisode(user.id, item);
    sendJson(res, 200, {
      ...stream,
      mode: plan.mode,
      converting: plan.mode === 'direct' ? 'none' : plan.copyVideo ? 'audio' : 'video',
      position,
      duration: media.duration,
      item: toCard(item),
      audioIndex,
      audio: media.audio,
      subtitles: subtitleTracks(item).map(({ id, label, language }) => ({ id, label, language })),
      next: next ? toCard(next) : null,
    });
  });

  signedIn('DELETE', /^\/api\/sessions\/([\w-]+)$/, async ({ res, params }, user) => {
    if (transcoder.touch(params[0]!, user.id)) await transcoder.stop(params[0]!);
    sendJson(res, 200, { ok: true });
  });

  signedIn('POST', /^\/api\/progress\/(\d+)$/, async ({ req, res, params }, user) => {
    const item = findVideo(user, params[0]);
    const { position, sessionId } = await readJson(req);
    if (typeof position !== 'number' || !Number.isFinite(position) || position < 0) {
      throw new HttpError(400, 'Invalid position.');
    }
    // Progress reports double as the heartbeat that keeps a paused conversion alive.
    const alive = typeof sessionId === 'string' ? transcoder.touch(sessionId, user.id) !== null : true;
    library.saveProgress(user.id, item, position);
    sendJson(res, 200, { ok: true, alive });
  });

  signedIn('GET', /^\/api\/stream\/(\d+)$/, async ({ req, res, params }, user) => {
    await sendFile(req, res, findVideo(user, params[0]).path, { 'Cache-Control': 'private, no-cache' });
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
    const item = findVideo(user, params[0]);
    const track = subtitleTracks(item).find((t) => t.id === Number(params[1]));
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
    res.writeHead(200, { 'Content-Type': 'text/vtt; charset=utf-8', 'Cache-Control': 'private, no-cache' });
    res.end(toWebVtt(text, offset));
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
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self' blob:; " +
        "style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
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
  server.headersTimeout = 30_000;
  server.requestTimeout = 60_000;

  return {
    server,
    scanner,
    setupCode,
    async close() {
      await transcoder.close();
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}
