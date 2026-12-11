import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { createApp } from '../server/app.ts';
import { defaultMediaRoots, loadConfig } from '../server/config.ts';
import { openDatabase } from '../server/db.ts';
import { detectHardware, deviceArgs, encoderOrder, videoArgs } from '../server/hardware.ts';
import { canPauseConversions } from '../server/playback.ts';

describe('running on a Windows computer', () => {
  test('libraries are chosen from the drives and the home folder', () => {
    const present = new Set(['C:\\', 'D:\\']);
    assert.deepEqual(defaultMediaRoots('win32', (path) => present.has(path), 'C:\\Users\\Anna'), [
      'C:\\', 'D:\\', 'C:\\Users\\Anna',
    ]);
    assert.deepEqual(defaultMediaRoots('linux'), ['/mnt', '/media', '/srv']);
  });

  test('conversions are not paused by signal, which Windows would take as a kill', () => {
    assert.equal(canPauseConversions('win32'), false);
    assert.equal(canPauseConversions('linux'), true);
    assert.equal(canPauseConversions('darwin'), true);
  });

  test('the first graphics card that really encodes is used', async () => {
    const config = loadConfig({});
    const tried: string[] = [];
    const only = (works: string) =>
      (async (_tool: string, args: readonly string[]) => {
        const encoder = args[args.indexOf('-c:v') + 1]!;
        tried.push(encoder);
        if (encoder !== works) throw new Error('no such encoder');
        return { stdout: '', stderr: '' };
      }) as never;
    const intel = await detectHardware(config, 'win32', only('h264_qsv'));
    assert.deepEqual([intel.available, intel.kind], [true, 'qsv']);
    assert.deepEqual(tried, ['h264_nvenc', 'h264_qsv'], 'NVIDIA first, then Intel');
    assert.match(intel.message, /Intel/);
    const none = await detectHardware(config, 'win32', only('nothing'));
    assert.equal(none.available, false);
    assert.match(none.message, /NVIDIA, Intel, AMD/);
    assert.equal((await detectHardware(loadConfig({ CINCINNEMI_HWACCEL: 'off' }), 'win32', only('h264_nvenc'))).available, false);
  });

  test('each card has its own conversion, with the processor as the fallback', () => {
    assert.deepEqual(encoderOrder({ available: true, kind: 'nvenc', message: '' }, false), ['nvenc', 'software']);
    assert.deepEqual(encoderOrder({ available: true, kind: 'amf', message: '' }, true), ['amf', 'software']);
    assert.deepEqual(encoderOrder({ available: true, message: '' }, false), ['vaapi', 'vaapi-dl', 'vaapi-soft', 'software']);
    const quality = { height: 720, crf: 23, bitrate: 4 };
    for (const [encoder, name] of [['nvenc', 'h264_nvenc'], ['qsv', 'h264_qsv'], ['amf', 'h264_amf']] as const) {
      const args = videoArgs(encoder, quality);
      assert.ok(args.includes(name), name);
      assert.match(args.join(' '), /min\(720,/, 'never larger than asked');
      assert.deepEqual(deviceArgs(encoder, '/dev/none'), ['-hwaccel', 'auto']);
    }
  });
});

describe('the desktop app creates the first account from the same computer', () => {
  const start = async (env: Record<string, string>) => {
    const root = mkdtempSync(join(tmpdir(), 'cincinnemi-desktop-'));
    const config = loadConfig({ CINCINNEMI_DATA_DIR: join(root, 'data'), CINCINNEMI_PREVIEWS: '0', ...env });
    const db = openDatabase(config.dataDir);
    const app = await createApp(db, config);
    await new Promise<void>((done) => app.server.listen(0, '127.0.0.1', done));
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    const post = (body: unknown, headers: Record<string, string> = {}) =>
      fetch(`${base}/api/setup`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    const stop = async () => {
      await app.close();
      db.close();
      rmSync(root, { recursive: true, force: true });
    };
    return { base, post, stop };
  };

  test('no code is asked for, and the account is made', async () => {
    const server = await start({ CINCINNEMI_LOCAL_SETUP: '1' });
    try {
      const status = (await (await fetch(`${server.base}/api/status`)).json()) as any;
      assert.deepEqual([status.setupRequired, status.setupCodeNeeded], [true, false]);
      const made = await server.post({ username: 'owner', password: 'a long test password' });
      assert.equal(made.status, 200);
      assert.equal((await server.post({ username: 'again', password: 'a long test password' })).status, 409);
    } finally {
      await server.stop();
    }
  });

  test('a proxy in front means the code is needed after all', async () => {
    const server = await start({ CINCINNEMI_LOCAL_SETUP: '1' });
    try {
      const behind = await server.post({ username: 'owner', password: 'a long test password' }, { 'X-Forwarded-For': '203.0.113.9' });
      assert.equal(behind.status, 403);
    } finally {
      await server.stop();
    }
  });

  test('without the setting the code is always asked for', async () => {
    const server = await start({});
    try {
      assert.equal(((await (await fetch(`${server.base}/api/status`)).json()) as any).setupCodeNeeded, true);
      assert.equal((await server.post({ username: 'owner', password: 'a long test password' })).status, 403);
    } finally {
      await server.stop();
    }
  });
});
