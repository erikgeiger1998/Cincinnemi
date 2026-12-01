import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { loadConfig } from '../server/config.ts';
import { openDatabase } from '../server/db.ts';
import { chooseSubtitle, movieHash, SubtitleService } from '../server/opensubtitles.ts';
import { describeTracks } from '../server/tracks.ts';

const result = (language: string, id: number, extra: Record<string, unknown> = {}) => ({
  attributes: { language, files: [{ file_id: id }], download_count: 1, ...extra },
});

test('track names are readable', () => {
  const names = describeTracks([
    { id: 0, language: null, label: 'FORCED' },
    { id: 1, language: 'hun', label: 'hun' },
    { id: 2, language: 'eng', label: 'English SDH' },
    { id: 3, language: 'eng', label: 'eng' },
    { id: 4, language: 'eng', label: 'eng' },
    { id: 5, language: 'rum', label: 'forced', forced: true },
  ]).map((t) => t.name);
  assert.deepEqual(names, [
    'Unknown language (forced)', 'Hungarian', 'English (SDH)', 'English', 'English 2', 'Romanian (forced)',
  ]);
});

test('the best subtitle is the one made for this exact file', () => {
  const found = [
    result('hu', 1, { download_count: 999 }),
    result('hu', 2, { moviehash_match: true }),
    result('hu', 3, { foreign_parts_only: true, moviehash_match: true, download_count: 5000 }),
    result('en', 4),
  ];
  assert.equal(chooseSubtitle(found, 'hu')!.attributes.files![0]!.file_id, 2);
  assert.equal(chooseSubtitle(found, 'ro'), null);
});

test('file fingerprint', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cincinnemi-hash-'));
  // 128 KiB of zeros with one word set: the hash is the size plus that word.
  const data = Buffer.alloc(131_072);
  data.writeBigUInt64LE(5n, 0);
  writeFileSync(join(dir, 'a'), data);
  writeFileSync(join(dir, 'tiny'), 'x');
  assert.equal(await movieHash(join(dir, 'a')), (131_072n + 5n).toString(16).padStart(16, '0'));
  assert.equal(await movieHash(join(dir, 'tiny')), null);
  rmSync(dir, { recursive: true, force: true });
});

