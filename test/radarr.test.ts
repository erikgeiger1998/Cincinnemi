import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import { openDatabase } from '../server/db.ts';

const root = mkdtempSync(join(tmpdir(), 'cincinnemi-radarr-'));
const config = loadConfig({
  CINCINNEMI_DATA_DIR: join(root, 'data'),
  CINCINNEMI_RADARR_URL: 'http://radarr.test',
  CINCINNEMI_RADARR_KEY: 'key',
});
let db: ReturnType<typeof openDatabase>;
let app: Awaited<ReturnType<typeof createApp>>;
let base = '';
let cookie = '';

before(async () => {
  db = openDatabase(config.dataDir);
  app = await createApp(db, config, { fetch: (async () => new Response('[]', { status: 200 })) as typeof fetch });
  await new Promise<void>((done) => app.server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  const made = await fetch(`${base}/api/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'correct horse battery', code: app.setupCode }),
  });
  assert.equal(made.status, 200);
  cookie = made.headers.getSetCookie().map((h) => h.split(';')[0]).join('; ');
});

after(async () => {
  await app.close();
  db.close();
  rmSync(root, { recursive: true, force: true });
});

test('the requests list answers when Radarr is set up', async () => {
  db.prepare("INSERT INTO radarr_requests (tmdb_id, title, requested_at) VALUES (1, 'A film', 0)").run();
  const answer = await fetch(`${base}/api/radarr/requests`, { headers: { cookie } });
  assert.equal(answer.status, 200, await answer.clone().text());
  const body = (await answer.json()) as { enabled: boolean; requests: { title: string }[] };
  assert.equal(body.enabled, true);
  assert.equal(body.requests[0]?.title, 'A film');
});

test('an administrator sees the disk and what people did, and can delete a movie', async () => {
  const films = join(root, 'films');
  mkdirSync(films);
  writeFileSync(join(films, 'Gone.mkv'), 'video');
  db.prepare("INSERT INTO libraries (kind, path) VALUES ('movies', ?)").run(realpathSync(films));
  const id = Number(
    db
      .prepare("INSERT INTO items (kind, key, root, path, title, signature, added_at) VALUES ('movie', 'gone', ?, ?, 'Gone', '5:0', 0)")
      .run(realpathSync(films), join(realpathSync(films), 'Gone.mkv')).lastInsertRowid,
  );
  const get = async (path: string, init: RequestInit = {}) =>
    fetch(`${base}${path}`, { ...init, headers: { cookie, ...(init.headers as Record<string, string>) } });

  for (const path of ['/api/storage', '/api/activity', `/api/storage/movies/${id}`]) {
    assert.equal((await fetch(`${base}${path}`)).status, 401, path);
  }
  assert.equal((await get('/api/search?q=gone')).status, 200);
  const plan = (await (await get(`/api/storage/movies/${id}`)).json()) as { bytes: number };
  assert.equal(plan.bytes, 5);
  assert.equal((await get(`/api/storage/movies/${id}`, { method: 'DELETE' })).status, 200);
  assert.equal(existsSync(join(films, 'Gone.mkv')), false);
  assert.equal(db.prepare('SELECT 1 FROM items WHERE id = ?').get(id), undefined);

  const activity = (await (await get('/api/activity')).json()) as { history: { action: string; title: string }[] };
  const done = activity.history.map((entry) => `${entry.action} ${entry.title}`);
  assert.ok(done.includes('delete Gone'), done.join());
  assert.ok(done.includes('search gone'), done.join());
});

test('a series can be found in Sonarr, requested and followed', async () => {
  const sent: { method: string; url: string; body: unknown }[] = [];
  const series = {
    tvdbId: 7, tmdbId: 70, title: 'A show', year: 2020,
    images: [{ coverType: 'poster', remoteUrl: 'https://artworks.thetvdb.com/banners/posters/7-1.jpg' }],
  };
  let added = false;
  const sonarr = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? 'GET';
    sent.push({ method, url, body: init.body ? JSON.parse(String(init.body)) : undefined });
    if (url.includes('/series/lookup')) return Response.json([series]);
    if (url.endsWith('/qualityprofile')) return Response.json([{ id: 4, name: 'HD' }]);
    if (url.endsWith('/rootfolder')) return Response.json([{ path: '/tv' }]);
    if (url.endsWith('/series') && method === 'POST') {
      added = true;
      return Response.json({});
    }
    if (url.endsWith('/series')) {
      return Response.json(added ? [{ ...series, id: 1, statistics: { episodeFileCount: 0, episodeCount: 10 } }] : []);
    }
    return Response.json({ records: added ? [{ seriesId: 1, size: 100, sizeleft: 25 }] : [] });
  }) as typeof fetch;

  const settings = loadConfig({
    CINCINNEMI_DATA_DIR: join(root, 'sonarr'),
    CINCINNEMI_SONARR_URL: 'http://sonarr.test',
    CINCINNEMI_SONARR_KEY: 'key',
  });
  const data = openDatabase(settings.dataDir);
  const server = await createApp(data, settings, { fetch: sonarr });
  await new Promise<void>((done) => server.server.listen(0, '127.0.0.1', done));
  const address = `http://127.0.0.1:${(server.server.address() as AddressInfo).port}`;
  try {
    const json = { 'Content-Type': 'application/json' };
    const made = await fetch(`${address}/api/setup`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ username: 'admin', password: 'correct horse battery', code: server.setupCode }),
    });
    const signed = made.headers.getSetCookie().map((h) => h.split(';')[0]).join('; ');
    const get = async (path: string) => (await fetch(`${address}${path}`, { headers: { cookie: signed } })).json();

    const found = (await get('/api/sonarr/search?q=show')) as { series: { tvdbId: number; poster: string }[] };
    assert.equal(found.series[0]?.tvdbId, 7);
    assert.equal(found.series[0]?.poster, '/api/sonarr/poster?p=%2Fbanners%2Fposters%2F7-1.jpg');

    const asked = await fetch(`${address}/api/sonarr/add`, {
      method: 'POST',
      headers: { ...json, cookie: signed },
      body: JSON.stringify({ tvdbId: 7 }),
    });
    assert.equal(asked.status, 200, await asked.clone().text());
    const post = sent.find((s) => s.method === 'POST' && s.url.endsWith('/api/v3/series'))?.body as Record<string, unknown>;
    assert.equal(post.rootFolderPath, '/tv');
    assert.equal(post.qualityProfileId, 4);
    assert.deepEqual(post.addOptions, { monitor: 'all', searchForMissingEpisodes: true });

    const list = (await get('/api/sonarr/requests')) as { requests: { title: string; progress: object }[] };
    assert.equal(list.requests[0]?.title, 'A show');
    assert.deepEqual(list.requests[0]?.progress, { state: 'downloading', percent: 75, have: 0, total: 10 });
  } finally {
    await server.close();
    data.close();
  }
});
