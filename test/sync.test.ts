import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { loadConfig } from '../server/config.ts';
import { copyStart, hlsArgs } from '../server/playback.ts';

const FPS = 24000 / 1001;

/** One checksum per decoded video frame. */
const frames = (file: string) =>
  execFileSync(
    'ffmpeg',
    ['-v', 'error', '-i', file, '-map', '0:v:0', '-fps_mode', 'passthrough', '-f', 'framemd5', '-'],
    { maxBuffer: 1e8 },
  )
    .toString()
    .split('\n')
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.split(',').at(-1)!.trim());

describe('reported start of converted streams', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cincinnemi-sync-'));
  const config = loadConfig({});
  before(() => {
    // Like real releases: B-frames, and keyframes ten seconds apart.
    for (const extension of ['mkv', 'mp4', 'ts']) {
      execFileSync('ffmpeg', [
        '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24000/1001',
        '-f', 'lavfi', '-i', 'sine', '-t', '45', '-pix_fmt', 'yuv420p', '-c:v', 'libx264',
        '-preset', 'medium', '-g', '240', '-x264-params', 'scenecut=0', '-c:a', 'ac3',
        join(dir, `source.${extension}`),
      ]);
    }
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  for (const extension of ['mkv', 'mp4', 'ts']) {
    for (const copyVideo of [true, false]) {
      test(`${extension}, video ${copyVideo ? 'copied' : 'converted'}`, async () => {
        const path = join(dir, `source.${extension}`);
        const source = frames(path);
        for (const position of [10.01, 25]) {
          const start = copyVideo ? await copyStart(config, path, position) : position;
          const output = join(dir, 'out');
          rmSync(output, { recursive: true, force: true });
          mkdirSync(output);
          const item = {
            id: 1, path, duration: 45, videoCodec: 'h264', pixelFormat: 'yuv420p', height: 180, audio: [],
          };
          const args = hlsArgs({ item, start: position, audioIndex: 0, copyVideo, output });
          args.splice(args.indexOf('-readrate'), 2);
          execFileSync('ffmpeg', args);
          if (copyVideo) {
            const actual = source.indexOf(frames(join(output, 'index.m3u8'))[0]!) / FPS;
            assert.ok(Math.abs(actual - start) < 0.2, `asked ${position}: reported ${start}, really ${actual}`);
          } else {
            // Converted frames differ from the source, so check how much of the film remains.
            const remaining = frames(join(output, 'index.m3u8')).length / FPS;
            const actual = source.length / FPS - remaining;
            assert.ok(Math.abs(actual - start) < 0.2, `asked ${position}: starts at ${actual}`);
          }
        }
      });
    }
  }
});
