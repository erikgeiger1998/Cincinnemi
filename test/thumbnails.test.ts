import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { loadConfig } from '../server/config.ts';
import { Thumbnails, type Source } from '../server/thumbnails.ts';

describe('pictures for the timeline', () => {
  const root = mkdtempSync(join(tmpdir(), 'cincinnemi-thumbs-'));
  const config = loadConfig({ CINCINNEMI_DATA_DIR: join(root, 'data') });
  const film = join(root, 'film.mp4');
  const short = join(root, 'short.mp4');
  let busy = false;
  let thumbnails: Thumbnails;
  const source = (path: string, id: number, duration: number): Source => ({
    id, path, duration, width: 320, height: 180, signature: `${duration}:1`,
  });
  const ready = async (item: Source) => {
    for (let i = 0; i < 300; i++) {
      const info = await thumbnails.info(item);
      if (info) return info;
      await sleep(100);
    }
    return null;
  };

  before(async () => {
    mkdirSync(join(root, 'data'), { recursive: true });
    const make = (path: string, seconds: number) =>
      execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=10', '-t', String(seconds),
        '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-g', '20', '-preset', 'ultrafast', path]);
    make(film, 95);
    make(short, 10);
    thumbnails = new Thumbnails(config, () => busy, 50);
    await thumbnails.prepare();
  });
  after(async () => {
    await thumbnails.close();
    rmSync(root, { recursive: true, force: true });
  });

  test('a film gets sheets of small pictures, made in the background', async () => {
    const item = source(film, 1, 95);
    assert.equal(await thumbnails.info(item), null);
    await thumbnails.request(item);
    const info = (await ready(item))!;
    assert.deepEqual(
      [info.interval, info.count, info.columns, info.rows, info.sheets, info.width, info.height],
      [10, 9, 10, 10, 1, 200, 112],
    );
    const sheet = (await thumbnails.sheet(item, 0))!;
    const size = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', sheet]).toString().trim();
    assert.equal(size, '2000,1120');
    assert.equal(await thumbnails.sheet(item, 1), null);
  });

  test('very short videos get none, and a changed file starts again', async () => {
    const tiny = source(short, 2, 10);
    await thumbnails.request(tiny);
    await sleep(300);
    assert.equal(await thumbnails.info(tiny), null);
    assert.equal(await thumbnails.info({ ...source(film, 1, 95), signature: 'changed' }), null);
  });

  test('nothing is made while someone has a video converted', async () => {
    const item = source(film, 3, 95);
    busy = true;
    await thumbnails.request(item);
    await sleep(400);
    assert.equal(await thumbnails.info(item), null);
    busy = false;
    assert.ok(await ready(item), 'made as soon as the server is free');
  });
});
