import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { APP_LANGUAGES } from '../server/languages.ts';
import { TRANSLATIONS } from '../web/src/translations.ts';

const src = join(import.meta.dirname, '..', 'web', 'src');

test('every interface text has a Hungarian and a Romanian translation', () => {
  const missing: string[] = [];
  for (const file of readdirSync(src).filter((name) => /\.tsx?$/.test(name))) {
    const code = readFileSync(join(src, file), 'utf8');
    // Quoted text inside t(...), including both sides of a "t(a ? 'x' : 'y')".
    for (const call of code.matchAll(/(?<![\w.])t\(\s*([^()]*?(?:\([^()]*\))?[^()]*?)(?:,\s*\{|\))/g)) {
      const first = call[1]!;
      const literals = first.includes('?') && !/^['"]/.test(first) ? first.slice(first.indexOf('?') + 1) : first;
      for (const match of literals.matchAll(/'((?:[^'\\]|\\.)*)'/g)) {
        if (!Object.hasOwn(TRANSLATIONS, match[1]!)) missing.push(`${file}: ${match[1]}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

test('translations keep their placeholders', () => {
  const names = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const [english, others] of Object.entries(TRANSLATIONS)) {
    for (const other of others) assert.deepEqual(names(other), names(english), english);
  }
  assert.deepEqual(Object.keys(APP_LANGUAGES), ['en', 'hu', 'ro']);
});
