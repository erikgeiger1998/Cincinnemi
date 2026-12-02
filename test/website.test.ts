import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';

const site = join(import.meta.dirname, '..', 'website');
const dist = join(site, 'dist');
execFileSync('node', [join(site, 'build.mjs')], { env: { ...process.env, SITE_URL: 'https://example.test/site/' } });
const pages = readdirSync(dist).filter((name) => name.endsWith('.html'));
const read = (name: string) => readFileSync(join(dist, name), 'utf8');

test('the site has every page the stores ask for', () => {
  for (const name of ['index.html', 'privacy.html', 'terms.html', 'support.html', 'apps.html', 'guide.html', 'self-host.html', 'reference.html', 'proxmox.html', '404.html']) {
    assert.ok(pages.includes(name), name);
  }
  const privacy = read('privacy.html');
  for (const id of ['summary', 'who', 'device', 'permissions', 'server', 'third-parties', 'children', 'deletion', 'rights', 'contact']) {
    assert.match(privacy, new RegExp(`id="${id}"`), `privacy section ${id}`);
  }
  assert.match(read('support.html'), /id="delete"/, 'a data deletion address for Google Play');
});

test('every page has a title, a description and working local links', () => {
  for (const name of pages) {
    const html = read(name);
    assert.match(html, /<title>[^<]{5,}<\/title>/, `${name} title`);
    assert.match(html, /<meta name="description" content="[^"]{40,}"/, `${name} description`);
    if (name === '404.html') continue;
    for (const [, target] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
      if (/^(https?:|mailto:|data:)/.test(target!) || target === '#') continue;
      const [path, hash] = target!.split('#') as [string, string | undefined];
      const file = path === '' ? name : path === './' ? 'index.html' : path.split('?')[0]!;
      const full = resolve(dist, dirname(name), file);
      assert.ok(existsSync(full), `${name} links to a missing file: ${target}`);
      if (hash && file.endsWith('.html')) {
        assert.match(readFileSync(full, 'utf8'), new RegExp(`id="${hash}"`), `${name} links to a missing place: ${target}`);
      }
    }
  }
});

test('the site loads nothing from other websites, as its privacy policy promises', () => {
  for (const name of pages) {
    const html = read(name);
    assert.doesNotMatch(html, /<(?:script|img|iframe|video|audio|source)\b[^>]*\bsrc="https?:/i, `${name} loads an outside file`);
    for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
      // A canonical address only names the page; everything else a link tag points to is loaded.
      if (/rel="canonical"/i.test(tag)) continue;
      assert.doesNotMatch(tag, /\bhref="https?:/i, `${name} loads an outside file: ${tag}`);
    }
  }
  const css = read('assets/css/site.css');
  assert.doesNotMatch(css, /url\(\s*['"]?https?:/i);
  assert.doesNotMatch(css, /@import/);
  assert.doesNotMatch(readFileSync(join(dist, 'assets/js/site.js'), 'utf8'), /fetch\(|XMLHttpRequest|sendBeacon/);
});

test('the sitemap lists the pages and uses the address it was built for', () => {
  const map = read('sitemap.xml');
  assert.match(map, /<loc>https:\/\/example\.test\/site\/<\/loc>/);
  assert.match(map, /<loc>https:\/\/example\.test\/site\/privacy\.html<\/loc>/);
  assert.doesNotMatch(map, /404/);
  assert.match(read('robots.txt'), /Sitemap: https:\/\/example\.test\/site\/sitemap\.xml/);
});

test('every section of the README and the Proxmox guide is on the website', () => {
  const everything = pages.map((name) => read(name)).join('\n');
  const plain = (text: string) => text.replace(/`/g, '').replace(/&/g, '&amp;');
  const readme = readFileSync(join(site, '..', 'README.md'), 'utf8').replace(/```[\s\S]*?```/g, '');
  // The Download and Apps sections are told in the apps page's own words; the rest is shown as it is.
  const own = ['Contents', 'Download', 'Help test the Android app', 'How it fits together', 'Apps', 'Using Cincinnemi', 'iPhone, iPad, Android and Google TV', 'LG television'];
  for (const [, title] of readme.matchAll(/^##+ (.+)$/gm)) {
    if (own.includes(title!)) continue;
    assert.ok(everything.includes(`>${plain(title!)}</h`), `README section ${title}`);
  }
  const proxmox = readFileSync(join(site, '..', 'docs', 'proxmox.md'), 'utf8').replace(/```[\s\S]*?```/g, '');
  for (const [, title] of proxmox.matchAll(/^##+ (.+)$/gm)) {
    assert.ok(read('proxmox.html').includes(`>${plain(title!)}</h`), `Proxmox section ${title}`);
  }
  // The commands of the install guide are there too.
  assert.match(read('self-host.html'), /bash \/root\/cincinnemi\/deploy\/install\.sh/);
  assert.match(read('proxmox.html'), /pct create 200/);
});
