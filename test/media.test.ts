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
import { attachment, copyArgs } from '../server/downloads.ts';
import { detectHardware, deviceArgs, encoderOrder, videoArgs } from '../server/hardware.ts';
import { probe } from '../server/media.ts';
import { hlsArgs, Transcoder } from '../server/playback.ts';
import { chooseBackdrop, chooseLogo, chooseTrailer } from '../server/tmdb.ts';

const image = (file_path: string, iso_639_1: string | null, vote_average = 0, width = 1920) => ({
  file_path, iso_639_1, vote_average, width,
});

test('official artwork is chosen in the right language', () => {
  const backdrops = [image('/lettered.jpg', 'en', 9), image('/small.jpg', null, 8, 1280), image('/large.jpg', null, 5)];
  assert.equal(chooseBackdrop(backdrops), '/large.jpg');
  assert.equal(chooseBackdrop([image('/lettered.jpg', 'en')]), null);
  const logos = [image('/en.png', 'en', 5), image('/hu.png', 'hu', 1), image('/vector.svg', 'ro', 9)];
  assert.equal(chooseLogo(logos, 'hu'), '/hu.png');
  assert.equal(chooseLogo(logos, 'ro'), '/en.png', 'vector files are skipped');
  assert.equal(chooseLogo([], 'hu'), null);
});

test('the best trailer is an official one in the viewer’s language', () => {
  const video = (key: string, over: Record<string, unknown> = {}) => ({
    key, site: 'YouTube', type: 'Trailer', iso_639_1: 'en', ...over,
  });
  const videos = [
    video('teaser000', { type: 'Teaser', iso_639_1: 'hu' }),
    video('english00'),
    video('official0', { official: true }),
    video('magyar000', { iso_639_1: 'hu' }),
    video('vimeo0000', { site: 'Vimeo', iso_639_1: 'hu' }),
    video('"><script', { iso_639_1: 'hu', official: true }),
    video('featurette', { type: 'Featurette' }),
  ];
  assert.equal(chooseTrailer(videos, 'hu'), 'magyar000');
  assert.equal(chooseTrailer(videos, 'ro'), 'official0');
  assert.equal(chooseTrailer([video('x', { site: 'Vimeo' })], 'en'), null);
});

test('conversion arguments for the processor and the graphics card', () => {
  const working = { available: true, message: '' };
  assert.deepEqual(encoderOrder({ available: false, message: '' }, true), ['software']);
  assert.deepEqual(encoderOrder(working, false), ['vaapi', 'vaapi-dl', 'vaapi-soft', 'software']);
  assert.deepEqual(encoderOrder(working, true), ['vaapi-hdr', 'vaapi', 'vaapi-dl', 'vaapi-soft', 'software']);
  // A card that cannot scale 10-bit video still encodes: the processor only scales (and decodes).
  const soft = videoArgs('vaapi-soft', { height: 1080, crf: 22, bitrate: 8 }).join(' ');
  assert.match(soft, /scale=.*format=nv12,hwupload.*h264_vaapi/);
  assert.ok(!soft.includes('scale_vaapi'));
  assert.deepEqual(deviceArgs('vaapi-soft', '/dev/dri/renderD128').includes('-hwaccel'), false);
  assert.match(videoArgs('vaapi-dl', { height: 1080, crf: 22, bitrate: 8 }).join(' '), /hwdownload.*hwupload.*h264_vaapi/);
  assert.ok(videoArgs('software', { height: 720, crf: 23, bitrate: 4 }).includes('libx264'));
  assert.match(videoArgs('vaapi-hdr', { height: 1080, crf: 22, bitrate: 8 }).join(' '), /tonemap_vaapi.*h264_vaapi/);

  const item = { id: 1, path: '/m/a.mkv', duration: 10, videoCodec: 'hevc', pixelFormat: null, height: 2160, audio: [] };
  const card = hlsArgs({ item, start: 5, audioIndex: 0, copyVideo: false, output: '/o', encoder: 'vaapi', device: '/dev/dri/renderD128' });
  assert.ok(card.indexOf('-hwaccel') < card.indexOf('-i'), 'decoding options come before the input');
  assert.ok(card.includes('vaapi=va:/dev/dri/renderD128'));
  const copied = hlsArgs({ item, start: 0, audioIndex: 0, copyVideo: true, output: '/o', encoder: 'vaapi' });
  assert.ok(!copied.includes('-hwaccel'), 'copied video needs no graphics card');
  const low = hlsArgs({ item, start: 0, audioIndex: 0, copyVideo: false, output: '/o', quality: '480' });
  assert.ok(low.includes('1.5M') && low.join(' ').includes('min(480,'), 'a lower quality is smaller and cheaper');
  const source = { id: 1, path: '/m/a.mkv', duration: 10, hdr: false, audioIndex: 1, sound: 1 };
  assert.ok(copyArgs(source, 'software', '', '/o.mp4').includes('0:a:1?'));
});

