import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Config } from '../server/config.ts';
import { Previews } from '../server/previews.ts';

test('a preview waits, or stops and starts again, while someone watches', { skip: process.platform === 'win32' }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cincinnemi-'));
  const log = join(dir, 'runs');
  // Stands in for FFmpeg: notes that it started, then takes a long time.
  const ffmpeg = join(dir, 'ffmpeg');
  await writeFile(ffmpeg, `#!/bin/sh\necho run >> '${log}'\nexec sleep 30\n`);
  await chmod(ffmpeg, 0o755);
  const film = join(dir, 'film.mkv');
  await writeFile(film, 'x');
  const runs = async () => (await readFile(log, 'utf8').catch(() => '')).split('\n').length - 1;
  const until = async (done: () => boolean | Promise<boolean>) => {
    for (let i = 0; i < 200 && !(await done()); i++) await new Promise((r) => setTimeout(r, 25));
  };

  let watching = false;
  const config = { previews: true, dataDir: dir, ffmpeg, previewCacheGb: 1 } as Config;
  const previews = new Previews(config, () => ({ available: false }) as never, () => watching, 25);
  await previews.prepare();
  try {
    await previews.get({ id: 1, path: film, signature: 'a', duration: 600, hdr: false, audio: null }, true);
    await until(async () => (await runs()) === 1);
    assert.equal(await runs(), 1);
    watching = true;
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(await runs(), 1, 'nothing new starts while someone watches');
    watching = false;
    // Asking again wakes the queue; the stopped preview is made from the start.
    await previews.get({ id: 1, path: film, signature: 'a', duration: 600, hdr: false, audio: null }, true);
    await until(async () => (await runs()) === 2);
    assert.equal(await runs(), 2);
  } finally {
    await previews.close();
    await rm(dir, { recursive: true, force: true });
  }
});
