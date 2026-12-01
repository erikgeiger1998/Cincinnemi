import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../server/config.ts';
import { openDatabase } from '../server/db.ts';
import { enrichFromTmdb } from '../server/tmdb.ts';

test('TMDB fills gaps without replacing local text', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cincinnemi-tmdb-'));
  const config = loadConfig({ CINCINNEMI_DATA_DIR: dir, CINCINNEMI_TMDB_KEY: 'short-key' });
  const db = openDatabase(dir);
  mkdirSync(join(dir, 'images'));
  db.exec(`INSERT INTO items (kind, key, root, title, year, overview, backdrop, added_at)
           VALUES ('movie', 'a', '/m', 'Heat', 1995, 'Mine', '/x/frame-1.jpg', 0)`);
  const fake = (async (input: URL | string) => {
    const url = String(input);
    if (url.includes('/genre/')) return Response.json({ genres: [{ id: 80, name: 'Crime' }] });
    if (url.includes('/search/')) {
      return Response.json({
        results: [{ id: 1, overview: 'Theirs', vote_average: 7.9, genre_ids: [80], poster_path: '/p.jpg', backdrop_path: '/b.jpg' }],
      });
    }
    return new Response('image');
  }) as typeof fetch;

  const problems: string[] = [];
  await enrichFromTmdb(db, config, problems, fake);
  assert.deepEqual(problems, []);
  const row = db.prepare('SELECT * FROM items').get() as Record<string, unknown>;
  assert.equal(row.overview, 'Mine');
  assert.equal(row.genres, '["Crime"]');
  assert.equal(row.poster, join(dir, 'images', 'poster-1.jpg'));
  assert.equal(row.backdrop, join(dir, 'images', 'backdrop-1.jpg'));
  assert.equal(row.tmdb_checked, 1);
  db.close();
  rmSync(dir, { recursive: true, force: true });
});
