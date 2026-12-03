import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Activity } from '../server/activity.ts';
import { openDatabase } from '../server/db.ts';
import { deleteFiles, planDeletion, storageReport } from '../server/storage.ts';

/** A movies library on disk, with its films entered the way the scanner would. */
function library(t: TestContext, files: string[], movies: string[]) {
  const root = mkdtempSync(join(tmpdir(), 'cinc-delete-'));
  const films = join(root, 'movies');
  mkdirSync(films);
  for (const file of files) {
    mkdirSync(dirname(join(films, file)), { recursive: true });
    writeFileSync(join(films, file), 'x'.repeat(10));
  }
  const db = openDatabase(join(root, 'data'));
  t.after(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });
  const saved = realpathSync(films);
  db.prepare("INSERT INTO libraries (kind, path) VALUES ('movies', ?)").run(saved);
  const ids = movies.map((movie, index) =>
    Number(
      db
        .prepare("INSERT INTO items (kind, key, root, path, title, signature, added_at) VALUES ('movie', ?, ?, ?, ?, '10:0', 0)")
        .run(`m${index}`, saved, join(saved, movie), movie).lastInsertRowid,
    ),
  );
  return { db, films: saved, ids };
}

const names = (films: string, plan: { files: { path: string }[] }) =>
  plan.files.map((file) => file.path.slice(films.length + 1)).sort();

test('a movie with a folder of its own goes with the whole folder', async (t) => {
  const { db, films, ids } = library(
    t,
    ['Film (2020)/Film.mkv', 'Film (2020)/Film.en.srt', 'Film (2020)/poster.jpg', 'Film (2020)/Subs/hu.srt', 'Film (2020)/Trailers/t.mp4', 'Other.mkv'],
    ['Film (2020)/Film.mkv', 'Other.mkv'],
  );
  const plan = await planDeletion(db, ids[0]!);
  assert.equal(plan.folder, join(films, 'Film (2020)'));
  assert.equal(plan.files.length, 5);
  assert.equal(plan.bytes, 50);
  await deleteFiles(plan, join(films, 'Film (2020)/Film.mkv'));
  assert.equal(existsSync(join(films, 'Film (2020)')), false);
  assert.equal(existsSync(join(films, 'Other.mkv')), true);
});

test('a shared folder loses only the files named after the movie', async (t) => {
  const { db, films, ids } = library(
    t,
    ['Film.mkv', 'Film.srt', 'Film-poster.jpg', 'Film.2.mkv', 'Film.2.srt', 'poster.jpg'],
    ['Film.mkv', 'Film.2.mkv'],
  );
  const plan = await planDeletion(db, ids[0]!);
  assert.equal(plan.folder, null);
  assert.deepEqual(names(films, plan), ['Film-poster.jpg', 'Film.mkv', 'Film.srt']);
});

test('a folder with anything unexpected in it is kept', async (t) => {
  const { db, films, ids } = library(t, ['A/a.mkv', 'A/holiday.mov', 'B/b.mkv', 'B/Season 1/e.mkv'], ['A/a.mkv', 'B/b.mkv']);
  for (const id of ids) assert.equal((await planDeletion(db, id)).folder, null);
  assert.deepEqual(names(films, await planDeletion(db, ids[0]!)), ['A/a.mkv']);
});

test('nothing outside the library is deleted', async (t) => {
  const { db, films, ids } = library(t, ['keep.txt'], ['link/a.mkv']);
  const outside = join(dirname(films), 'elsewhere');
  mkdirSync(outside);
  writeFileSync(join(outside, 'a.mkv'), 'x');
  symlinkSync(outside, join(films, 'link'));
  await assert.rejects(planDeletion(db, ids[0]!), /outside its library/);
  await assert.rejects(planDeletion(db, 999), /no longer/);
});

test('the storage report adds up each library', async (t) => {
  const { db } = library(t, ['a.mkv', 'b.mkv'], ['a.mkv', 'b.mkv']);
  const report = await storageReport(db);
  assert.equal(report.disks.length, 1);
  assert.ok(report.disks[0]!.total! >= report.disks[0]!.free!);
  assert.equal(report.disks[0]!.folders[0]!.bytes, 20);
  assert.equal(report.disks[0]!.folders[0]!.writable, true);
  assert.equal(report.movies.length, 2);
});

test('activity shows what is playing and merges repeats', (t) => {
  const { db } = library(t, [], []);
  db.prepare("INSERT INTO users (username, password_hash, is_admin, created_at) VALUES ('anna', 'x', 0, 0)").run();
  let now = 1_000_000;
  const activity = new Activity(db, () => now);
  const user = { id: 1 } as never;
  const req = { headers: { 'user-agent': 'Mozilla/5.0 (Web0S; Linux/SmartTV)', cookie: 'a=1' } } as never;

  activity.log(1, 'search', 'ma', 20_000, true);
  now += 1000;
  activity.log(1, 'search', 'matrix', 20_000, true);
  activity.watching(user, req, { itemId: 5, title: 'Film', position: 0, duration: 100, converting: true });
  now += 10_000;
  activity.watching(user, req, { itemId: 5, title: 'Film', position: 10, duration: 100 });
  assert.deepEqual(activity.report().history.map((entry) => entry.title), ['matrix']);
  let [playing] = activity.report().watching;
  assert.deepEqual(
    [playing!.name, playing!.position, playing!.paused, playing!.converting, playing!.device],
    ['anna', 10, false, true, 'LG TV'],
  );
  now += 10_000;
  activity.watching(user, req, { itemId: 5, title: 'Film', position: 10, duration: 100 });
  [playing] = activity.report().watching;
  assert.equal(playing!.paused, true);
  now += 60_000;
  assert.deepEqual(activity.report().watching, []);
});