test('download names are safe in headers', () => {
  assert.equal(
    attachment('Szemtől "szemben"\r\n/..(1995).mkv'),
    `attachment; filename="Szemtol szemben ..(1995).mkv"; filename*=UTF-8''Szemt%C5%91l%20szemben%20..%281995%29.mkv`,
  );
});

describe('graphics card, HDR and downloads', () => {
  const root = mkdtempSync(join(tmpdir(), 'cincinnemi-media-'));
  const movies = join(root, 'movies');
  const config = loadConfig({
    CINCINNEMI_DATA_DIR: join(root, 'data'),
    CINCINNEMI_MOVIES: movies,
    CINCINNEMI_VAAPI_DEVICE: join(root, 'no-such-device'),
  });
  let db: ReturnType<typeof openDatabase>;
  let app: Awaited<ReturnType<typeof createApp>>;
  let base = '';
  let cookie = '';
  let id = 0;

  const call = (path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST', who = cookie) =>
    fetch(base + path, {
      method,
      headers: { Cookie: who, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const cookies = (response: Response) => response.headers.getSetCookie().map((h) => h.split(';')[0]).join('; ');
  const info = async (who = cookie) => (await call(`/api/items/${id}/download`, undefined, 'GET', who)).json() as Promise<any>;
  const ready = async () => {
    for (let i = 0; i < 200; i++) {
      const { copy } = await info();
      if (copy?.status === 'ready') return copy;
      assert.notEqual(copy?.status, 'failed');
      await sleep(100);
    }
    assert.fail('the copy was never ready');
  };

  before(async () => {
    const folder = join(movies, 'Árvíz (2020)');
    mkdirSync(folder, { recursive: true });
    execFileSync('ffmpeg', [
      '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1600x900:rate=24', '-f', 'lavfi', '-i', 'sine', '-t', '12',
      '-vf', 'format=yuv420p,setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'ac3',
      join(folder, 'Árvíz (2020).mkv'),
    ]);
    writeFileSync(join(folder, 'Árvíz (2020).hu.srt'), '1\n00:00:01,000 --> 00:00:02,000\nSzia\n');
    db = openDatabase(config.dataDir);
    app = await createApp(db, config);
    await new Promise<void>((done) => app.server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    await app.scanner.scan();
    cookie = cookies(await call('/api/setup', { code: app.setupCode, username: 'boss', password: 'a long test password' }));
    id = (db.prepare('SELECT id FROM items').get() as { id: number }).id;
  });

  after(async () => {
    await app.close();
    db.close();
    rmSync(root, { recursive: true, force: true });
  });

  test('HDR video is recognised', async () => {
    const path = (db.prepare('SELECT path FROM items').get() as { path: string }).path;
    assert.equal((await probe(config.ffprobe, path)).hdr, true);
    assert.equal((db.prepare('SELECT hdr FROM items').get() as { hdr: number }).hdr, 1);
  });

  test('a missing graphics card is reported to the administrator', async () => {
    assert.equal((await detectHardware(config)).available, false);
    const settings = (await (await call('/api/settings')).json()) as any;
    assert.match(settings.hardware.message, /No graphics device/);
    const off = (await (await call('/api/settings', { hwaccel: 'off' }, 'PATCH')).json()) as any;
    assert.equal(off.hardware.message, 'Turned off.');
    assert.equal((await call('/api/settings', { hwaccel: 'nvenc' }, 'PATCH')).status, 400);
  });

  test('when the graphics card fails, the processor takes over', async () => {
    const transcoder = new Transcoder({ ...config, dataDir: join(root, 'fallback') }, undefined, () => ({
      available: true, message: 'pretend',
    }));
    await transcoder.prepare();
    const row = db.prepare('SELECT path FROM items').get() as { path: string };
    const item = { id, path: row.path, duration: 12, videoCodec: 'h264', pixelFormat: 'yuv420p', height: 900, audio: [], hdr: true };
    const stream = await transcoder.start(1, item, 0, 0, false);
    assert.equal(stream.accelerated, false);
    assert.ok(transcoder.touch(stream.sessionId, 1));
    assert.equal(readdirSync(join(root, 'fallback', 'transcodes')).length, 1, 'failed attempts are removed');
    await transcoder.close();
  });

  test('the original file and its subtitles can be saved', async () => {
    assert.equal((await call(`/api/items/${id}/download/original`, undefined, 'GET', '')).status, 401);
    const details = await info();
    assert.deepEqual([details.allowed, details.name, details.container, details.copy], [true, 'Árvíz (2020)', 'MKV', null]);
    const response = await call(`/api/items/${id}/download/original`);
    assert.match(response.headers.get('content-disposition')!, /attachment; filename="Arviz \(2020\)\.mkv"/);
    assert.equal((await response.arrayBuffer()).byteLength, details.size);
    const subtitles = await call(`/api/subtitles/${id}/${details.subtitles[0].id}?download=1`);
    assert.match(subtitles.headers.get('content-disposition')!, /\.hu\.vtt/);
  });

  test('a smaller copy is prepared, shared and removed', async () => {
    assert.equal((await call(`/api/items/${id}/download/copy/file`)).status, 404);
    assert.equal((await call(`/api/items/${id}/download/copy`, {})).status, 202);
    const copy = await ready();
    assert.ok(copy.size > 1000);
    const file = await call(`/api/items/${id}/download/copy/file`);
    assert.match(file.headers.get('content-disposition')!, /\.mp4/);
    const local = join(root, 'saved.mp4');
    writeFileSync(local, Buffer.from(await file.arrayBuffer()));
    const saved = await probe(config.ffprobe, local);
    assert.deepEqual([saved.videoCodec, saved.height, saved.audio[0]!.codec], ['h264', 720, 'aac']);

    await call('/api/users', { username: 'guest', password: 'another long password' });
    const guest = cookies(await call('/api/login', { username: 'guest', password: 'another long password' }, 'POST', ''));
    assert.equal((await info(guest)).copy, null, 'each person asks for their own');
    await call(`/api/items/${id}/download/copy`, {}, 'POST', guest);
    assert.equal((await info(guest)).copy.status, 'ready', 'an existing copy is reused');
    await call(`/api/items/${id}/download/copy`, undefined, 'DELETE');
    assert.equal((await info()).copy, null);
    assert.equal((await info(guest)).copy.status, 'ready');
    await call(`/api/items/${id}/download/copy`, undefined, 'DELETE', guest);
    assert.deepEqual(readdirSync(join(config.dataDir, 'downloads')), []);
  });

  test('downloads can be switched off', async () => {
    await call('/api/settings', { allowDownloads: false }, 'PATCH');
    assert.equal((await info()).allowed, false);
    for (const path of ['download/original', 'download/copy/file']) {
      assert.equal((await call(`/api/items/${id}/${path}`)).status, 403, path);
    }
    assert.equal((await call(`/api/items/${id}/download/copy`, {})).status, 403);
    assert.equal((await call(`/api/subtitles/${id}/0?download=1`)).status, 403);
    assert.equal((await call(`/api/subtitles/${id}/0`)).status, 200, 'watching still works');
    assert.equal(((await (await call('/api/status')).json()) as any).downloads, false);
  });

  test('the sound of a film is available by itself, from any place', async () => {
    const samples = async (query: string) => {
      const answer = await call(`/api/sound/${id}?${query}`);
      assert.equal(answer.status, 200);
      return (await answer.arrayBuffer()).byteLength / 4 / 48_000;
    };
    assert.ok(Math.abs((await samples('audio=0&at=0')) - 12) < 0.15);
    assert.ok(Math.abs((await samples('audio=0&at=9.5')) - 2.5) < 0.15);
    assert.equal((await call(`/api/sound/${id}?at=-1`)).status, 400);
    assert.equal((await call('/api/sound/999?at=0')).status, 404);
    assert.equal((await call(`/api/sound/${id}?at=0`, undefined, 'GET', '')).status, 401);
  });

  test('the picture of a film is available by itself, for a page that draws it', async () => {
    const { FlvReader } = await import('../web/src/drawnFilm.ts');
    const pictures = async (at: number) => {
      const answer = await call(`/api/picture/${id}?audio=0&at=${at}&player=a`);
      assert.equal(answer.status, 200);
      return new FlvReader().push(new Uint8Array(await answer.arrayBuffer()));
    };
    const all = await pictures(0);
    assert.equal(all[0]!.config, true);
    assert.equal(all.length - 1, 12 * 24);
    assert.ok(all[1]!.key && all[1]!.at < 0.1);
    assert.ok(Math.abs((await pictures(9)).at(-1)!.at - 3) < 0.15);
    assert.equal((await call(`/api/picture/${id}?at=-1`)).status, 400);
    assert.equal((await call('/api/picture/999?at=0')).status, 404);
    assert.equal((await call(`/api/picture/${id}?at=0`, undefined, 'GET', '')).status, 401);
    const plan = (await (await call(`/api/play/${id}`, { drawn: true, caps: {} })).json()) as any;
    assert.deepEqual([plan.mode, plan.sessionId, plan.start], ['direct', null, 0]);
  });

  test('only the trailer site may be embedded', async () => {
    const policy = (await call('/api/health')).headers.get('content-security-policy')!;
    assert.match(policy, /frame-src https:\/\/www\.youtube-nocookie\.com/);
    assert.match(policy, /default-src 'self'/);
    assert.match(policy, /frame-src https:\/\/www\.youtube-nocookie\.com 'self'$/);
    assert.match(policy, /frame-ancestors 'self';/, 'no other site may frame it');
    assert.match(policy, /media-src 'self' blob: ext:;/, 'the television app may show an HDMI input');
  });
});
