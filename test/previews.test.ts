import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { createApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import { openDatabase } from '../server/db.ts';
import { probe } from '../server/media.ts';
import { findTrailer, previewArgs, previewMoments } from '../server/previews.ts';

const root = mkdtempSync(join(tmpdir(), 'cincinnemi-previews-'));
after(() => rmSync(root, { recursive: true, force: true }));

const video = (path: string, seconds: number, size = '640x360') =>
  execFileSync('ffmpeg', [
    '-v', 'error', '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=24`, '-f', 'lavfi', '-i', 'sine', '-t', String(seconds),
    '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', path,
  ]);

test('previews show moments from across a film, but not its ending', () => {
  const film = previewMoments(6000);
  assert.equal(film.length, 6);
  assert.ok(film.every((m) => m.length === 5 && m.start >= 600 && m.start + m.length < 6000 * 0.65));
  assert.deepEqual(film.map((m) => m.start), [...film.map((m) => m.start)].sort((a, b) => a - b));
  assert.deepEqual(previewMoments(200), [{ start: 20, length: 30 }]);
  assert.deepEqual(previewMoments(30), [{ start: 0, length: 30 }]);
  assert.deepEqual(previewMoments(0), []);
});

test('clips are cut out and joined into one video', async () => {
  const source = join(root, 'source.mkv');
  video(source, 20);
  const output = join(root, 'joined.mp4');
  const options = { path: source, tonemap: false, encoder: 'software' as const, device: '', output };
  execFileSync('ffmpeg', previewArgs({ ...options, audio: 0, moments: [{ start: 2, length: 3 }, { start: 12, length: 4 }] }));
  const joined = await probe('ffprobe', output);
  assert.ok(Math.abs(joined.duration - 7) < 0.5, `lasts ${joined.duration} s`);
  assert.equal(joined.videoCodec, 'h264');
  assert.equal(joined.height, 360, 'small pictures are not enlarged');
  assert.equal(joined.audio[0]?.codec, 'aac');

  execFileSync('ffmpeg', previewArgs({ ...options, audio: null, moments: [{ start: 1, length: 2 }] }));
  assert.equal((await probe('ffprobe', output)).audio.length, 0);

  const card = previewArgs({ ...options, audio: 0, tonemap: true, encoder: 'vaapi', device: '/dev/dri/renderD128', moments: previewMoments(6000) });
  assert.equal(card.filter((arg) => arg === '-i').length, 6);
  assert.match(card.join(' '), /tonemap.*concat=n=6.*hwupload.*h264_vaapi/);
});

test('a trailer kept with a film is found', async () => {
  const at = (...parts: string[]) => join(root, 'trailers', ...parts);
  const make = (...parts: string[]) => {
    mkdirSync(at(...parts.slice(0, -1)), { recursive: true });
    writeFileSync(at(...parts), '');
    return at(...parts);
  };
  const heat = make('shared', 'Heat (1995).mkv');
  const ran = make('shared', 'Ran (1985).mkv');
  const heatTrailer = make('shared', 'Heat (1995)-trailer.mp4');
  make('shared', 'trailer.mp4');
  assert.equal(await findTrailer(heat), heatTrailer);
  assert.equal(await findTrailer(ran), null, 'a folder of several films has no say');

  const own = make('Alien (1979)', 'Alien.mkv');
  make('Alien (1979)', 'Alien.sample.mkv');
  assert.equal(await findTrailer(own), null);
  const inFolder = make('Alien (1979)', 'Trailers', 'official.mkv');
  assert.equal(await findTrailer(own), inFolder);
  const beside = make('Alien (1979)', 'trailer.mkv');
  assert.equal(await findTrailer(own), beside);
});

describe('previews on a running server', () => {
  const movies = join(root, 'movies');
  const shows = join(root, 'shows');
  const config = loadConfig({
    CINCINNEMI_DATA_DIR: join(root, 'data'),
    CINCINNEMI_MOVIES: movies,
    CINCINNEMI_SHOWS: shows,
    CINCINNEMI_VAAPI_DEVICE: join(root, 'no-such-device'),
  });
  let db: ReturnType<typeof openDatabase>;
  let app: Awaited<ReturnType<typeof createApp>>;
  let base = '';
  let cookie = '';
  const id = (kind: string) => (db.prepare('SELECT id FROM items WHERE kind = ?').get(kind) as { id: number }).id;
  const call = (path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST', headers = {}) =>
    fetch(base + path, {
      method,
      headers: { Cookie: cookie, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const json = async (path: string) => (await call(path)).json() as Promise<any>;
  const ready = async (item: number) => {
    for (let i = 0; i < 300; i++) {
      const state = await json(`/api/items/${item}/preview`);
      if (state.status === 'ready') return state.url as string;
      assert.equal(state.status, 'preparing');
      await sleep(100);
    }
    assert.fail('the preview was never ready');
  };

  before(async () => {
    mkdirSync(join(movies, 'Quiet (2020)'), { recursive: true });
    mkdirSync(join(shows, 'Signals', 'Season 1'), { recursive: true });
    video(join(movies, 'Quiet (2020)', 'Quiet (2020).mkv'), 12);
    video(join(shows, 'Signals', 'Season 1', 'Signals S01E01.mkv'), 6);
    db = openDatabase(config.dataDir);
    app = await createApp(db, config);
    await new Promise<void>((done) => app.server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    await app.scanner.scan();
    const setup = await call('/api/setup', { code: app.setupCode, username: 'boss', password: 'a long test password' });
    cookie = setup.headers.getSetCookie().map((h) => h.split(';')[0]).join('; ');
  });
  after(async () => {
    await app.close();
    db.close();
  });

  test('a preview is prepared and can be streamed', async () => {
    const url = await ready(id('movie'));
    const part = await call(url, undefined, 'GET', { Range: 'bytes=0-99' });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-type'), 'video/mp4');
    assert.equal((await part.arrayBuffer()).byteLength, 100);
    assert.equal((await fetch(base + url)).status, 401, 'only people who are signed in');
    assert.equal((await call('/api/previews/..%2Fcincinnemi.mp4')).status, 404);
  });

  test('a show is previewed with its first episode', async () => {
    const url = await ready(id('show'));
    assert.match(url, new RegExp(`/api/previews/${id('episode')}-`));
  });

  test('a replaced file gets a new preview and the old one goes away', async () => {
    const before = await ready(id('movie'));
    db.prepare("UPDATE items SET signature = 'changed' WHERE kind = 'movie'").run();
    const now = await ready(id('movie'));
    assert.notEqual(now, before);
    assert.equal(readdirSync(join(config.dataDir, 'previews')).filter((f) => f.startsWith(`${id('movie')}-`)).length, 1);
  });

  test('viewers and administrators can turn previews off', async () => {
    assert.equal((await call('/api/me', { preferences: { autoplayPreviews: 'no' } }, 'PATCH')).status, 400);
    assert.equal((await call('/api/me', { preferences: { autoplayPreviews: false } }, 'PATCH')).status, 200);
    assert.equal((await json('/api/status')).user.preferences.autoplayPreviews, false);
    assert.equal((await call('/api/settings', { previews: false }, 'PATCH')).status, 200);
    assert.deepEqual(await json(`/api/items/${id('movie')}/preview`), { status: 'unavailable', url: null });
  });

  test('wide pictures are sent no larger than needed', async () => {
    const picture = join(root, 'huge.jpg');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=3840x2160', '-frames:v', '1', picture]);
    db.prepare("UPDATE items SET backdrop = ? WHERE kind = 'movie'").run(picture);
    const [card] = await json('/api/movies');
    const width = async (url: string) => {
      const copy = join(root, 'received.jpg');
      writeFileSync(copy, Buffer.from(await (await call(url)).arrayBuffer()));
      return (await probe('ffprobe', copy)).width;
    };
    assert.equal(await width(card.thumb), 640);
    assert.equal(await width(card.backdrop), 1920);
    // Any other size asked for is answered with the screen-sized copy.
    assert.equal(await width(card.thumb.replace('w=640', 'w=7')), 1920);
    assert.equal(readdirSync(join(config.dataDir, 'thumbs')).length, 2);
  });

  test('surprises, and what counts as new', async () => {
    const card = await json('/api/surprise');
    assert.ok(['movie', 'show'].includes(card.kind));
    assert.equal(card.isNew, false, 'what filled the library at the start is not news');
    db.prepare("UPDATE items SET added_at = added_at - 5 * 86400000 WHERE kind != 'movie'").run();
    const movies = await json('/api/movies');
    assert.equal(movies[0].isNew, true);
  });
});
