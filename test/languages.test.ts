import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { createApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import { openDatabase } from '../server/db.ts';
import { bestByLanguage, chooseForSeason, type Release } from '../server/releases.ts';
import { describeAudio } from '../server/tracks.ts';

const release = (guid: string, languages: string[], more: Partial<Release> = {}): Release => ({
  guid, indexerId: 1, size: 1000, languages: languages.map((name) => ({ name })), quality: { quality: { name: 'WEBDL-1080p' } }, ...more,
});

test('the best suitable release is chosen for each language', () => {
  const best = bestByLanguage([
    release('late', ['English'], { releaseWeight: 5 }),
    release('huge', ['English'], { releaseWeight: 0, rejections: ['40 GB is larger than maximum allowed 10 GB'] }),
    // The file that is here, and a profile for another language, are no reason to refuse.
    release('early', ['English', 'Hungarian'], { releaseWeight: 1, rejections: ['Existing file meets cutoff: WEBDL-1080p'] }),
    release('odd', ['Unknown'], { releaseWeight: 2 }),
  ]);
  assert.deepEqual([...best].map(([code, r]) => [code, r.guid]), [['en', 'early'], ['hu', 'early']]);
});

test('a season is one download when there is one, or else single episodes', () => {
  const need = () => [1, 2, 3];
  const single = (n: number, weight: number) =>
    release(`e${n}-${weight}`, ['English'], { mappedEpisodeNumbers: [n], mappedSeasonNumber: 1, releaseWeight: weight });
  const pack = release('pack', ['English'], { fullSeason: true, mappedSeasonNumber: 1, releaseWeight: 9 });
  const other = release('s2', ['German'], { fullSeason: true, mappedSeasonNumber: 2 });
  assert.deepEqual(chooseForSeason([single(1, 1), pack, other], 1, need).get('en')?.releases.map((r) => r.release.guid), ['pack']);
  const parts = chooseForSeason([single(1, 3), single(1, 1), single(3, 2), other], 1, need);
  assert.deepEqual([...parts.keys()], ['en']);
  assert.deepEqual(parts.get('en')?.releases.map((r) => r.release.guid), ['e1-1', 'e3-2']);
  assert.deepEqual(parts.get('en')?.episodes, [1, 3]);
});

test('audio tracks are named by their language', () => {
  const track = (language: string | null, title: string | null) => ({ index: 0, codec: 'aac', language, title, channels: 2, isDefault: false });
  const names = (locale: string) =>
    describeAudio([track('hun', 'Magyar'), track('eng', 'Commentary'), track('eng', null), track('eng', null), track('und', null)], locale).map((t) => t.title);
  assert.deepEqual(names('en'), ['Hungarian', 'English · Commentary', 'English', 'English 2', 'Unknown language']);
  assert.equal(names('hu')[0], 'Magyar');
});

describe('a second language next to the first', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'cincinnemi-languages-')));
  const movies = join(root, 'movies');
  const shows = join(root, 'tv');
  const clips = join(root, 'clips');
  const film = join(movies, 'A Film (2020)');
  const season = join(shows, 'A Show', 'Season 1');
  const config = loadConfig({
    CINCINNEMI_DATA_DIR: join(root, 'data'), CINCINNEMI_MOVIES: movies, CINCINNEMI_SHOWS: shows,
    CINCINNEMI_RADARR_URL: 'http://radarr.test', CINCINNEMI_RADARR_KEY: 'key',
    CINCINNEMI_SONARR_URL: 'http://sonarr.test', CINCINNEMI_SONARR_KEY: 'key',
  });
  let db: ReturnType<typeof openDatabase>;
  let app: Awaited<ReturnType<typeof createApp>>;
  let base = '';
  let cookie = '';

  const clip = (name: string, language: string) =>
    execFileSync('ffmpeg', [
      '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=10', '-f', 'lavfi', '-i', 'sine=frequency=440',
      '-t', '12', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
      ...(language ? ['-metadata:s:a:0', `language=${language}`] : []), join(clips, name),
    ]);

  // Radarr and Sonarr keep one file for each title, and delete it when they put another in its place.
  const radarr = {
    file: join(film, 'A.Film.2020.mkv') as string | null, monitored: true, queue: [] as object[], failGrab: false,
    offers: [release('en-1', ['English'])],
    import(from: string, name: string) {
      if (this.file && existsSync(this.file)) rmSync(this.file);
      this.file = join(film, name);
      copyFileSync(join(clips, from), this.file);
      this.queue = [];
    },
  };
  const episodes = [1, 2].map((n) => ({
    id: 100 + n, seasonNumber: 1, episodeNumber: n, monitored: true, file: join(season, `A Show S01E0${n}.mkv`) as string | null,
  }));
  const sonarr = { queue: [] as object[], offers: [release('pack', ['English'], { fullSeason: true, mappedSeasonNumber: 1 })] };
  const grabbed: string[] = [];

  const outside = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const path = url.pathname.replace('/api/v3', '');
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const isRadarr = url.hostname === 'radarr.test';
    const movie = {
      id: 5, tmdbId: 50, title: 'A Film', monitored: radarr.monitored, hasFile: radarr.file !== null,
      movieFile: radarr.file ? { path: `/data${radarr.file.slice(root.length)}` } : undefined,
    };
    if (path === '/movie' || path === '/movie/lookup') return Response.json([movie]);
    if (path === '/movie/5') {
      if (method === 'PUT') radarr.monitored = body.monitored;
      return Response.json(movie);
    }
    if (path === '/series') return Response.json([{ id: 7, tvdbId: 70, title: 'A Show', path: '/data/tv/A Show' }]);
    if (path === '/episode/monitor') {
      for (const e of episodes) if (body.episodeIds.includes(e.id)) e.monitored = body.monitored;
      return Response.json({});
    }
    if (path === '/episode') {
      return Response.json(episodes.map(({ file, ...e }) => ({ ...e, hasFile: file !== null, episodeFile: file ? { path: file } : undefined })));
    }
    if (path === '/command') {
      if (body.name === 'RescanMovie') {
        const there = existsSync(film) ? readdirSync(film).filter((n) => n.endsWith('.mkv') && !n.startsWith('.')) : [];
        radarr.file = there[0] ? join(film, there[0]) : null;
      }
      if (body.name === 'RescanSeries') {
        for (const e of episodes) {
          const there = readdirSync(season).find((n) => n.includes(`E0${e.episodeNumber}`) && n.endsWith('.mkv'));
          e.file = there ? join(season, there) : null;
        }
      }
      return Response.json({});
    }
    if (path === '/release' && method === 'GET') return Response.json(isRadarr ? radarr.offers : sonarr.offers);
    if (path === '/release') {
      if (radarr.failGrab) return new Response('{}', { status: 409 });
      grabbed.push(body.guid);
      if (isRadarr) radarr.queue = [{ id: 1, movieId: 5, size: 100, sizeleft: 40 }];
      else sonarr.queue = episodes.map((e) => ({ id: e.id, seriesId: 7, seasonNumber: 1, episodeId: e.id, size: 100, sizeleft: 50 }));
      return Response.json({});
    }
    if (path === '/queue') return Response.json({ records: isRadarr ? radarr.queue : sonarr.queue });
    if (path.startsWith('/queue/')) {
      if (isRadarr) radarr.queue = [];
      else sonarr.queue = [];
      return Response.json({});
    }
    throw new Error(`Unexpected ${method} ${url}`);
  }) as typeof fetch;

  const call = (path: string, method = 'GET', body?: unknown) =>
    fetch(base + path, {
      method, headers: { cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
    });
  const json = async (path: string, method = 'GET', body?: unknown): Promise<any> => {
    const answer = await call(path, method, body);
    assert.equal(answer.status, 200, `${method} ${path}: ${await answer.clone().text()}`);
    return answer.json();
  };
  const caps = { mkv: true };
  const play = async (id: number, audio?: number) => {
    const answer = await json(`/api/play/${id}`, 'POST', { audio, position: 3, caps });
    return { ...answer, bytes: Buffer.from(await (await call(answer.url)).arrayBuffer()) };
  };
  const movieId = () => (db.prepare("SELECT id FROM items WHERE kind = 'movie' AND path LIKE ? || '/%'").all(film) as { id: number }[]).map((r) => r.id);

  before(async () => {
    for (const folder of [film, season, clips]) mkdirSync(folder, { recursive: true });
    clip('hu.mkv', 'hun');
    clip('en.mkv', 'eng');
    clip('none.mkv', '');
    copyFileSync(join(clips, 'hu.mkv'), radarr.file!);
    for (const e of episodes) copyFileSync(join(clips, 'hu.mkv'), e.file!);
    db = openDatabase(config.dataDir);
    app = await createApp(db, config, { fetch: outside });
    await new Promise<void>((done) => app.server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    const made = await call('/api/setup', 'POST', { username: 'admin', password: 'correct horse battery', code: app.setupCode });
    cookie = made.headers.getSetCookie().map((h) => h.split(';')[0]).join('; ');
    await app.scanner.scan();
    db.prepare("UPDATE items SET tmdb_id = 50 WHERE kind = 'movie'").run();
  });
  after(async () => {
    await app.close();
    db.close();
    rmSync(root, { recursive: true, force: true });
  });

  test('two files in one folder are one movie only when their languages differ', async () => {
    const folder = join(movies, 'Pair (2001)');
    const parts = join(movies, 'Parts (2002)');
    mkdirSync(folder);
    mkdirSync(parts);
    copyFileSync(join(clips, 'hu.mkv'), join(folder, 'Pair.2001.1080p.HUN.mkv'));
    copyFileSync(join(clips, 'en.mkv'), join(folder, 'Pair.2001.1080p.ENG.mkv'));
    copyFileSync(join(clips, 'hu.mkv'), join(parts, 'Parts.2002.1080p.HUN.mkv'));
    copyFileSync(join(clips, 'hu.mkv'), join(parts, 'Parts.2002.720p.HUN.mkv'));
    await app.scanner.scan();
    const list = (await json('/api/movies')) as { title: string; languages: string[] }[];
    assert.deepEqual(list.filter((m) => m.title === 'Pair').map((m) => [...m.languages].sort()), [['en', 'hu']]);
    assert.equal(list.filter((m) => m.title === 'Parts').length, 2);
  });

  test('a season keeps its first language next to the other', async () => {
    const show = (db.prepare("SELECT id FROM items WHERE kind = 'show'").get() as { id: number }).id;
    const { offers } = await json(`/api/items/${show}/languages/check`, 'POST', { season: 1 });
    assert.deepEqual([offers[0].language, offers[0].episodes, offers[0].of], ['en', 2, 2]);
    await json(`/api/items/${show}/languages`, 'POST', { season: 1, language: 'en' });
    assert.equal(grabbed.at(-1), 'pack');
    assert.ok(episodes.every((e) => !e.monitored));
    assert.equal((await json(`/api/items/${show}/languages?season=1`)).requests[0].percent, 50);
    for (const e of episodes) {
      e.file = join(season, `A.Show.S01E0${e.episodeNumber}.ENG.mkv`);
      copyFileSync(join(clips, 'en.mkv'), e.file);
    }
    sonarr.queue = [];
    await app.scanner.scan();
    await app.followLanguages();
    const status = await json(`/api/items/${show}/languages?season=1`);
    assert.deepEqual(status.spoken, [{ language: 'hu', episodes: 2 }, { language: 'en', episodes: 2 }]);
    assert.deepEqual(status.requests, []);
    const detail = await json(`/api/items/${show}`);
    assert.equal(detail.episodes.length, 2);
    assert.deepEqual((await play(detail.episodes[1].id, 1)).bytes, readFileSync(join(clips, 'en.mkv')));

    const stored = (await json('/api/storage')).shows[0].seasons[0].episodes[0];
    assert.equal(stored.files.find((f: { hidden: string | null }) => f.hidden).hidden, join('A Show', 'Season 1', '.languages', 'hu'));
    await call('/api/storage/episodes/delete', 'POST', { ids: detail.episodes.map((e: { id: number }) => e.id) });
    assert.equal(existsSync(dirname(season)), false, 'the hidden files are deleted too');
  });

  test('a failed download puts the file back', async () => {
    const [id] = movieId();
    assert.equal((await call(`/api/items/${id}/languages`, 'POST', { language: 'en' })).status, 409, 'needs a check first');
    const { offers } = await json(`/api/items/${id}/languages/check`, 'POST', {});
    assert.deepEqual(offers.map((o: { language: string }) => o.language), ['en']);
    radarr.failGrab = true;
    assert.equal((await call(`/api/items/${id}/languages`, 'POST', { language: 'en' })).status, 502);
    radarr.failGrab = false;
    assert.deepEqual(readdirSync(film), ['A.Film.2020.mkv']);
    assert.equal((db.prepare('SELECT path FROM items WHERE id = ?').get(id!) as { path: string }).path, join(film, 'A.Film.2020.mkv'));
  });

  test('cancelling puts the file back', async () => {
    const [id] = movieId();
    await json(`/api/items/${id}/languages`, 'POST', { language: 'en' });
    assert.ok(existsSync(join(film, '.languages/hu/A.Film.2020.mkv')));
    assert.equal(radarr.monitored, false, 'Radarr does not fetch the movie again by itself');
    const { requests } = await json(`/api/items/${id}/languages`);
    assert.deepEqual([requests[0].state, requests[0].percent], ['downloading', 60]);
    assert.equal((await call(`/api/items/${id}/languages`, 'POST', { language: 'en' })).status, 409, 'one at a time');
    await json(`/api/items/${id}/languages/${requests[0].id}`, 'DELETE');
    await app.scanner.scan();
    assert.deepEqual(readdirSync(film), ['A.Film.2020.mkv']);
    assert.deepEqual(movieId(), [id]);
  });

  test('a movie keeps its first language, its progress and its place in the library', async () => {
    const [id] = movieId();
    await json(`/api/progress/${id}`, 'POST', { position: 6 });
    await json(`/api/items/${id}/languages/check`, 'POST', {});
    await json(`/api/items/${id}/languages`, 'POST', { language: 'en' });
    // It can be watched while the other one downloads, also after a scan.
    await app.scanner.scan();
    assert.deepEqual((await play(id!)).bytes, readFileSync(join(clips, 'hu.mkv')));
    // The new file even has the name of the old one.
    radarr.import('en.mkv', 'A.Film.2020.mkv');
    await app.scanner.scan();
    await app.followLanguages();

    assert.deepEqual(movieId(), [id], 'still one movie');
    const detail = await json(`/api/items/${id}`);
    assert.deepEqual(detail.languages, ['hu', 'en']);
    assert.equal(detail.position, 6);
    const status = await json(`/api/items/${id}/languages`);
    assert.deepEqual(status.requests, []);

    const first = await play(id!);
    assert.deepEqual(first.audio.map((a: { index: number; title: string }) => [a.index, a.title]), [[0, 'Hungarian'], [1, 'English']]);
    assert.equal(first.audioIndex, 0);
    const second = await play(id!, 1);
    assert.equal(second.audioIndex, 1);
    assert.equal(second.position, 3);
    assert.deepEqual(first.bytes, readFileSync(join(clips, 'hu.mkv')));
    assert.deepEqual(second.bytes, readFileSync(join(clips, 'en.mkv')));

    // Nothing changes when the libraries are read again.
    await app.scanner.scan();
    assert.deepEqual((await json(`/api/items/${id}`)).languages, ['hu', 'en']);
    // Someone who prefers English gets it without choosing.
    await json('/api/me', 'PATCH', { preferences: { audioLanguage: 'en' } });
    assert.equal((await play(id!)).audioIndex, 1);
    await json('/api/me', 'PATCH', { preferences: { audioLanguage: '' } });
  });

  test('the administrator sees the hidden folder, and can delete one language or everything', async () => {
    const [id] = movieId();
    const listed = (await json('/api/storage')).movies.find((m: { id: number }) => m.id === id);
    assert.equal(listed.files.length, 2);
    const plan = await json(`/api/storage/movies/${id}`);
    assert.equal(plan.folder, film);
    const hidden = plan.versions.find((v: { hidden: string | null }) => v.hidden);
    assert.equal(hidden.hidden, join('A Film (2020)', '.languages', 'hu'));
    assert.deepEqual(hidden.languages, ['hu']);
    assert.ok(plan.files.some((f: { path: string }) => f.path === hidden.path));

    await json(`/api/storage/movies/${id}?files=${hidden.version}`, 'DELETE');
    assert.deepEqual(readdirSync(film), ['A.Film.2020.mkv'], 'the hidden folder is gone with its last file');
    assert.deepEqual((await json(`/api/items/${id}`)).languages, ['en']);
    assert.equal((await json(`/api/items/${id}`)).position, 6, 'progress stays with the movie');
    assert.deepEqual((await play(id!)).bytes, readFileSync(join(clips, 'en.mkv')));

    // The other way round, then the whole movie.
    radarr.offers = [release('hu-1', ['Hungarian'])];
    await json(`/api/items/${id}/languages/check`, 'POST', {});
    await json(`/api/items/${id}/languages`, 'POST', { language: 'hu' });
    radarr.import('none.mkv', 'A.Film.2020.HUN.mkv');
    await app.scanner.scan();
    await app.followLanguages();
    assert.deepEqual((await json(`/api/items/${id}`)).languages, ['en', 'hu'], 'a track without a language is the one asked for');
    assert.equal((await json(`/api/storage/movies/${id}`)).files.length, 2);
    await json(`/api/storage/movies/${id}`, 'DELETE');
    assert.equal(existsSync(film), false);
    assert.deepEqual(movieId(), []);
  });
});
