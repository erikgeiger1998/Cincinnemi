import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, mock, test } from 'node:test';
import { createApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import { openDatabase } from '../server/db.ts';
import { possible } from '../server/matches.ts';
import type { Release } from '../server/releases.ts';

const release = (guid: string, language: string, rejections: string[] = [], more: Partial<Release> = {}): Release => ({
  guid, indexerId: 3, title: `Film.${guid}`, size: 4e9, seeders: 9, languages: [{ name: language }],
  quality: { quality: { name: 'WEBDL-1080p' } }, rejections, ...more,
});

test('other versions are offered with what is different about them, and wrong titles are not', () => {
  const found = possible([
    release('english', 'English', ['Hungarian is wanted, but found English'], { releaseWeight: 1 }),
    release('other-film', 'Hungarian', ['Unknown Movie']),
    release('disk', 'Hungarian', [], { quality: { quality: { name: 'BR-DISK' } } }),
    release('unmatched', 'Hungarian', [], { downloadAllowed: false }),
    release('huge', 'Hungarian', ['80 GB is larger than maximum allowed 10 GB'], { releaseWeight: 2 }),
    release('exact', 'Hungarian', [], { releaseWeight: 9 }),
  ]);
  assert.deepEqual(found.map((m) => [m.title, m.reasons.map((r) => r.kind), m.adminOnly]), [
    ['Film.exact', [], false], ['Film.english', ['language'], false], ['Film.huge', ['large'], true],
  ]);
});

test('for a season, only releases with missing episodes count', () => {
  const found = possible([
    release('have', 'English', [], { seasonNumber: 1, episodeNumbers: [1] }),
    release('miss', 'English', [], { seasonNumber: 1, episodeNumbers: [2] }),
    release('pack', 'English', [], { seasonNumber: 1, fullSeason: true }),
    release('other', 'English', [], { seasonNumber: 2, fullSeason: true }),
  ], { number: 1, missing: [2] });
  assert.deepEqual(found.map((m) => [m.title, m.episodes]), [['Film.miss', [2]], ['Film.pack', null]]);
});

describe('requests without an exact match', () => {
  const root = mkdtempSync(join(tmpdir(), 'cincinnemi-matches-'));
  const config = loadConfig({
    CINCINNEMI_DATA_DIR: join(root, 'data'),
    CINCINNEMI_RADARR_URL: 'http://radarr.test', CINCINNEMI_RADARR_KEY: 'key',
    CINCINNEMI_SONARR_URL: 'http://sonarr.test', CINCINNEMI_SONARR_KEY: 'key',
  });
  let db: ReturnType<typeof openDatabase>;
  let app: Awaited<ReturnType<typeof createApp>>;
  let base = '';
  const cookies = { admin: '', anna: '', bela: '' };
  type Person = keyof typeof cookies;

  let movie: { id: number; monitored: boolean; hasFile: boolean } | null = null;
  let series = false;
  let queue: object[] = [];
  let offers: Release[] = [];
  let seasonOffers: Record<number, Release[]> = {};
  let stuck = false;
  const log: string[] = [];

  const outside = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const path = url.pathname.replace('/api/v3', '');
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const isRadarr = url.hostname === 'radarr.test';
    if (method !== 'GET') log.push(`${method} ${path}${path === '/release' ? ` ${body.guid} ${body.indexerId}` : ''}${url.searchParams.has('removeFromClient') ? ' and from the client' : ''}`);
    const film = { ...movie, tmdbId: 50, title: 'A Film', year: 2002 };
    if (path === '/movie/lookup') return Response.json([film]);
    if (path === '/movie' && method === 'POST') movie = { id: 5, monitored: true, hasFile: false };
    if (path === '/movie') return Response.json(movie ? [film] : []);
    if (path === '/movie/5' && method === 'DELETE') { movie = null; return Response.json({}); }
    if (path === '/movie/5') return Response.json(film);
    const show = { ...(series ? { id: 7 } : {}), tvdbId: 70, title: 'A Show', year: 2001, statistics: { episodeFileCount: 1, episodeCount: 3 } };
    if (path === '/series/lookup') return Response.json([show]);
    if (path === '/series' && method === 'POST') series = true;
    if (path === '/series') return Response.json(series ? [show] : []);
    if (path === '/series/7') { series = false; return Response.json({}); }
    if (path === '/episode') {
      const aired = '2001-01-01T00:00:00Z';
      return Response.json([
        { id: 1, seasonNumber: 1, episodeNumber: 1, hasFile: true, monitored: true, airDateUtc: aired },
        { id: 2, seasonNumber: 1, episodeNumber: 2, hasFile: false, monitored: true, airDateUtc: aired },
        { id: 3, seasonNumber: 2, episodeNumber: 1, hasFile: false, monitored: true, airDateUtc: aired },
        { id: 4, seasonNumber: 3, episodeNumber: 1, hasFile: false, monitored: true, airDateUtc: '2999-01-01T00:00:00Z' },
      ]);
    }
    if (path === '/qualityprofile') return Response.json([{ id: 1, name: 'HD' }]);
    if (path === '/rootfolder') return Response.json([{ path: '/media' }]);
    if (path === '/release' && method === 'GET') {
      log.push(`search ${isRadarr ? 'movie' : `season ${url.searchParams.get('seasonNumber')}`}`);
      return Response.json(isRadarr ? offers : (seasonOffers[Number(url.searchParams.get('seasonNumber'))] ?? []));
    }
    if (path === '/queue') return Response.json({ records: queue });
    if (path.startsWith('/queue/')) {
      if (stuck) return new Response('{}', { status: 500 });
      queue = [];
    }
    return Response.json({});
  }) as typeof fetch;

  const call = (who: Person, path: string, method = 'GET', body?: unknown) =>
    fetch(base + path, {
      method, headers: { cookie: cookies[who], ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
    });
  const json = async (who: Person, path: string, method = 'GET', body?: unknown): Promise<any> => {
    const answer = await call(who, path, method, body);
    assert.equal(answer.status, 200, `${method} ${path}: ${await answer.clone().text()}`);
    return answer.json();
  };
  const keep = (answer: Response) => answer.headers.getSetCookie().map((h) => h.split(';')[0]).join('; ');
  const password = 'correct horse battery';
  const progress = async (who: Person, service = 'radarr') => (await json(who, `/api/${service}/requests`)).requests[0]?.progress;

  before(async () => {
    mock.timers.enable({ apis: ['Date'], now: Date.now() });
    db = openDatabase(config.dataDir);
    app = await createApp(db, config, { fetch: outside });
    await new Promise<void>((done) => app.server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    cookies.admin = keep(await call('admin', '/api/setup', 'POST', { username: 'admin', password, code: app.setupCode }));
    for (const who of ['anna', 'bela'] as const) {
      assert.equal((await call('admin', '/api/users', 'POST', { username: who, password })).status, 201);
      cookies[who] = keep(await call(who, '/api/login', 'POST', { username: who, password }));
    }
  });
  beforeEach(() => {
    movie = null; series = false; queue = []; offers = []; seasonOffers = {}; stuck = false; log.length = 0;
    db.exec('DELETE FROM radarr_requests; DELETE FROM sonarr_requests; DELETE FROM request_matches');
    // The limits on searching start afresh, and earlier searches are forgotten.
    mock.timers.setTime(Date.now() + 40 * 60_000);
  });
  after(async () => {
    await app.close();
    db.close();
    mock.timers.reset();
    rmSync(root, { recursive: true, force: true });
  });
  const ask = (who: Person = 'anna') => json(who, '/api/radarr/add', 'POST', { tmdbId: 50, title: 'A Film', year: 2002 });
  const wait = (ms: number) => mock.timers.setTime(Date.now() + ms);

  test('what else there is shows up in the lists, and one can be chosen', async () => {
    offers = [
      release('english', 'English', ['Hungarian is wanted, but found English']),
      release('huge', 'Hungarian', ['80 GB is larger than maximum allowed 10 GB'], { releaseWeight: 2 }),
    ];
    await ask();
    await app.lookForMatches();
    assert.ok(!log.includes('search movie'), 'Radarr has its turn first');
    assert.equal((await progress('anna')).matches, null);
    wait(61_000);
    await app.lookForMatches();
    await app.lookForMatches();
    assert.equal(log.filter((l) => l === 'search movie').length, 1, 'one look is enough');
    const summary = { count: 2, exact: false, seasons: null };
    assert.deepEqual((await progress('anna')).matches, summary);
    assert.deepEqual((await json('bela', '/api/discover/movie/50/status')).progress.matches, summary);
    assert.deepEqual((await json('anna', '/api/radarr/search?q=film')).movies[0].request, { id: 50, canCancel: true, matches: summary });
    assert.equal((await json('bela', '/api/radarr/search?q=film')).movies[0].request.canCancel, false);

    const path = '/api/radarr/requests/50/matches';
    assert.equal((await call('bela', path)).status, 403);
    const { matches } = await json('anna', path);
    assert.deepEqual(matches.map((m: { title: string; blocked: boolean }) => [m.title, m.blocked]), [['Film.english', false], ['Film.huge', true]]);
    // An address at an indexer can hold the administrator's key.
    assert.ok(!('guid' in matches[0]) && !('indexerId' in matches[0]));
    assert.equal((await call('bela', path, 'POST', { key: matches[0].key })).status, 403);
    assert.equal((await call('anna', path, 'POST', { key: matches[1].key })).status, 403, 'too large for a viewer');
    assert.equal((await call('anna', path, 'POST', { key: 'made-up' })).status, 409);
    await json('anna', path, 'POST', { key: matches[0].key });
    assert.ok(log.includes('POST /release english 3'), log.join());
    assert.equal((await progress('anna')).starting, true);
    assert.equal((await progress('anna')).matches, null);
    assert.equal((await call('anna', path, 'POST', { key: matches[0].key })).status, 409, 'only one download for a movie');
  });

  test('nothing at all is said to be 0 matches, until a new search', async () => {
    await ask();
    wait(61_000);
    await app.lookForMatches();
    assert.deepEqual((await progress('anna')).matches, { count: 0, exact: false, seasons: null });
    await json('anna', '/api/radarr/requests/50/retry', 'POST');
    assert.equal((await progress('anna')).matches, null);
  });

  test('cancelling stops the download too, and an administrator can cancel what was added in Radarr', async () => {
    movie = { id: 5, monitored: true, hasFile: false };
    queue = [{ id: 1, movieId: 5, size: 100, sizeleft: 50 }];
    assert.equal((await json('anna', '/api/discover/movie/50/status')).canCancel, false);
    assert.equal((await call('anna', '/api/radarr/requests/50', 'DELETE')).status, 404);
    assert.equal((await json('admin', '/api/discover/movie/50/status')).canCancel, true);
    stuck = true;
    assert.equal((await call('admin', '/api/radarr/requests/50', 'DELETE')).status, 502, 'a download that goes on is not hidden');
    assert.ok(movie);
    stuck = false;
    log.length = 0;
    await json('admin', '/api/radarr/requests/50', 'DELETE');
    assert.deepEqual(log, ['DELETE /queue/1 and from the client', 'DELETE /movie/5']);
    assert.equal((await json('admin', '/api/discover/movie/50/status')).progress, null);
    assert.equal((await call('admin', '/api/radarr/requests/50', 'DELETE')).status, 404);
  });

  test('a movie Radarr has but does not look for can be asked for again', async () => {
    movie = { id: 5, monitored: false, hasFile: false };
    assert.equal((await json('anna', '/api/discover/movie/50/status')).progress, null);
    assert.equal((await json('anna', '/api/radarr/search?q=film')).movies[0].requested, false);
  });

  test('a series is looked at season by season, and cancelling stops its downloads', async () => {
    seasonOffers = { 2: [release('s2', 'English', ['Bluray-1080p is not wanted in profile'], { seasonNumber: 2, fullSeason: true })] };
    assert.equal((await json('anna', '/api/sonarr/add', 'POST', { tvdbId: 70 })).id, 70);
    wait(61_000);
    await app.lookForMatches();
    assert.equal((await progress('anna', 'sonarr')).matches, null, 'nothing is said before every season was looked at');
    await app.lookForMatches();
    await app.lookForMatches();
    assert.deepEqual(log.filter((l) => l.startsWith('search')), ['search season 1', 'search season 2'], 'season 3 has not aired');
    assert.deepEqual((await progress('anna', 'sonarr')).matches, {
      count: 1, exact: false, seasons: [{ season: 1, count: 0 }, { season: 2, count: 1 }],
    });
    const path = '/api/sonarr/requests/70/matches';
    assert.deepEqual((await json('anna', path)).seasons, [1, 2]);
    const { matches } = await json('anna', `${path}?season=2`);
    await json('anna', path, 'POST', { key: matches[0].key, season: 2 });
    assert.ok(log.includes('POST /release s2 3'));

    queue = [{ id: 9, seriesId: 7, seasonNumber: 2, size: 100, sizeleft: 50 }];
    log.length = 0;
    await json('anna', '/api/sonarr/requests/70', 'DELETE');
    assert.deepEqual(log, ['DELETE /queue/9 and from the client', 'DELETE /series/7']);
  });
});
