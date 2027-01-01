import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { VERSION } from '../server/version.ts';

const root = join(import.meta.dirname, '..');
const context: { globalThis?: unknown; cincinnemiAddress?: { parse(input: string): string[] } } = {};
runInNewContext(readFileSync(join(root, 'apps/webos/address.js'), 'utf8'), context);
// Arrays from another context are compared by value.
const parse = (input: string) => [...context.cincinnemiAddress!.parse(input)];

test('the TV app accepts local addresses and https web addresses', () => {
  assert.deepEqual(parse('192.168.1.50'), ['http://192.168.1.50:8484', 'http://192.168.1.50', 'https://192.168.1.50']);
  assert.deepEqual(parse('http://192.168.1.50:80'), ['http://192.168.1.50']);
  assert.deepEqual(parse('nas.local:9000'), ['http://nas.local:9000', 'https://nas.local:9000']);
  assert.deepEqual(parse('cinema.example.com'), ['https://cinema.example.com']);
  assert.deepEqual(parse('https://cinema.example.com/x?y=1'), ['https://cinema.example.com']);
  assert.deepEqual(parse('[fd00::5]:8484'), ['http://[fd00::5]:8484', 'https://[fd00::5]:8484']);
});

test('the TV app refuses unsafe and broken addresses', () => {
  for (const input of [
    '', 'http://cinema.example.com', 'http://8.8.8.8', 'ftp://nas.local', 'user:pw@nas.local', 'two words',
    '3232235826', '0x7f.1', '192.168.1.50:99999', 'javascript://alert(1)',
  ]) {
    // The error comes from another JavaScript context, so it is recognised by its wording.
    assert.throws(() => parse(input), { message: /address/i }, `accepted "${input}"`);
  }
});

test('the TV app form accepts an address typed without http', () => {
  // A "url" field would otherwise block the form before the script sees it.
  assert.match(readFileSync(join(root, 'apps/webos/index.html'), 'utf8'), /<form id="connect" novalidate/);
});

test('up and down go to the nearest line, never past it', async () => {
  const { nextLine } = await import('../web/src/tv.ts');
  const box = (left: number, top: number, width = 100, height = 40) => ({ left, top, right: left + width, bottom: top + height });
  const summary = box(0, 500, 1900);
  const tabs = [box(70, 580), box(200, 580), box(900, 580)];
  const farAndAligned = box(900, 1400);
  assert.equal(nextLine(summary, [farAndAligned, ...tabs], 'down'), 1, 'the first tab, not the one in the middle');
  assert.equal(nextLine(box(900, 0), [box(70, 100), farAndAligned], 'down'), 0, 'a nearer line wins over alignment');
  assert.equal(nextLine(box(70, 580), [summary, box(70, 100)], 'up'), 0);
  assert.equal(nextLine(box(70, 580), [box(70, 100)], 'down'), -1);
});

test('app versions match the server', () => {
  assert.equal(JSON.parse(readFileSync(join(root, 'apps/webos/appinfo.json'), 'utf8')).version, VERSION);
  assert.match(readFileSync(join(root, 'apps/mobile/pubspec.yaml'), 'utf8'), new RegExp(`^version: ${VERSION}\\+`, 'm'));
});

test('the place in a film is known between late readings of its clock', async () => {
  const { FilmClock } = await import('../web/src/separateSound.ts');
  const clock = new FilmClock();
  // The film really is at 100 + now; each reading is late by up to 0.25 s.
  const late = [0.2, 0.05, 0.25, 0.1, 0.01, 0.15];
  late.slice(0, 3).forEach((by, i) => clock.read(100 + i - by, i, 1));
  assert.equal(clock.at(3, 1), null, 'too few readings');
  late.forEach((by, i) => clock.read(103 + i - by, 3 + i, 1));
  assert.ok(Math.abs(clock.at(10, 1)! - 110) < 0.02);
  clock.read(500, 11, 1);
  assert.equal(clock.at(11, 1), null, 'a jump starts afresh');
});
