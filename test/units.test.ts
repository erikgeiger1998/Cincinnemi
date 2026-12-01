import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hashPassword, RateLimiter, validateCredentials, verifyPassword } from '../server/auth.ts';
import { parseRange } from '../server/http.ts';
import { parseEpisodeName, parseMovieName } from '../server/names.ts';
import { parseNfo } from '../server/nfo.ts';
import { planPlayback, type Playable } from '../server/playback.ts';
import { decodeSubtitle, toWebVtt } from '../server/subtitles.ts';

test('movie names', () => {
  const cases: [string, string, number | null][] = [
    ['Heat (1995)', 'Heat', 1995],
    ['The.Matrix.1999.1080p.BluRay.x264-GROUP', 'The Matrix', 1999],
    ['2001 A Space Odyssey (1968)', '2001 A Space Odyssey', 1968],
    ['Blade Runner 2049 (2017) [2160p]', 'Blade Runner 2049', 2017],
    ['1917', '1917', null],
    ['Home Video', 'Home Video', null],
    ['Some_Film_720p_WEB-DL', 'Some Film', null],
  ];
  for (const [input, title, year] of cases) assert.deepEqual(parseMovieName(input), { title, year }, input);
});

test('episode names', () => {
  assert.deepEqual(parseEpisodeName('Show.S02E05.The.Visit.1080p'), { season: 2, episode: 5, title: 'The Visit' });
  assert.deepEqual(parseEpisodeName('Show - 1x09'), { season: 1, episode: 9, title: null });
  assert.deepEqual(parseEpisodeName('s01e01e02'), { season: 1, episode: 1, title: null });
  assert.deepEqual(parseEpisodeName('03 - Pilot', 'Season 4'), { season: 4, episode: 3, title: 'Pilot' });
  assert.equal(parseEpisodeName('Film 1920x1080'), null);
  assert.equal(parseEpisodeName('Behind the scenes'), null);
});

test('nfo files', () => {
  const nfo = parseNfo(`<movie><title>Tom &amp; Jerry</title><year>1992</year>
    <plot><![CDATA[A <classic>.]]></plot><genre>Comedy</genre><genre>Family</genre>
    <rating>6.4</rating><actor><name>X</name><title>Wrong</title></actor></movie>`);
  assert.deepEqual(nfo, {
    title: 'Tom & Jerry', year: 1992, overview: 'A <classic>.', rating: 6.4, genres: ['Comedy', 'Family'],
  });
});

test('byte ranges', () => {
  assert.equal(parseRange(undefined, 100), null);
  assert.deepEqual(parseRange('bytes=0-', 100), { start: 0, end: 99 });
  assert.deepEqual(parseRange('bytes=10-500', 100), { start: 10, end: 99 });
  assert.deepEqual(parseRange('bytes=-10', 100), { start: 90, end: 99 });
  assert.equal(parseRange('bytes=100-', 100), 'invalid');
  assert.equal(parseRange('bytes=5-1', 100), 'invalid');
});

test('subtitles are converted and shifted', () => {
  const srt = '1\r\n00:00:05,000 --> 00:00:07,500\r\n<font color="red">Hi</font>\r\n\r\n2\r\n00:01:00,000 --> 00:01:02,000\r\nBye\r\n';
  const vtt = toWebVtt(srt, 6);
  assert.match(vtt, /^WEBVTT/);
  assert.match(vtt, /00:00:00\.000 --> 00:00:01\.500\nHi/);
  assert.match(vtt, /00:00:54\.000 --> 00:00:56\.000\nBye/);
  assert.doesNotMatch(toWebVtt(srt, 30), /Hi/);
  assert.match(toWebVtt('WEBVTT\n\n00:05.000 --> 00:06.000 align:start\nShort form'), /00:00:05\.000/);
});

test('legacy subtitle encodings', () => {
  // "ștă" in windows-1250, as used by many Romanian subtitle files.
  assert.equal(decodeSubtitle(new Uint8Array([0xba, 0x74, 0xe3]), 'windows-1250'), 'ştă');
  assert.equal(decodeSubtitle(new TextEncoder().encode('ștă'), 'windows-1250'), 'ștă');
});

test('playback decisions', () => {
  const item = (over: Partial<Playable> = {}): Playable => ({
    id: 1, path: '/m/a.mp4', duration: 100, videoCodec: 'h264', pixelFormat: 'yuv420p', height: 1080,
    audio: [{ index: 0, codec: 'aac', language: null, title: null, channels: 2, isDefault: true }],
    ...over,
  });
  assert.deepEqual(planPlayback(item(), 0, {}), { mode: 'direct' });
  assert.deepEqual(planPlayback(item({ path: '/m/a.mkv' }), 0, {}), { mode: 'hls', copyVideo: true });
  assert.deepEqual(planPlayback(item({ videoCodec: 'hevc' }), 0, {}), { mode: 'hls', copyVideo: false });
  assert.deepEqual(planPlayback(item({ videoCodec: 'hevc' }), 0, { hevc: true }), { mode: 'direct' });
  assert.deepEqual(planPlayback(item({ pixelFormat: 'yuv420p10le' }), 0, {}), { mode: 'hls', copyVideo: false });
  const twoTracks = item({ audio: [...item().audio, { ...item().audio[0]!, index: 1, isDefault: false }] });
  assert.deepEqual(planPlayback(twoTracks, 1, {}), { mode: 'hls', copyVideo: true });
});

test('passwords and limits', async () => {
  const hash = await hashPassword('correct horse battery');
  assert.equal(await verifyPassword('correct horse battery', hash), true);
  assert.equal(await verifyPassword('wrong horse battery', hash), false);
  assert.equal(validateCredentials('ana', 'long enough password'), null);
  assert.ok(validateCredentials('ana', 'short'));
  assert.ok(validateCredentials('a b', 'long enough password'));
  const limiter = new RateLimiter(2, 1000);
  assert.deepEqual([limiter.allow('a', 0), limiter.allow('a', 1), limiter.allow('a', 2)], [true, true, false]);
  assert.equal(limiter.allow('a', 1001), true);
});
