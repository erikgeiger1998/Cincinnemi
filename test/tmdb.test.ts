import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test, after, before } from 'node:test';
import { loadConfig } from '../server/config.ts';
import { openDatabase } from '../server/db.ts';
import { Scanner } from '../server/scanner.ts';
import { seedLibraries } from '../server/libraries.ts';
import { Library } from '../server/library.ts';
import { matchByImdb, unmatchedWhere } from '../server/tmdb.ts';

/** A stand-in for TMDB that knows two films and one show. */
const requests: string[] = [];
const fake = (async (input: URL | string) => {
  const url = new URL(String(input));
  if (url.hostname === 'image.tmdb.org') return new Response(`image ${url.pathname}`);
  requests.push(url.pathname);
  const path = url.pathname.replace('/3', '');
  const language = url.searchParams.get('language');
  const hungarian = language === 'hu-HU';
  const query = url.searchParams.get('query');
  if (path === '/search/movie') {
    return Response.json({ results: query === 'Heat' ? [{ id: 1, release_date: '1995-12-15' }] : [] });
  }
  if (path === '/search/tv') return Response.json({ results: [{ id: 7, first_air_date: '2008-01-01' }] });
  if (path === '/movie/1') {
    return Response.json({
      id: 1, title: language === 'ro-RO' ? 'Obsesia' : hungarian ? 'Szemtől szemben' : 'Heat', release_date: '1995-12-15', imdb_id: 'tt0113277',
      overview: hungarian ? '' : 'A heist.', vote_average: 7.9, genres: [{ name: 'Crime' }],
      poster_path: '/p1.jpg', backdrop_path: '/b1.jpg',
      images: {
        backdrops: [{ file_path: '/textless.jpg', iso_639_1: null, width: 3840 }],
        logos: [{ file_path: `/logo-${hungarian ? 'hu' : 'any'}.png`, iso_639_1: hungarian ? 'hu' : language === 'ro-RO' ? 'ro' : 'en' }],
      },
      videos: { results: [{ key: `trailer-${language}`, site: 'YouTube', type: 'Trailer', iso_639_1: language?.slice(0, 2) }] },
      credits: { cast: [{ name: 'Al Actor' }], crew: [{ name: 'Michael Maker', job: 'Director' }, { name: 'Someone', job: 'Editor' }] },
    });
  }
  if (path === '/find/tt0000002') return Response.json({ movie_results: [{ id: 2 }], tv_results: [] });
  if (path.startsWith('/find/')) return Response.json({ movie_results: [], tv_results: [] });
  if (path === '/movie/2') {
    return Response.json({ id: 2, title: 'The Right One', release_date: '2001-01-01', overview: 'Found by ID.', poster_path: '/p2.jpg' });
  }
  if (path === '/tv/7') return Response.json({ id: 7, name: 'Some Show', overview: 'Episodes.', poster_path: '/s.jpg' });
  if (path === '/tv/7/season/1') {
    return Response.json({ episodes: [{ episode_number: 1, name: 'The Real Title', overview: 'It begins.', still_path: '/e.jpg' }] });
  }
  return new Response('', { status: 404 });
}) as typeof fetch;

