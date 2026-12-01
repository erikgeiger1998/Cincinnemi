import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const read = (path: string) =>
  readFileSync(join(import.meta.dirname, '..', path), 'utf8').replace(/\s+/g, ' ');

// Required by section 3 of https://www.themoviedb.org/api-terms-of-use
const NOTICE =
  'This product uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.';

test('the app and README carry the TMDB attribution', () => {
  for (const path of ['web/src/main.tsx', 'README.md']) {
    assert.ok(read(path).includes(NOTICE), `${path} shows the notice`);
    assert.ok(read(path).includes('tmdb-logo.svg'), `${path} shows the logo`);
  }
  const logo = read('web/public/tmdb-logo.svg');
  assert.ok(logo.startsWith('<svg '));
  assert.doesNotMatch(logo, /<script|<foreignObject|\son\w+=/i);
});
