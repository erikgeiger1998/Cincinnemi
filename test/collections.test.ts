import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { createApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import { openDatabase } from '../server/db.ts';
import { enrichFromTmdb } from '../server/tmdb.ts';

// Three films: two of one collection, named so that the alphabet disagrees with the years.
const FILMS = [
  { id: 1, name: 'Alpha Returns', date: '1999-05-01', set: 50 },
  { id: 2, name: 'Zulu Begins', date: '1990-05-01', set: 50 },
  { id: 3, name: 'On Its Own', date: '2005-05-01', set: null },
];

const fake = (async (input: URL | string) => {
  const url = new URL(String(input));
  const path = url.pathname.replace('/3', '');
  const language = url.searchParams.get('language');
  if (url.hostname === 'image.tmdb.org') return new Response('picture');
  if (path === '/search/movie') {
    const found = FILMS.find((film) => film.name === url.searchParams.get('query'));
    return Response.json({ results: found ? [{ id: found.id, title: found.name, release_date: found.date }] : [] });
  }
  const film = FILMS.find((f) => path === `/movie/${f.id}`);
  if (film) {
    return Response.json({
      id: film.id, title: film.name, release_date: film.date, overview: 'A film.', poster_path: '/p.jpg',
      belongs_to_collection: film.set ? { id: film.set } : null,
    });
  }
  if (path === '/collection/50') {
    return Response.json({
      name: language === 'hu-HU' ? 'Zulu gyűjtemény' : 'The Zulu Collection',
      overview: 'All of them.', poster_path: '/c.jpg', backdrop_path: '/w.jpg',
    });
  }
  return new Response('', { status: 404 });
}) as typeof fetch;

describe('film collections', () => {
  const root = mkdtempSync(join(tmpdir(), 'cincinnemi-sets-'));
  const movies = join(root, 'movies');
  const config = loadConfig({
    CINCINNEMI_DATA_DIR: join(root, 'data'),
    CINCINNEMI_MOVIES: movies,
    CINCINNEMI_TMDB_KEY: 'short-key',
    CINCINNEMI_VAAPI_DEVICE: join(root, 'no-such-device'),
    CINCINNEMI_PREVIEWS: '0',
  });
  let db: ReturnType<typeof openDatabase>;
  let app: Awaited<ReturnType<typeof createApp>>;
  let base = '';
  let cookie = '';
  const call = (path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') =>
    fetch(base + path, {
      method,
      headers: { Cookie: cookie, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const json = async (path: string, body?: unknown) => (await call(path, body)).json() as Promise<any>;
  const id = (name: string) => (db.prepare('SELECT id FROM items WHERE title = ?').get(name) as { id: number }).id;
  const continuing = async () =>
    ((await json('/api/home')).rows.find((r: any) => r.key === 'continue')?.items ?? []).map((c: any) => c.title);

  before(async () => {
    mkdirSync(movies, { recursive: true });
    const first = join(root, 'film.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=10', '-t', '60', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', first]);
    for (const film of FILMS) copyFileSync(first, join(movies, `${film.name} (${film.date.slice(0, 4)}).mp4`));
    db = openDatabase(config.dataDir);
    app = await createApp(db, config, { fetch: fake });
    await new Promise<void>((done) => app.server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    await app.scanner.scan();
    const setup = await call('/api/setup', { code: app.setupCode, username: 'boss', password: 'a long test password' });
    cookie = setup.headers.getSetCookie().map((h) => h.split(';')[0]).join('; ');
  });
  after(async () => {
    await app.close();
    db.close();
    rmSync(root, { recursive: true, force: true });
  });

  test('films of a collection are gathered in the order they came out', async () => {
    const [collection, ...others] = await json('/api/collections');
    assert.equal(others.length, 0);
    assert.equal(collection.title, 'The Zulu Collection');
    assert.deepEqual(collection.films.map((f: any) => f.title), ['Zulu Begins', 'Alpha Returns']);
    assert.equal(collection.count, 2);
    assert.equal(collection.upNext.title, 'Zulu Begins');
    assert.equal((await json('/api/home')).collections[0].id, 50);
    assert.equal((await call(collection.poster)).status, 200);
    assert.equal((await call('/api/collections/99')).status, 404);
  });

  test('the next film follows, like the next episode of a series', async () => {
    const play = await json(`/api/play/${id('Zulu Begins')}`, {});
    assert.equal(play.nextFilm.title, 'Alpha Returns');
    assert.equal(play.next, null, '"next" stays for episodes');
    assert.equal((await json(`/api/play/${id('Alpha Returns')}`, {})).nextFilm, null);
    assert.equal((await json(`/api/play/${id('On Its Own')}`, {})).nextFilm, null);

    await call(`/api/items/${id('Zulu Begins')}/watched`, { watched: true });
    assert.deepEqual(await continuing(), ['Alpha Returns']);
    assert.equal((await json('/api/collections/50')).upNext.title, 'Alpha Returns');
    await call(`/api/items/${id('Alpha Returns')}/hide`, {});
    assert.deepEqual(await continuing(), []);
  });

  test('a library from before collections learns them, in each viewer’s language', async () => {
    db.exec("UPDATE items SET collection_id = NULL, released = NULL, collection_checked = 0; DELETE FROM collections");
    await call('/api/me', { preferences: { appLanguage: 'hu' } }, 'PATCH');
    const problems: string[] = [];
    await enrichFromTmdb(db, config, problems, fake);
    assert.deepEqual(problems, []);
    const [collection] = await json('/api/collections');
    assert.equal(collection.title, 'Zulu gyűjtemény');
    assert.deepEqual(collection.films.map((f: any) => f.year), [1990, 1999]);
  });
});
