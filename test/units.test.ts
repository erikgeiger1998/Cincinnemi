import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { hashPassword, RateLimiter, validateCredentials, verifyPassword } from '../server/auth.ts';
import { parseRange } from '../server/http.ts';
import {
  isExtraFile, isExtraFolder, parseEpisodeName, parseMovieName, parseSeasonFolder, parseShowName,
} from '../server/names.ts';
import { parseNfo } from '../server/nfo.ts';
import { planPlayback, readCapabilities, type Playable } from '../server/playback.ts';
import { decodeSubtitle, toWebVtt } from '../server/subtitles.ts';
import { VERSION } from '../server/version.ts';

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

test('show names come out of release folders', () => {
  const cases: [string, string, number | null, number | null][] = [
    ['Signal.Lab.S01.1080p.AMZN.WEB-DL.DDP5.1.H.264.HUN-GRP', 'Signal Lab', null, 1],
    ['Signal.Lab.S02.HUN.720p.WEB.x264', 'Signal Lab', null, 2],
    ['Signal Lab 1. évad', 'Signal Lab', null, 1],
    ['Signal.Lab.Season.3.Complete.BDRip', 'Signal Lab', null, 3],
    ['Signal.Lab.2019.S01-S03.1080p', 'Signal Lab', 2019, null],
    ['Signal Lab (2019)', 'Signal Lab', 2019, null],
    ['9-1-1', '9-1-1', null, null],
    ['Season of the Witch', 'Season of the Witch', null, null],
  ];
  for (const [input, title, year, season] of cases) {
    assert.deepEqual(parseShowName(input), { title, year }, input);
    assert.equal(parseSeasonFolder(input), season, input);
  }
});

test('release marks are removed without harming real titles', () => {
  assert.equal(parseMovieName('Heat.HUN.DVDRip.XviD').title, 'Heat');
  assert.equal(parseMovieName('Attila the Hun (2001)').title, 'Attila the Hun');
  assert.equal(parseMovieName('A Complete Unknown (2024)').title, 'A Complete Unknown');
  const episode = (name: string) => parseEpisodeName(name)?.title;
  assert.equal(episode('Signal.Lab.S01E01.HUN.1080p.WEB-DL'), null);
  assert.equal(episode('Signal.Lab.S01E02.The.Visit.HUN.AMZN.WEB-DL.1080p'), 'The Visit');
  assert.equal(episode('Signal.Lab.S01E03.MULTi.1080p'), null);
  assert.deepEqual(parseEpisodeName('Signal.Lab.1.evad.05.resz.hun'), { season: 1, episode: 5, title: null });
});

test('samples and other extras are recognised', () => {
  for (const name of [
    'sample', 'Sample-heat.1995', 'sample_heat', 'Heat.1995.1080p-GRP.sample', 'heat-sample', 'heat.sample2',
    'Heat (1995)-trailer', 'Heat Trailer', 'Heat [Sample]', 'Heat-behindthescenes', 'Heat-deleted2',
    'Heat-featurette', 'proof', 'RARBG.com', 'www.example.org',
  ]) {
    assert.equal(isExtraFile(name), true, name);
  }
  for (const name of [
    'Heat (1995)', 'The.Interview.2014.1080p', 'Free.Sample.2012', 'Trailer Park Boys S01E01', 'Samples of Life (2001)',
    'The Trailer (2020)', 'Deleted (2022)', 'Spider-Man (2002)', 'Short.Term.12.2013',
  ]) {
    assert.equal(isExtraFile(name), false, name);
  }
  for (const name of ['Sample', 'Samples', 'Extras', 'Extrák', 'Bónusz', 'Featurettes', 'Proof', 'Trailers']) {
    assert.equal(isExtraFolder(name), true, name);
  }
  for (const name of ['Season 1', 'Heat (1995)', 'The Extra Man (2010)']) assert.equal(isExtraFolder(name), false, name);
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

test('apps and TVs that open MKV files get them as they are', () => {
  const item: Playable = {
    id: 1, path: '/m/a.mkv', duration: 100, videoCodec: 'hevc', pixelFormat: 'yuv420p10le', height: 2160,
    audio: [{ index: 0, codec: 'eac3', language: null, title: null, channels: 6, isDefault: true }],
  };
  assert.deepEqual(planPlayback(item, 0, { mkv: true, hevc: true, ac3: true }), { mode: 'direct' });
  assert.deepEqual(planPlayback(item, 0, { mkv: true, hevc: true }), { mode: 'hls', copyVideo: true }, 'sound is converted');
  assert.deepEqual(planPlayback(item, 0, { hevc: true, ac3: true }), { mode: 'hls', copyVideo: true }, 'no MKV support');
  assert.deepEqual(planPlayback(item, 0, { mkv: true, ac3: true }), { mode: 'hls', copyVideo: false });
  assert.deepEqual(readCapabilities({ mkv: 'yes', ac3: true, other: 1 }), {
    hevc: false, av1: false, mkv: false, ac3: true, dts: false,
  });
});

test('the version is the same everywhere', () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  assert.equal(JSON.parse(read('package.json')).version, VERSION);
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

test('holding an arrow winds faster the longer it is held', async () => {
  const { scrubStep } = await import('../web/src/format.ts');
  assert.deepEqual([0, 7, 8, 19, 20, 100].map(scrubStep), [10, 10, 30, 30, 60, 60]);
});
