import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync, mkdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { createApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import { openDatabase } from '../server/db.ts';

describe('server', () => {
  const root = mkdtempSync(join(tmpdir(), 'cincinnemi-test-'));
  const media = join(root, 'media');
  const config = loadConfig({
    CINCINNEMI_DATA_DIR: join(root, 'data'),
    CINCINNEMI_MOVIES: join(media, 'movies'),
    CINCINNEMI_SHOWS: join(media, 'tv'),
  });
  let db: ReturnType<typeof openDatabase>;
  let app: Awaited<ReturnType<typeof createApp>>;
  let base = '';
  let cookie = '';

  const call = (path: string, options: { method?: string; body?: unknown; cookie?: string; headers?: Record<string, string> } = {}) =>
    fetch(base + path, {
      method: options.method ?? (options.body ? 'POST' : 'GET'),
      headers: {
        Cookie: options.cookie ?? cookie,
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...options.headers,
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
  const json = async (path: string, options?: Parameters<typeof call>[1]) => {
    const response = await call(path, options);
    assert.ok(response.ok, `${path} answered ${response.status}`);
    return response.json() as Promise<any>;
  };
  const find = async (title: string) => {
    const [item] = await json(`/api/search?q=${encodeURIComponent(title)}`);
    assert.ok(item, `${title} is in the library`);
    return item;
  };

  before(async () => {
    execFileSync(resolve(import.meta.dirname, '../deploy/demo-media.sh'), [media]);
    // A link that points outside the library must not be indexed.
    mkdirSync(join(root, 'outside'));
    writeFileSync(join(root, 'outside', 'Secret (2000).mp4'), 'not media');
    symlinkSync(join(root, 'outside'), join(media, 'movies', 'linked'));
    db = openDatabase(config.dataDir);
    app = await createApp(db, config);
    await new Promise<void>((done) => app.server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    await app.scanner.scan();
  });

  after(async () => {
    await app.close();
    db.close();
    rmSync(root, { recursive: true, force: true });
  });

  test('nothing is readable before signing in', async () => {
    for (const path of ['/api/home', '/api/movies', '/api/items/1', '/api/stream/1', '/api/images/1/backdrop', '/api/users']) {
      assert.equal((await call(path)).status, 401, path);
    }
  });

  test('setup needs the code from the log, and works once', async () => {
    const account = { username: 'admin', password: 'a long test password' };
    assert.equal((await call('/api/setup', { body: { ...account, code: 'wrong' } })).status, 403);
    const response = await call('/api/setup', { body: { ...account, code: app.setupCode } });
    assert.equal(response.status, 200);
    const header = response.headers.get('set-cookie')!;
    assert.match(header, /HttpOnly; SameSite=Strict/);
    cookie = header.split(';')[0]!;
    assert.equal((await call('/api/setup', { body: { ...account, code: app.setupCode } })).status, 409);
  });

  test('cross-site changes are refused', async () => {
    const options = { method: 'POST', headers: { Origin: 'https://evil.example' } };
    assert.equal((await call('/api/scan', options)).status, 403);
    assert.equal((await call('/api/scan', { method: 'POST', headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  });

  test('the scan finds movies, shows, metadata and subtitles', async () => {
    const status = await json('/api/scan');
    assert.deepEqual(status.problems, []);
    assert.deepEqual(status.counts, { movies: 4, shows: 1, episodes: 3 });
    const movie = await find('Test Pattern');
    assert.equal(movie.year, 2021);
    assert.equal(movie.rating, 8.1);
    assert.deepEqual(movie.genres, ['Demo']);
    assert.ok(movie.backdrop, 'a frame is used when there is no artwork');
    assert.equal((await call(movie.backdrop)).headers.get('content-type'), 'image/jpeg');
    const bars = await json(`/api/items/${(await find('Colour Bars')).id}`);
    assert.deepEqual(bars.subtitles, ['en']);
  });

  test('edited .nfo files are picked up without reprocessing the video', async () => {
    const folder = join(config.movieDirs[0]!, 'Fractal Journey (2023)');
    writeFileSync(join(folder, 'movie.nfo'), '<movie><title>Fractal Journey</title><plot>Added later.</plot></movie>');
    await app.scanner.scan();
    const movie = await find('Fractal Journey');
    assert.equal(movie.overview, 'Added later.');
    assert.equal(movie.year, 2023);
  });

  test('the conversion limit counts each stream once', async () => {
    const [first, second] = await Promise.all([find('Colour Bars'), find('Old Codec')]);
    const started = await Promise.all([first, second].map((movie) => json(`/api/play/${movie.id}`, { body: {} })));
    assert.equal((await call(`/api/play/${first.id}`, { body: {} })).status, 503);
    for (const playback of started) await json(`/api/sessions/${playback.sessionId}`, { method: 'DELETE' });
  });

  test('direct playback supports seeking', async () => {
    const movie = await find('Test Pattern');
    const playback = await json(`/api/play/${movie.id}`, { body: {} });
    assert.equal(playback.mode, 'direct');
    const response = await call(playback.url, { headers: { Range: 'bytes=0-99' } });
    assert.equal(response.status, 206);
    assert.equal((await response.arrayBuffer()).byteLength, 100);
  });

  for (const [title, converting] of [['Colour Bars', 'audio'], ['Old Codec', 'video']] as const) {
    test(`converted playback (${converting}) produces a stream from the requested place`, async () => {
      const movie = await find(title);
      const playback = await json(`/api/play/${movie.id}`, { body: { position: 31 } });
      assert.equal(playback.mode, 'hls');
      assert.equal(playback.converting, converting);
      // Copied video starts on a keyframe just before the request (every 2 seconds here).
      assert.ok(playback.start <= 31 && playback.start >= 27.9, `start ${playback.start}`);
      const playlist = await (await call(playback.url)).text();
      assert.match(playlist, /EXT-X-START/);
      const segment = playlist.split('\n').find((line) => line.endsWith('.ts'))!;
      const response = await call(playback.url.replace('index.m3u8', segment));
      assert.equal(response.status, 200);
      assert.ok((await response.arrayBuffer()).byteLength > 1000);
      assert.equal((await call(playback.url.replace('index.m3u8', '..%2f..%2fcincinnemi.db'))).status, 404);
      assert.equal((await call(`/api/sessions/${playback.sessionId}`, { method: 'DELETE' })).status, 200);
      assert.equal((await call(playback.url)).status, 404);
    });
  }

  test('subtitles are shifted to match a converted stream', async () => {
    const movie = await find('Colour Bars');
    const text = await (await call(`/api/subtitles/${movie.id}/0?offset=30`)).text();
    assert.match(text, /00:00:30\.000 --> 00:00:50\.000\nOne minute in/);
    assert.doesNotMatch(text, /Hello/);
  });

  test('progress feeds continue watching and moves to the next episode', async () => {
    const show = await find('Signal Lab');
    const [first, second] = (await json(`/api/items/${show.id}`)).episodes;
    await json(`/api/progress/${first.id}`, { body: { position: 45 } });
    let home = await json('/api/home');
    assert.equal(home.rows[0].title, 'Continue watching');
    assert.equal(home.rows[0].items[0].id, first.id);
    await json(`/api/progress/${first.id}`, { body: { position: 89 } });
    home = await json('/api/home');
    assert.equal(home.rows[0].items[0].id, second.id);
    const detail = await json(`/api/items/${show.id}`);
    assert.equal(detail.upNext.id, second.id);
    assert.equal(detail.episodes[0].watched, true);
    await json(`/api/items/${show.id}/watched`, { body: { watched: false } });
    assert.equal((await json(`/api/items/${show.id}`)).episodes[0].watched, false);
  });

  test('ordinary accounts cannot manage the server and have their own history', async () => {
    const account = { username: 'guest', password: 'another long password' };
    await json('/api/users', { body: account });
    const response = await call('/api/login', { body: account, cookie: '' });
    const guest = response.headers.get('set-cookie')!.split(';')[0]!;
    assert.equal((await call('/api/users', { cookie: guest })).status, 403);
    assert.equal((await call('/api/scan', { method: 'POST', cookie: guest })).status, 403);
    const home = await json('/api/home', { cookie: guest });
    assert.notEqual(home.rows[0].title, 'Continue watching');
  });

  test('repeated wrong passwords are slowed down', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      statuses.push((await call('/api/login', { body: { username: 'admin', password: 'nope' }, cookie: '' })).status);
    }
    assert.deepEqual([statuses[0], statuses.at(-1)], [401, 429]);
  });

  test('the web files cannot be used to read other files', async () => {
    for (const path of ['/..%2f..%2fpackage.json', '/%2e%2e%2fpackage.json', '/assets/..%2f..%2fpackage.json']) {
      assert.doesNotMatch(await (await call(path)).text(), /devDependencies/, path);
    }
  });

  test('a missing media mount keeps the library', async () => {
    const movies = config.movieDirs[0]!;
    renameSync(movies, `${movies}-away`);
    await app.scanner.scan();
    assert.equal((await json('/api/scan')).counts.movies, 4);
    renameSync(`${movies}-away`, movies);
    rmSync(join(movies, 'Old Codec (2004)'), { recursive: true });
    await app.scanner.scan();
    assert.equal((await json('/api/scan')).counts.movies, 3);
  });

  test('signing out ends the session', async () => {
    await json('/api/logout', { method: 'POST' });
    assert.equal((await call('/api/home')).status, 401);
  });
});
