import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { createApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import { MIGRATIONS, openDatabase } from '../server/db.ts';
import { playlistSegments } from '../server/playback.ts';

const PASSWORD = 'a long test password';

function video(path: string, seconds: number, codec: 'h264' | 'mpeg4' = 'h264') {
  mkdirSync(join(path, '..'), { recursive: true });
  const encoder = codec === 'h264' ? ['-c:v', 'libx264', '-preset', 'ultrafast', '-g', '48'] : ['-c:v', 'mpeg4'];
  execFileSync('ffmpeg', [
    '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24', '-f', 'lavfi', '-i', 'sine',
    '-f', 'lavfi', '-i', 'sine=frequency=600', '-t', String(seconds), '-map', '0', '-map', '1', '-map', '2',
    '-pix_fmt', 'yuv420p', ...encoder, '-c:a', path.endsWith('.mp4') ? 'aac' : 'ac3',
    '-metadata:s:a:0', 'language=eng', '-metadata:s:a:1', 'language=hun', path,
  ]);
}

describe('profiles, libraries, settings and many viewers', () => {
  const root = mkdtempSync(join(tmpdir(), 'cincinnemi-features-'));
  const media = join(root, 'media');
  const env = {
    CINCINNEMI_DATA_DIR: join(root, 'data'),
    CINCINNEMI_MOVIES: join(media, 'movies'),
    CINCINNEMI_MEDIA_ROOTS: media,
  };
  let db: ReturnType<typeof openDatabase>;
  let app: Awaited<ReturnType<typeof createApp>>;
  let base = '';

  async function startServer() {
    const config = loadConfig(env);
    db = openDatabase(config.dataDir);
    app = await createApp(db, config, { window: { ahead: 8, behind: 6 } });
    await new Promise<void>((done) => app.server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  }

  /** A browser: keeps its own cookies. */
  function browser() {
    const jar = new Map<string, string>();
    const call = async (path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') => {
      const response = await fetch(base + path, {
        method,
        headers: {
          Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      for (const header of response.headers.getSetCookie()) {
        const [name, value] = header.split(';')[0]!.split('=');
        if (value) jar.set(name!, value);
        else jar.delete(name!);
      }
      return response;
    };
    const json = async (path: string, body?: unknown, method?: string) => {
      const response = await call(path, body, method);
      assert.ok(response.ok, `${method ?? ''} ${path} answered ${response.status}`);
      return response.json() as Promise<any>;
    };
    const status = async (path: string, body?: unknown, method?: string) => (await call(path, body, method)).status;
    return { call, json, status, jar };
  }
  type Browser = ReturnType<typeof browser>;

  const admin = browser();
  const viewers: Browser[] = [];
  let adminId = 0;
  const ids: number[] = [];
  const movie = async (title: string, who: Browser = admin) =>
    (await who.json(`/api/search?q=${encodeURIComponent(title)}`))[0];

  before(async () => {
    video(join(media, 'movies', 'Shared Film (2020)', 'Shared Film (2020).mkv'), 90);
    video(join(media, 'movies', 'Plain Film (2021)', 'Plain Film (2021).mp4'), 40);
    video(join(media, 'movies', 'Ancient Film (1999)', 'Ancient Film (1999).avi'), 40, 'mpeg4');
    writeFileSync(
      join(media, 'movies', 'Shared Film (2020)', 'Shared Film (2020).hu.srt'),
      '1\n00:00:01,000 --> 00:00:02,000\nSzia\n',
    );
    video(join(media, 'extra', 'Another Film (2001)', 'Another Film (2001).mp4'), 5);
    mkdirSync(join(root, 'private'));
    symlinkSync(join(root, 'private'), join(media, 'escape'));
    await startServer();
    await app.scanner.scan();
    await admin.json('/api/setup', { code: app.setupCode, username: 'boss', password: PASSWORD });
    adminId = (await admin.json('/api/status')).user.id;
  });

  after(async () => {
    await app.close();
    db.close();
    rmSync(root, { recursive: true, force: true });
  });

  test('an administrator creates profiles with their own picture and name', async () => {
    for (const [i, username] of ['anna', 'bence', 'cili'].entries()) {
      const created = await admin.json('/api/users', { username, password: PASSWORD, name: username.toUpperCase(), avatar: i + 3 });
      assert.deepEqual([created.name, created.avatar, created.isAdmin], [username.toUpperCase(), i + 3, false]);
      ids.push(created.id);
      const viewer = browser();
      await viewer.json('/api/login', { username, password: PASSWORD });
      viewers.push(viewer);
    }
    assert.equal(await admin.status('/api/users', { username: 'ANNA', password: PASSWORD }), 409);
    assert.equal(await admin.status('/api/users', { username: 'dora', password: PASSWORD, avatar: 99 }), 400);
    assert.equal(await viewers[0]!.status('/api/users'), 403);
    for (const path of ['/api/libraries', '/api/folders', '/api/settings']) {
      assert.equal(await viewers[0]!.status(path), 403, path);
    }
  });

  test('a device switches between its profiles; administrators need their password', async () => {
    const shared = browser();
    await shared.json('/api/login', { username: 'anna', password: PASSWORD });
    await shared.json('/api/profiles/leave', {});
    assert.equal(await shared.status('/api/home'), 401);
    await shared.json('/api/login', { username: 'boss', password: PASSWORD });
    await shared.json('/api/profiles/leave', {});
    const { profiles, user } = await shared.json('/api/status');
    assert.equal(user, null);
    assert.deepEqual(profiles.map((p: any) => [p.username, p.needsPassword]), [['anna', false], ['boss', true]]);

    await shared.json('/api/profiles/switch', { userId: ids[0] });
    assert.equal((await shared.json('/api/status')).user.username, 'anna');
    assert.equal(await shared.status('/api/profiles/switch', { userId: adminId }), 403);
    assert.equal(await shared.status('/api/profiles/switch', { userId: ids[1] }), 403, 'never used here');
    assert.equal(await browser().status('/api/profiles/switch', { userId: ids[0] }), 403, 'unknown device');

    await shared.json('/api/logout', {});
    assert.deepEqual((await shared.json('/api/status')).profiles.map((p: any) => p.username), ['boss']);
    await shared.json(`/api/profiles/${adminId}`, undefined, 'DELETE');
    assert.deepEqual((await shared.json('/api/status')).profiles, []);
  });

  test('people edit their own profile and playback choices', async () => {
    const anna = viewers[0]!;
    const saved = await anna.json('/api/me', { name: '  Anna  ', avatar: 7, preferences: { audioLanguage: 'hu', subtitleLanguage: 'hu' } }, 'PATCH');
    assert.deepEqual([saved.name, saved.avatar, saved.preferences.audioLanguage], ['Anna', 7, 'hu']);
    assert.equal(await anna.status('/api/me', { preferences: { audioLanguage: 'xx' } }, 'PATCH'), 400);
    for (const bad of [{ subtitleSize: 'giant' }, { subtitleHeight: 5 }, { subtitleColor: '#ff0000' }]) {
      assert.equal(await anna.status('/api/me', { preferences: bad }, 'PATCH'), 400, JSON.stringify(bad));
    }
    const look = { subtitleSize: 'large', subtitleHeight: 'high', subtitleColor: 'yellow' };
    assert.equal((await anna.json('/api/me', { preferences: look }, 'PATCH')).preferences.subtitleSize, 'large');
    assert.equal(await anna.status('/api/me', { name: '' }, 'PATCH'), 400);
    await anna.json('/api/me', { isAdmin: true }, 'PATCH');
    assert.equal((await anna.json('/api/status')).user.isAdmin, false, 'cannot promote oneself');

    const film = await movie('Shared Film');
    const mine = await anna.json(`/api/play/${film.id}`, {});
    assert.equal(mine.audioIndex, 1, 'the Hungarian track');
    assert.equal(mine.preferredSubtitle, 0);
    assert.deepEqual(mine.subtitleStyle, { size: 'large', height: 'high', color: 'yellow' });
    const theirs = await viewers[1]!.json(`/api/play/${film.id}`, {});
    assert.deepEqual([theirs.audioIndex, theirs.preferredSubtitle], [0, null]);
    assert.deepEqual(theirs.subtitleStyle, { size: 'medium', height: 'normal', color: 'white' }, 'the usual look');
    for (const [who, p] of [[anna, mine], [viewers[1]!, theirs]] as const) {
      await who.json(`/api/sessions/${p.sessionId}`, undefined, 'DELETE');
    }
    await anna.json('/api/me', { preferences: { audioLanguage: '', subtitleLanguage: '' } }, 'PATCH');
  });

  test('several people watch the same film at once, each from their own place', async () => {
    const film = await movie('Shared Film');
    const everyone = [admin, ...viewers];
    const started = await Promise.all(everyone.map((who, i) => who.json(`/api/play/${film.id}`, { position: i * 20 })));
    assert.equal(new Set(started.map((p) => p.sessionId)).size, 4);
    await Promise.all(
      everyone.map(async (who, i) => {
        const playlist = await (await who.call(started[i].url)).text();
        const segment = playlistSegments(playlist.replace(/^#EXT-X-START.*\n/m, ''))[0]!.name;
        assert.equal(await who.status(started[i].url.replace('index.m3u8', segment)), 200);
        await who.json(`/api/progress/${film.id}`, { position: 35 + i * 10, sessionId: started[i].sessionId });
      }),
    );
    // Nobody can read someone else's stream.
    assert.equal(await everyone[1]!.status(started[0].url), 404);
    for (const [i, who] of everyone.entries()) {
      assert.equal((await who.json(`/api/items/${film.id}`)).position, 35 + i * 10);
      const home = await who.json('/api/home');
      assert.equal(home.rows[0].title, 'Continue watching');
      await who.json(`/api/sessions/${started[i].sessionId}`, undefined, 'DELETE');
    }
    // Starting again resumes at the saved place.
    const again = await viewers[2]!.json(`/api/play/${film.id}`, {});
    assert.equal(again.position, 65);
    assert.ok(again.start <= 65 && again.start > 60);
    await viewers[2]!.json(`/api/sessions/${again.sessionId}`, undefined, 'DELETE');
  });

  test('direct playback has no viewer limit', async () => {
    const film = await movie('Plain Film');
    const answers = await Promise.all(
      [admin, ...viewers].map(async (who) => {
        const playback = await who.json(`/api/play/${film.id}`, {});
        assert.equal(playback.mode, 'direct');
        return who.status(playback.url);
      }),
    );
    assert.deepEqual(answers, [200, 200, 200, 200]);
  });

  test('a chosen quality is always converted, and only qualities the picture has are offered', async () => {
    const film = await movie('Plain Film');
    const usual = await admin.json(`/api/play/${film.id}`, { quality: '480' });
    assert.deepEqual([usual.mode, usual.quality], ['direct', 'auto'], 'a small picture is not converted to save nothing');
    assert.deepEqual(usual.qualities, ['auto']);
    db.prepare('UPDATE items SET height = 1080 WHERE id = ?').run(film.id);
    const big = await admin.json(`/api/play/${film.id}`, {});
    assert.deepEqual(big.qualities, ['auto', '1080', '720', '480']);
    const lower = await admin.json(`/api/play/${film.id}`, { quality: '480' });
    assert.deepEqual([lower.mode, lower.converting, lower.quality], ['hls', 'video', '480']);
    await admin.json(`/api/sessions/${lower.sessionId}`, undefined, 'DELETE');
    assert.equal((await admin.json(`/api/play/${film.id}`, { quality: 'best' })).quality, 'auto', 'unknown choices are ignored');
    db.prepare('UPDATE items SET height = 180 WHERE id = ?').run(film.id);
  });

  test('only video conversion is strictly limited', async () => {
    const heavy = await movie('Ancient Film');
    const light = await movie('Shared Film');
    const started: [Browser, any][] = [];
    for (const who of [admin, viewers[0]!]) started.push([who, await who.json(`/api/play/${heavy.id}`, {})]);
    // Conversions run behind the server, so that it can always answer.
    const converters = execFileSync('pgrep', ['-P', String(process.pid), 'ffmpeg']).toString().trim().split('\n');
    assert.equal(converters.length, 2);
    for (const pid of converters) {
      assert.ok(Number(execFileSync('ps', ['-o', 'ni=', '-p', pid]).toString()) >= 10, `ffmpeg ${pid} is behind`);
    }
    assert.equal(await viewers[1]!.status(`/api/play/${heavy.id}`, {}), 503);
    started.push([viewers[1]!, await viewers[1]!.json(`/api/play/${light.id}`, {})]);
    await admin.json('/api/settings', { maxStreams: 3 }, 'PATCH');
    assert.equal(await viewers[2]!.status(`/api/play/${light.id}`, {}), 503);
    await admin.json('/api/settings', { maxStreams: 10, maxTranscodes: 3 }, 'PATCH');
    started.push([viewers[2]!, await viewers[2]!.json(`/api/play/${heavy.id}`, {})]);
    for (const [who, p] of started) await who.json(`/api/sessions/${p.sessionId}`, undefined, 'DELETE');
  });

  test('conversion pauses ahead of the viewer and deletes what was watched', async () => {
    const film = await movie('Shared Film');
    const playback = await admin.json(`/api/play/${film.id}`, { position: 0 });
    const dir = join(env.CINCINNEMI_DATA_DIR, 'transcodes', playback.sessionId);
    const segments = () => playlistSegments(readFileSync(join(dir, 'index.m3u8'), 'utf8'));
    const produced = () => segments().at(-1)!.end;
    await sleep(3500);
    await app.transcoder.tidy();
    await sleep(500);
    const paused = produced();
    await sleep(3000);
    assert.equal(produced(), paused, 'no more is converted while far ahead');
    assert.ok(paused < 50, `converted ${paused} s`);

    await admin.json(`/api/progress/${film.id}`, { position: paused - 1, sessionId: playback.sessionId });
    await app.transcoder.tidy();
    await sleep(2500);
    assert.ok(produced() > paused, 'conversion continues when the viewer catches up');
    await app.transcoder.tidy();
    const files = new Set(readdirSync(dir));
    for (const segment of segments()) {
      if (segment.end < paused - 1 - 6) assert.ok(!files.has(segment.name), `${segment.name} was deleted`);
    }
    assert.ok(files.has(segments().at(-1)!.name));
    await admin.json(`/api/sessions/${playback.sessionId}`, undefined, 'DELETE');
    assert.ok(!existsSync(dir));
  });

  test('progress is never written into another profile, and rows can be tidied', async () => {
    const film = await movie('Plain Film');
    const [anna, bence] = viewers as [Browser, Browser];
    assert.equal(await bence.status(`/api/progress/${film.id}`, { position: 33, userId: ids[0] }), 409);
    await anna.json(`/api/progress/${film.id}`, { position: 33, userId: ids[0] });
    const continuing = async () => {
      const row = (await anna.json('/api/home')).rows.find((r: any) => r.title === 'Continue watching');
      return (row?.items ?? []).map((i: any) => i.id);
    };
    assert.ok((await continuing()).includes(film.id));
    await anna.json(`/api/items/${film.id}/hide`, {});
    assert.ok(!(await continuing()).includes(film.id));
    assert.equal((await anna.json(`/api/items/${film.id}`)).position, 33, 'the place is kept');
    await anna.json(`/api/progress/${film.id}`, { position: 34 });
    assert.ok((await continuing()).includes(film.id), 'watching again brings it back');
  });

  test('my list and ratings are personal and shape the home page', async () => {
    const [anna, bence] = viewers as [Browser, Browser];
    // Three films share a category; one also shares an actor.
    db.exec(`UPDATE items SET genres = '["Comedy"]', rating = 8 WHERE kind = 'movie'`);
    db.prepare(`UPDATE items SET people = '{"cast":["Same Star"]}' WHERE title IN ('Shared Film', 'Ancient Film')`).run();
    const shared = await movie('Shared Film');
    const ancient = await movie('Ancient Film');

    await anna.json(`/api/items/${shared.id}/list`, { listed: true });
    await anna.json(`/api/items/${shared.id}/list`, { listed: true });
    assert.deepEqual((await anna.json('/api/my-list')).map((c: any) => c.id), [shared.id]);
    assert.deepEqual(await bence.json('/api/my-list'), []);
    assert.equal(await anna.status(`/api/items/${shared.id}/list`, { listed: 'yes' }), 400);

    let detail = await anna.json(`/api/items/${shared.id}`);
    assert.equal(detail.inList, true);
    assert.equal(detail.similar[0].id, ancient.id, 'a shared actor counts');
    await anna.json(`/api/items/${ancient.id}/reaction`, { value: -1 });
    detail = await anna.json(`/api/items/${shared.id}`);
    assert.ok(!detail.similar.some((c: any) => c.id === ancient.id), 'disliked titles are not suggested');
    assert.equal(await anna.status(`/api/items/${shared.id}/reaction`, { value: 5 }), 400);

    await anna.json(`/api/items/${shared.id}/reaction`, { value: 1 });
    await anna.json(`/api/items/${ancient.id}/reaction`, { value: 0 });
    const home = await anna.json('/api/home');
    const row = (key: string) => home.rows.find((r: any) => r.key === key);
    assert.deepEqual(row('list').items.map((c: any) => c.id), [shared.id]);
    assert.equal(row('genre').title, 'Comedy');
    assert.equal(row('genre').items.length, 3);
    assert.equal(row('rated').items.length, 3);
    assert.deepEqual(row('because').values, { title: 'Shared Film' });
    assert.equal((await bence.json('/api/home')).rows.find((r: any) => r.key === 'list'), undefined);

    await anna.json(`/api/items/${shared.id}/list`, { listed: false });
    assert.deepEqual(await anna.json('/api/my-list'), []);
  });

  test('chapters named intro and credits can be skipped', async () => {
    const folder = join(media, 'movies', 'Chaptered Film (2022)');
    const plain = join(root, 'plain.mkv');
    video(plain, 6);
    mkdirSync(folder);
    const chapter = (start: number, end: number, title: string) =>
      `[CHAPTER]\nTIMEBASE=1/1\nSTART=${start}\nEND=${end}\ntitle=${title}\n`;
    writeFileSync(join(root, 'chapters.txt'), `;FFMETADATA1\n${chapter(0, 2, 'Intro')}${chapter(2, 4, 'Scene 1')}${chapter(4, 6, 'End Credits')}`);
    execFileSync('ffmpeg', ['-v', 'error', '-i', plain, '-i', join(root, 'chapters.txt'), '-map', '0', '-map_metadata', '1', '-map_chapters', '1', '-c', 'copy', join(folder, 'Chaptered Film (2022).mkv')]);
    await app.scanner.scan();
    const playback = await admin.json(`/api/play/${(await movie('Chaptered Film')).id}`, {});
    assert.deepEqual(playback.markers, [
      { kind: 'intro', start: 0, end: 2 },
      { kind: 'credits', start: 4, end: 6 },
    ]);
    await admin.json(`/api/sessions/${playback.sessionId}`, undefined, 'DELETE');
    rmSync(folder, { recursive: true });
    await app.scanner.scan();
  });

  test('folders can only be chosen inside the media roots', async () => {
    const top = await admin.json('/api/folders');
    assert.ok(top.folders.some((f: any) => f.path === media));
    const inside = await admin.json(`/api/folders?path=${encodeURIComponent(media)}`);
    assert.deepEqual(inside.folders.map((f: any) => f.name), ['extra', 'movies']);
    assert.equal(inside.parent, null);
    for (const path of ['/etc', root, `${media}/..`, `${media}/escape`, env.CINCINNEMI_DATA_DIR]) {
      assert.equal(await admin.status(`/api/folders?path=${encodeURIComponent(path)}`), 403, path);
      assert.equal(await admin.status('/api/libraries', { kind: 'movies', path }), 403, path);
    }
    assert.equal(await admin.status('/api/libraries', { kind: 'movies', path: `${media}/missing` }), 404);
    assert.equal(await admin.status('/api/libraries', { kind: 'movies', path: media }), 409, 'overlap');
  });

  test('libraries are added, scanned, refreshed and removed from the app', async () => {
    const extra = join(media, 'extra');
    const added = await admin.json('/api/libraries', { kind: 'movies', path: extra });
    await app.scanner.scan(added.id);
    let list = await admin.json('/api/libraries');
    assert.equal(list.find((l: any) => l.id === added.id).movies, 1);
    await admin.json('/api/scan', { libraryId: added.id, refresh: true });
    await app.scanner.scan();
    assert.ok(await movie('Another Film'));
    assert.equal(await admin.status('/api/scan', { libraryId: 999 }), 404);

    // Removing one library while a scan runs must not leave its titles behind.
    const scanning = app.scanner.scan();
    await admin.json(`/api/libraries/${added.id}`, undefined, 'DELETE');
    await scanning;
    await app.scanner.scan();
    assert.equal(await movie('Another Film'), undefined);
    assert.ok(existsSync(join(extra, 'Another Film (2001)', 'Another Film (2001).mp4')), 'files stay');

    // A library removed in the app stays removed after a restart.
    list = await admin.json('/api/libraries');
    assert.equal(list.length, 1);
    await admin.json(`/api/libraries/${list[0].id}`, undefined, 'DELETE');
    await app.close();
    db.close();
    await startServer();
    assert.deepEqual(await admin.json('/api/libraries'), []);
    const back = await admin.json('/api/libraries', { kind: 'movies', path: env.CINCINNEMI_MOVIES });
    await app.scanner.scan(back.id);
    assert.ok(await movie('Shared Film'));
  });

  test('settings are validated, kept after restart, and never reveal the key', async () => {
    for (const bad of [{ maxTranscodes: 0 }, { subtitleEncoding: 'nope' }, { tmdbLanguage: 'hungarian' }, { scanIntervalMinutes: 1.5 }]) {
      assert.equal(await admin.status('/api/settings', bad, 'PATCH'), 400, JSON.stringify(bad));
    }
    assert.equal(await admin.status('/api/settings', { opensubtitlesKey: 'not a key!' }, 'PATCH'), 400);
    assert.equal((await admin.json('/api/subtitle-account')).available, false, 'no key, no subtitle downloads');
    await admin.json('/api/settings', { subtitleEncoding: 'windows-1250', scanIntervalMinutes: 0, tmdbLanguage: 'hu-HU', opensubtitlesKey: 'abc123XYZ', ignored: 1 }, 'PATCH');
    await app.close();
    db.close();
    await startServer();
    const settings = await admin.json('/api/settings');
    assert.deepEqual(
      [settings.subtitleEncoding, settings.scanIntervalMinutes, settings.tmdbLanguage, settings.tmdbKeySet],
      ['windows-1250', 0, 'hu-HU', false],
    );
    assert.ok(!('tmdbKey' in settings) && !('opensubtitlesKey' in settings));
    assert.equal(settings.opensubtitlesKeySet, true);
    assert.equal((await admin.json('/api/subtitle-account')).available, true, 'the saved key turns downloads on');
    assert.equal((await admin.json('/api/settings', { opensubtitlesKey: '' }, 'PATCH')).opensubtitlesKeySet, false);
    assert.equal((await admin.json('/api/subtitle-account')).available, false, 'and removing it turns them off');
  });

  test('administrators manage accounts without locking everyone out', async () => {
    const [anna] = viewers as [Browser];
    assert.equal(await admin.status(`/api/users/${adminId}`, { isAdmin: false }, 'PATCH'), 400);
    assert.equal(await admin.status(`/api/users/${adminId}`, undefined, 'DELETE'), 400);
    assert.equal(await admin.status(`/api/users/${ids[0]}`, { name: 'Changed', password: 'short' }, 'PATCH'), 400);
    assert.equal((await anna.json('/api/status')).user.name, 'Anna', 'nothing changed');

    await admin.json(`/api/users/${ids[0]}`, { password: 'a brand new password' }, 'PATCH');
    const after = await anna.json('/api/status');
    assert.deepEqual([after.user, after.profiles], [null, []], 'signed out everywhere');
    await anna.json('/api/login', { username: 'anna', password: 'a brand new password' });

    await admin.json(`/api/users/${ids[0]}`, { isAdmin: true }, 'PATCH');
    assert.equal(await anna.status('/api/settings'), 200);
    await anna.json('/api/profiles/leave', {});
    assert.equal(await anna.status('/api/profiles/switch', { userId: ids[0] }), 403, 'now needs a password');

    await admin.json(`/api/users/${ids[1]}`, undefined, 'DELETE');
    assert.equal(await viewers[1]!.status('/api/home'), 401);
    assert.equal(await admin.status(`/api/users/${ids[1]}`, {}, 'PATCH'), 404);
  });
});

test('upgrading from version 0.2 looks titles up again and keeps history', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cincinnemi-upgrade2-'));
  const old = new DatabaseSync(join(dir, 'cincinnemi.db'));
  old.exec(MIGRATIONS[0]!);
  old.exec(MIGRATIONS[1]!);
  old.exec(`PRAGMA user_version = 2;
    INSERT INTO users (id, username, password_hash, is_admin, created_at) VALUES (1, 'a', 'x', 1, 0);
    INSERT INTO items (id, kind, key, root, path, title, signature, tmdb_checked, tmdb_id, added_at)
      VALUES (1, 'movie', 'file:/mnt/a/f.mkv', '/mnt/a', '/mnt/a/f.mkv', 'F', '1:1', 1, 99, 0);
    INSERT INTO my_list (user_id, item_id, added_at) VALUES (1, 1, 0);
    INSERT INTO progress (user_id, item_id, position, watched, updated_at) VALUES (1, 1, 77, 0, 5);`);
  old.close();
  const db = openDatabase(dir);
  const row = db.prepare('SELECT tmdb_id, tmdb_checked, signature, logo FROM items').get();
  // The match is looked up again with the better name reading; history stays.
  assert.deepEqual({ ...row }, { tmdb_id: null, tmdb_checked: 0, signature: null, logo: null });
  assert.equal((db.prepare('SELECT position FROM progress').get() as any).position, 77);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM my_list').get() as any).n, 1);
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('upgrading from the first version keeps accounts, titles and watch history', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cincinnemi-upgrade-'));
  const old = new DatabaseSync(join(dir, 'cincinnemi.db'));
  old.exec(MIGRATIONS[0]!);
  old.exec(`PRAGMA user_version = 1;
    INSERT INTO users (id, username, password_hash, is_admin, created_at) VALUES (1, 'erik', 'x', 1, 0);
    INSERT INTO items (id, kind, key, root, path, title, added_at) VALUES (1, 'movie', 'file:/mnt/a/f.mkv', '/mnt/a', '/mnt/a/f.mkv', 'F', 0);
    INSERT INTO progress (user_id, item_id, position, watched, updated_at) VALUES (1, 1, 1234, 0, 5);`);
  old.close();
  // Even without the old environment settings, scanned folders become libraries.
  const db = openDatabase(dir);
  const app = await createApp(db, loadConfig({ CINCINNEMI_DATA_DIR: dir }));
  assert.equal((db.prepare('SELECT position FROM progress').get() as any).position, 1234);
  assert.equal((db.prepare('SELECT signature FROM items').get() as any).signature, null, 'read again for chapters');
  assert.deepEqual({ ...db.prepare('SELECT kind, path FROM libraries').get() }, { kind: 'movies', path: '/mnt/a' });
  // The folder is unreachable here, which must not delete anything.
  await app.scanner.scan();
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM items').get() as any).n, 1);
  assert.equal(app.setupCode, null);
  await app.close();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});