describe('automatic details', () => {
  const root = mkdtempSync(join(tmpdir(), 'cincinnemi-tmdb-'));
  const config = loadConfig({
    CINCINNEMI_DATA_DIR: join(root, 'data'),
    CINCINNEMI_MOVIES: join(root, 'movies'),
    CINCINNEMI_SHOWS: join(root, 'tv'),
    CINCINNEMI_TMDB_KEY: 'short-key',
    CINCINNEMI_TMDB_LANGUAGE: 'hu-HU',
  });
  let db: ReturnType<typeof openDatabase>;
  let scanner: Scanner;
  const film = (title: string) =>
    db.prepare("SELECT * FROM items WHERE path LIKE ?").get(`%${title}%`) as Record<string, any>;

  before(() => {
    const clip = join(root, 'clip.mkv');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x90:rate=10', '-t', '2', '-c:v', 'libx264', clip]);
    for (const path of ['movies/Heat.1995.1080p/Heat.1995.mkv', 'movies/Mystery.Home.Video/Mystery.Home.Video.mkv', 'tv/Some Show/Season 1/Some Show S01E01.mkv']) {
      mkdirSync(join(root, path, '..'), { recursive: true });
      execFileSync('cp', [clip, join(root, path)]);
    }
    db = openDatabase(config.dataDir);
    seedLibraries(db, config);
    scanner = new Scanner(db, config, fake);
  });
  after(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });

  test('a scan adds titles, descriptions and artwork by itself', async () => {
    await scanner.scan();
    assert.deepEqual(scanner.status.problems, []);
    const heat = film('Heat');
    assert.equal(heat.title, 'Szemtől szemben');
    assert.equal(heat.overview, 'A heist.', 'English fills a missing translation');
    assert.equal(heat.genres, '["Crime"]');
    assert.equal(heat.imdb_id, 'tt0113277');
    assert.match(heat.poster, /poster-\d+-1\.jpg$/);
    assert.match(heat.backdrop, /backdrop-\d+-1\.jpg$/);
    assert.equal(readFileSync(heat.backdrop, 'utf8'), 'image /t/p/original/textless.jpg');
    assert.match(heat.logo, /logo-\d+-1\.png$/);
    assert.equal(heat.trailer, 'trailer-hu-HU');
    assert.deepEqual(JSON.parse(heat.people), { cast: ['Al Actor'], directors: ['Michael Maker'] });
    const episode = film('S01E01');
    assert.deepEqual([episode.title, episode.overview], ['The Real Title', 'It begins.']);
    assert.match(episode.backdrop, /still-/);
  });

  test('later scans keep what was fetched and do not ask again', async () => {
    requests.length = 0;
    await scanner.scan();
    assert.deepEqual(requests, []);
    assert.equal(film('Heat').title, 'Szemtől szemben');
    assert.equal(film('S01E01').title, 'The Real Title');
  });

  test('each profile sees official titles in its own language', async () => {
    db.exec(`INSERT INTO users (id, username, password_hash, preferences, created_at) VALUES
      (1, 'hu', 'x', '{}', 0), (2, 'ro', 'x', '{"appLanguage":"ro"}', 0), (3, 'en', 'x', '{"appLanguage":"en"}', 0)`);
    await scanner.scan();
    assert.deepEqual(scanner.status.problems, []);
    const library = new Library(db);
    const id = film('Heat').id;
    const seen = (user: number) => library.item(user, id)!.title;
    assert.deepEqual([seen(1), seen(2), seen(3)], ['Szemtől szemben', 'Obsesia', 'Heat']);
    assert.equal(library.search(2, 'obses')[0]!.id, id);
    assert.equal(library.search(2, 'szemben')[0]!.id, id, 'the filed title still matches');
    assert.deepEqual(library.search(3, 'obses'), []);
    assert.equal(library.item(2, id)!.overview, 'A heist.', 'a missing translation falls back');
    assert.equal(library.item(2, id)!.trailer, 'trailer-ro-RO');
    assert.match(library.item(2, id)!.logo!, /logo-\d+-1-ro\.png$/);
    assert.equal(library.item(1, id)!.trailer, 'trailer-hu-HU');
    requests.length = 0;
    await scanner.scan();
    assert.deepEqual(requests, [], 'translations are fetched once');
  });

  test('actors and directors can be searched for', () => {
    const library = new Library(db);
    assert.deepEqual(library.search(1, 'michael maker').map((c) => c.id), [film('Heat').id]);
    assert.deepEqual(library.search(1, 'directors'), [], 'field names are not content');
  });

  test('a title that cannot be found waits for an IMDb ID', async () => {
    const unknown = () => db.prepare(`SELECT id, title FROM items WHERE ${unmatchedWhere}`).all();
    assert.deepEqual(unknown().map((r: any) => r.title), ['Mystery Home Video']);
    const id = film('Mystery').id;
    await assert.rejects(matchByImdb(db, config, id, 'tt9999999', fake), /knows no movie/);
    await matchByImdb(db, config, id, 'tt0000002', fake);
    assert.deepEqual(unknown(), []);
    const fixed = film('Mystery');
    assert.deepEqual([fixed.title, fixed.overview, fixed.imdb_id], ['The Right One', 'Found by ID.', 'tt0000002']);
  });

  test('a chosen match survives scans, refreshes and local files', async () => {
    const folder = join(root, 'movies', 'Mystery.Home.Video');
    writeFileSync(join(folder, 'movie.nfo'), '<movie><title>Old wrong title</title></movie>');
    writeFileSync(join(folder, 'poster.jpg'), 'old');
    await scanner.refresh();
    const kept = film('Mystery');
    assert.equal(kept.title, 'The Right One');
    assert.match(kept.poster, /poster-\d+-2\.jpg$/);
  });

  test('text from .nfo files wins over TMDB', async () => {
    writeFileSync(join(root, 'movies', 'Heat.1995.1080p', 'movie.nfo'), '<movie><title>My Heat</title><plot>Mine.</plot></movie>');
    await scanner.refresh();
    const heat = film('Heat');
    assert.deepEqual([heat.title, heat.overview, heat.genres], ['My Heat', 'Mine.', '["Crime"]']);
  });

  test('an IMDb ID in the folder name is used directly', async () => {
    const path = join(root, 'movies', 'Whatever {imdb-tt0000002}', 'x.mkv');
    mkdirSync(join(path, '..'), { recursive: true });
    execFileSync('cp', [join(root, 'clip.mkv'), path]);
    await scanner.scan();
    assert.equal(film('Whatever').title, 'The Right One');
  });

  test('a rejected key is reported once and retried later', async () => {
    db.exec('UPDATE items SET tmdb_checked = 0, tmdb_id = NULL WHERE manual_match = 0');
    const refused = new Scanner(db, config, (async () => new Response('', { status: 401 })) as typeof fetch);
    await refused.scan();
    assert.equal(refused.status.problems.length, 1);
    assert.match(refused.status.problems[0]!, /rejected the API key/);
    assert.equal(film('Heat').tmdb_checked, 0);
  });
});
