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

test('Discover mixes movies and TV shows, and asks Sonarr for a show by its TheTVDB number', async () => {
  const asked: string[] = [];
  const fake = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    asked.push(`${init.method ?? 'GET'} ${url.hostname}${url.pathname}?${url.searchParams.get('with_genres') ?? ''}`);
    if (url.searchParams.has('region') || url.searchParams.has('watch_region')) {
      asked.push(`market ${url.pathname} ${url.searchParams.get('region') ?? url.searchParams.get('watch_region')}`);
    }
    if (url.hostname === 'sonarr.test') {
      if (url.pathname.endsWith('/series/lookup')) return Response.json([{ tvdbId: 99, title: 'Show', year: 2021 }]);
      if (url.pathname.endsWith('/qualityprofile')) return Response.json([{ id: 1, name: 'HD' }]);
      if (url.pathname.endsWith('/rootfolder')) return Response.json([{ path: '/tv' }]);
      return Response.json({});
    }
    const path = url.pathname.replace('/3', '');
    if (path === '/genre/movie/list') return Response.json({ genres: [{ id: 28, name: 'Action' }, { id: 27, name: 'Horror' }] });
    if (path === '/genre/tv/list') return Response.json({ genres: [{ id: 10759, name: 'Action & Adventure' }, { id: 18, name: 'Drama' }] });
    if (path === '/discover/movie') return Response.json({ results: [{ id: 1, title: 'A film', release_date: '2020-05-05', genre_ids: [28] }] });
    if (path === '/discover/tv') return Response.json({ results: [{ id: 2, name: 'A show', first_air_date: '2019-01-01', genre_ids: [10759] }] });
    if (path === '/tv/2/external_ids') return Response.json({ tvdb_id: 99 });
    return Response.json({ results: [] });
  }) as typeof fetch;
  const settings = loadConfig({
    CINCINNEMI_DATA_DIR: join(root, 'discover'),
    CINCINNEMI_RADARR_URL: 'http://radarr.test', CINCINNEMI_RADARR_KEY: 'key',
    CINCINNEMI_SONARR_URL: 'http://sonarr.test', CINCINNEMI_SONARR_KEY: 'key',
    CINCINNEMI_TMDB_KEY: 'tmdbkey',
  });
  const data = openDatabase(settings.dataDir);
  const server = await createApp(data, settings, { fetch: fake });
  await new Promise<void>((done) => server.server.listen(0, '127.0.0.1', done));
  const address = `http://127.0.0.1:${(server.server.address() as AddressInfo).port}`;
  try {
    const made = await fetch(`${address}/api/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'correct horse battery', code: server.setupCode }),
    });
    const signed = made.headers.getSetCookie().map((h) => h.split(';')[0]).join('; ');
    const get = async (path: string) => (await fetch(`${address}${path}`, { headers: { cookie: signed } })).json() as Promise<{
      types: string[]; type: string; genres: { id: number }[]; movies: { title: string; series: boolean; genres: string[] }[];
    }>;

    const both = await get('/api/discover?type=all&browse=popular&genre=28');
    assert.deepEqual(both.types, ['movie', 'tv', 'all']);
    assert.deepEqual(both.movies.map((m) => [m.title, m.series]), [['A film', false], ['A show', true]]);
    // Action is "Action & Adventure" among TV shows.
    assert.ok(asked.includes('GET api.themoviedb.org/3/discover/tv?10759'), asked.join());
    assert.deepEqual(both.movies[1]?.genres, ['Action & Adventure']);
    assert.deepEqual(both.genres.map((g) => g.id).sort(), [18, 27, 28]);

    // A genre that TV does not have leaves only films.
    const horror = await get('/api/discover?type=all&browse=popular&genre=27');
    assert.deepEqual(horror.movies.map((m) => m.title), ['A film']);

    // Released in Hungary: asked of movies by release, and of TV shows by where they can be watched.
    await get('/api/discover?type=all&browse=popular&market=hu');
    assert.ok(asked.includes('market /3/discover/movie HU') && asked.includes('market /3/discover/tv HU'), asked.join());

    const tv = await get('/api/discover?type=tv&browse=popular');
    assert.equal(tv.type, 'tv');
    assert.deepEqual(tv.movies.map((m) => m.title), ['A show']);

    const added = await fetch(`${address}/api/sonarr/add`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: signed },
      body: JSON.stringify({ tmdbId: 2 }),
    });
    assert.equal(added.status, 200, await added.clone().text());
    assert.equal(
      (data.prepare('SELECT tvdb_id, tmdb_id FROM sonarr_requests').get() as { tvdb_id: number; tmdb_id: number }).tmdb_id,
      2,
    );
  } finally {
    await server.close();
    data.close();
  }
});

test('series go to a TV show folder, never one inside the movie libraries', async () => {
  const { chooseFolder } = await import('../server/sonarr.ts');
  const libraries = { movies: ['/media/movies'], shows: ['/media/tv'] };
  const folders = [{ path: '/media/movies/series' }, { path: '/media/tv' }];
  assert.equal(chooseFolder(folders, libraries), '/media/tv');
  assert.equal(chooseFolder([{ path: '/media/movies' }, { path: '/data/other' }], libraries), '/data/other');
  assert.equal(chooseFolder([{ path: '/media/movies' }], libraries), '/media/movies');
  // Sonarr may see the disk under other paths, so the folder names are compared.
  const named = { movies: ['/mnt/Filmek'], shows: ['/mnt/Sorozatok'] };
  assert.equal(chooseFolder([{ path: '/data/Filmek' }, { path: '/data/Sorozatok' }], named), '/data/Sorozatok');
  assert.equal(chooseFolder([{ path: '/data/Filmek' }, { path: '/data/Other' }], named), '/data/Other');
});

test('episodes saved in a movie folder are found and moved to the TV show folder', async () => {
  const films = join(root, 'Filmek');
  const shows = join(root, 'Sorozatok');
  mkdirSync(join(films, 'The.Body.S01.1080p'), { recursive: true });
  mkdirSync(shows);
  writeFileSync(join(films, 'The.Body.S01.1080p', 'The.Body.S01E01.mkv'), 'a');
  writeFileSync(join(films, 'The.Body.S01.1080p', 'The.Body.S01E02.mkv'), 'bb');
  writeFileSync(join(films, 'Real Movie (2020).mkv'), 'film');
  const realFilms = realpathSync(films);
  const realShows = realpathSync(shows);
  db.prepare("INSERT INTO libraries (kind, path) VALUES ('movies', ?)").run(realFilms);
  db.prepare("INSERT INTO libraries (kind, path) VALUES ('shows', ?)").run(realShows);
  const add = (key: string, file: string, bytes: number) =>
    db.prepare("INSERT INTO items (kind, key, root, path, title, signature, added_at) VALUES ('movie', ?, ?, ?, ?, ?, 0)")
      .run(key, realFilms, join(realFilms, file), key, `${bytes}:0`);
  add('e1', 'The.Body.S01.1080p/The.Body.S01E01.mkv', 1);
  add('e2', 'The.Body.S01.1080p/The.Body.S01E02.mkv', 2);
  add('m1', 'Real Movie (2020).mkv', 4);

  const asAdmin = { cookie, 'Content-Type': 'application/json' };
  const seen = (await (await fetch(`${base}/api/storage/series`, { headers: asAdmin })).json()) as {
    found: { key: string; title: string; episodes: number; folder: boolean }[]; target: string;
  };
  assert.equal(seen.found.length, 1);
  assert.equal(seen.found[0]?.episodes, 2);
  assert.equal(seen.found[0]?.folder, true);
  assert.equal(seen.target, realShows);

  const refused = await fetch(`${base}/api/storage/series`, {
    method: 'POST', headers: asAdmin, body: JSON.stringify({ keys: [seen.found[0]!.key], to: films }),
  });
  assert.equal(refused.status, 400);

  const moved = await fetch(`${base}/api/storage/series`, {
    method: 'POST', headers: asAdmin, body: JSON.stringify({ keys: [seen.found[0]!.key], to: realShows }),
  });
  assert.equal(moved.status, 200, await moved.clone().text());
  assert.equal(existsSync(join(realShows, 'The.Body.S01.1080p', 'The.Body.S01E02.mkv')), true);
  assert.equal(existsSync(join(realFilms, 'The.Body.S01.1080p')), false);
  assert.equal(existsSync(join(realFilms, 'Real Movie (2020).mkv')), true);
  // The scan that follows a move is allowed to finish before the database closes.
  await new Promise((done) => setTimeout(done, 1500));
});

test('episodes can be deleted one by one or as a whole show, and empty folders go with them', async () => {
  const shows = join(root, 'TV');
  const realShows = (() => { mkdirSync(join(shows, 'Show', 'Season 1'), { recursive: true }); return realpathSync(shows); })();
  db.prepare("INSERT INTO libraries (kind, path) VALUES ('shows', ?)").run(realShows);
  const folder = join(realShows, 'Show', 'Season 1');
  for (const n of [1, 2]) writeFileSync(join(folder, `Show.S01E0${n}.mkv`), 'x'.repeat(n));
  writeFileSync(join(folder, 'Show.S01E01.srt'), 'sub');
  const showId = Number(
    db.prepare("INSERT INTO items (kind, key, root, title, added_at) VALUES ('show', 'show', ?, 'Show', 0)").run(realShows).lastInsertRowid,
  );
  const episode = (n: number) =>
    Number(
      db.prepare(
        "INSERT INTO items (kind, key, root, path, parent_id, season, episode, title, signature, added_at) VALUES ('episode', ?, ?, ?, ?, 1, ?, 'E', ?, 0)",
      ).run(`ep${n}`, realShows, join(folder, `Show.S01E0${n}.mkv`), showId, n, `${n}:0`).lastInsertRowid,
    );
  const [one, two] = [episode(1), episode(2)];
  const asAdmin = { cookie, 'Content-Type': 'application/json' };
  const del = (ids: number[]) =>
    fetch(`${base}/api/storage/episodes/delete`, { method: 'POST', headers: asAdmin, body: JSON.stringify({ ids }) });

  const report = (await (await fetch(`${base}/api/storage`, { headers: asAdmin })).json()) as {
    shows: { title: string; episodes: number; seasons: { episodes: unknown[] }[] }[];
  };
  const mine = report.shows.find((s) => s.title === 'Show');
  assert.equal(mine?.episodes, 2);

  assert.equal((await del([one])).status, 200);
  assert.equal(existsSync(join(folder, 'Show.S01E01.mkv')), false);
  assert.equal(existsSync(join(folder, 'Show.S01E01.srt')), false);
  assert.equal(existsSync(join(folder, 'Show.S01E02.mkv')), true);
  assert.ok(db.prepare('SELECT 1 FROM items WHERE id = ?').get(showId));

  assert.equal((await del([two])).status, 200);
  assert.equal(existsSync(join(realShows, 'Show')), false, 'the empty show folder goes too');
  assert.equal(db.prepare('SELECT 1 FROM items WHERE id = ?').get(showId), undefined);
  assert.equal((await del([two])).status, 404);
});