describe('downloading subtitles', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cincinnemi-subs-'));
  const config = loadConfig({ CINCINNEMI_DATA_DIR: dir, CINCINNEMI_OPENSUBTITLES_KEY: 'app-key' });
  const db = openDatabase(dir);
  const calls: { url: URL; auth: string | null; body: string }[] = [];
  let quota = 20;
  const fake = (async (input: URL | string, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const headers = new Headers(init.headers);
    calls.push({ url, auth: headers.get('authorization'), body: String(init.body ?? '') });
    if (url.pathname.endsWith('/login')) {
      const { password } = JSON.parse(String(init.body));
      return password === 'right'
        ? Response.json({ token: 'jwt', base_url: 'evil.example' })
        : new Response('', { status: 401 });
    }
    if (url.pathname.endsWith('/subtitles')) return Response.json({ data: [result('hu', 11), result('en', 12)] });
    if (url.pathname.endsWith('/download')) {
      if (quota-- <= 0) return Response.json({ reset_time_utc: '2099-01-01T00:00:00Z' }, { status: 406 });
      return Response.json({ link: 'https://www.opensubtitles.com/download/file.srt', remaining: quota });
    }
    return new Response('1\n00:00:01,000 --> 00:00:02,000\nSzia\n');
  }) as typeof fetch;
  const service = new SubtitleService(db, config, fake);
  writeFileSync(join(dir, 'movie.mkv'), Buffer.alloc(200_000));
  db.exec(`INSERT INTO users (id, username, password_hash, created_at) VALUES (1, 'a', 'x', 0), (2, 'b', 'x', 0)`);
  db.prepare(
    `INSERT INTO items (id, kind, key, root, path, title, tmdb_id, added_at)
     VALUES (5, 'movie', 'k', '/', ?, 'Movie', 771, 0), (6, 'movie', 'k2', '/', ?, 'Other', NULL, 0)`,
  ).run(join(dir, 'movie.mkv'), join(dir, 'movie.mkv'));
  after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  test('the password is checked, stored encrypted, and nothing happens without an account', async () => {
    await service.prepare();
    assert.equal(service.shouldFetch(1, 5, [], ['hu']), false);
    await assert.rejects(service.link(1, 'me', 'wrong'), /did not accept/);
    await service.link(1, 'me', 'right');
    const { secret } = db.prepare('SELECT secret FROM subtitle_accounts').get() as { secret: string };
    assert.ok(!Buffer.from(secret, 'base64').includes('right'));
    assert.deepEqual(service.account(1), { username: 'me', valid: true, remaining: null, blockedUntil: null });
    assert.equal(service.shouldFetch(1, 5, [], ['hu']), true);
    assert.equal(service.shouldFetch(2, 5, [], ['hu']), false);
  });

  test('missing languages are found, downloaded once, and belong to that viewer', async () => {
    calls.length = 0;
    const scanned = [{ id: 0, language: 'eng', label: 'eng' }];
    const answer = await service.fetch(1, 5, scanned, ['en', 'hu'], false);
    assert.equal(answer.added, 1, 'English was already there');
    const search = calls.find((c) => c.url.pathname.endsWith('/subtitles'))!.url;
    assert.equal(search.searchParams.get('languages'), 'hu');
    assert.equal(search.searchParams.get('tmdb_id'), '771');
    assert.match(search.searchParams.get('moviehash')!, /^[0-9a-f]{16}$/);
    assert.deepEqual([...search.searchParams.keys()], [...search.searchParams.keys()].sort());
    assert.ok(calls.every((c) => c.url.hostname.endsWith('opensubtitles.com')), 'the token stays with the service');
    assert.equal(calls.find((c) => c.url.pathname.endsWith('/download'))!.auth, 'Bearer jwt');

    const mine = service.tracks(1, 5, scanned);
    assert.deepEqual(describeTracks(mine).map((t) => t.name), ['English', 'Hungarian · downloaded']);
    assert.match(readFileSync(mine[1]!.file!, 'utf8'), /Szia/);
    assert.equal(service.tracks(2, 5, scanned).length, 1, 'not shown to other people');
    assert.equal(service.shouldFetch(1, 5, scanned, ['en', 'hu']), false);
  });

  test('a chosen language is searched for, downloaded and handed over to play', async () => {
    const scanned = [{ id: 0, language: 'eng', label: 'eng' }];
    calls.length = 0;
    const answer = await service.fetch(1, 5, scanned, [], false, 'en');
    assert.equal(answer.added, 1, 'a second English file, although one is in the video');
    const search = calls.find((c) => c.url.pathname.endsWith('/subtitles'))!.url;
    assert.equal(search.searchParams.get('languages'), 'en');
    const mine = describeTracks(service.tracks(1, 5, scanned));
    assert.deepEqual(mine.map((t) => t.name), ['English', 'Hungarian · downloaded', 'English · downloaded']);
    assert.equal(answer.selected, mine[2]!.id, 'the new track is the one to switch to');

    const again = await service.fetch(1, 5, scanned, [], false, 'en');
    assert.deepEqual([again.added, again.selected], [0, null], 'the same file is not offered twice');
    assert.match(again.message, /nothing more in that language/);
    const none = await service.fetch(1, 5, scanned, [], false, 'ro');
    assert.match(none.message, /nothing in that language/);
    await assert.rejects(service.fetch(1, 5, scanned, [], false, 'xx'), /listed languages/);
    assert.equal(service.tracks(2, 5, scanned).length, 1, 'still not shown to other people');
  });

  test('the daily limit is respected', async () => {
    quota = 0;
    const answer = await service.fetch(1, 6, [], ['hu'], false);
    assert.match(answer.message, /limit is used up/);
    assert.equal(service.shouldFetch(1, 6, [], ['hu']), false);
    calls.length = 0;
    await service.fetch(1, 6, [], ['hu'], true);
    assert.deepEqual(calls, [], 'no more requests until the limit resets');
  });

  test('titles that disappear take their downloaded files with them', async () => {
    db.exec('DELETE FROM items WHERE id = 5');
    await service.prepare();
    assert.deepEqual(service.tracks(1, 5, []), []);
  });
});
