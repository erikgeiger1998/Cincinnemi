// Builds the website into website/dist. No packages are needed: node website/build.mjs
//
// Every file in src/pages is one page. A page starts with a few "key: value" lines between
// "---" marks (title, description, nav, and optionally "schema"), then holds the HTML of its
// <main>. src/layout.html wraps each page. Everything in public/ is copied as it is.
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRenderer } from './markdown.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = join(here, 'dist');
// README sections that the website tells in its own pages, with their own pictures.
const OWN = new Set(['Contents', 'Download', 'Apps']);
// Where the site is served. Set SITE_URL when it moves to a domain of its own.
const SITE_URL = (process.env.SITE_URL ?? 'https://erikgeiger1998.github.io/Cincinnemi/').replace(/\/?$/, '/');
const BASE_PATH = new URL(SITE_URL).pathname;
const REPO = 'https://github.com/erikgeiger1998/Cincinnemi';
const UPDATED = '3 December 2026';
const YEAR = new Date().getFullYear();

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(join(here, 'public'), out, { recursive: true });

const root = join(here, '..');
const markdown = createRenderer({ repo: REPO, pages: { 'docs/proxmox.md': 'proxmox.html' } });
const readme = markdown.sections(readFileSync(join(root, 'README.md'), 'utf8'), 2);
const found = new Set();

/** {{readme:Section}}, {{readme:Section/Subsection}}, {{readme-body:Section}} and {{doc:path}} pull text from the project's own files. */
function include(text) {
  return text.replace(/\{\{(readme-body|readme|doc):([^}]+)\}\}/g, (whole, kind, name) => {
    if (kind === 'doc') {
      const source = readFileSync(join(root, name), 'utf8').replace(/^# .*\n/, '');
      return markdown.render(source);
    }
    const [title, subtitle] = name.split('/');
    const section = readme.find((item) => item.title === title);
    if (!section) throw new Error(`The README has no section "${title}"`);
    found.add(title);
    if (kind === 'readme-body') return markdown.render(section.body);
    if (!subtitle) return markdown.render(`## ${section.title}\n${section.body}`);
    const part = markdown.sections(section.body, 3).find((item) => item.title === subtitle);
    if (!part) throw new Error(`The README section "${title}" has no part "${subtitle}"`);
    return markdown.render(`### ${part.title}\n${part.body}`, { shift: 1 });
  });
}

/** The list of a page's sections, made from its own headings. */
const contents = (html) =>
  [...html.matchAll(/<h2 id="([^"]+)">(.*?)<\/h2>/g)]
    .map(([, id, label]) => `<a href="#${id}">${label.replace(/<[^>]+>/g, '')}</a>`)
    .join('\n    ');

const layout = readFileSync(join(here, 'src', 'layout.html'), 'utf8');
const sprite = readFileSync(join(here, 'src', 'icons.svg'), 'utf8');

const fill = (text, values) =>
  text.replace(/\{\{(\w+)\}\}/g, (whole, name) => (name in values ? String(values[name]) : whole));

const pages = [];
for (const file of readdirSync(join(here, 'src', 'pages')).filter((name) => name.endsWith('.html')).sort()) {
  const source = readFileSync(join(here, 'src', 'pages', file), 'utf8');
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(source);
  if (!match) throw new Error(`${file} has no header`);
  const meta = Object.fromEntries(
    match[1].split('\n').map((line) => {
      const at = line.indexOf(':');
      return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
    }),
  );
  const name = basename(file, '.html');
  // The home page is the site's root.
  const url = name === 'index' ? SITE_URL : `${SITE_URL}${name}.html`;
  const values = { SITE_URL, REPO, UPDATED, YEAR, BASE_PATH };
  const body = fill(include(match[2]), values);
  const html = fill(layout, {
    ...values,
    title: meta.title === 'Cincinnemi' ? 'Cincinnemi: your movies and shows, on every screen' : `${meta.title} · Cincinnemi`,
    description: meta.description,
    url,
    robots: meta.robots ?? 'index,follow',
    // The error page may be shown at any depth, so it needs addresses that start at the root.
    base: name === '404' ? `<base href="${BASE_PATH}">` : '',
    nav_home: meta.nav === 'home' ? ' aria-current="page"' : '',
    nav_apps: meta.nav === 'apps' ? ' aria-current="page"' : '',
    nav_host: meta.nav === 'host' ? ' aria-current="page"' : '',
    nav_support: meta.nav === 'support' ? ' aria-current="page"' : '',
    nav_guide: meta.nav === 'guide' ? ' aria-current="page"' : '',
    sprite,
    content: body.replace('{{toc}}', contents(body)),
  });
  writeFileSync(join(out, file), html);
  if (meta.robots !== 'noindex,follow') pages.push({ url, priority: name === 'index' ? '1.0' : '0.7' });
}

// Every section of the README is on the website somewhere.
const left = readme.map((item) => item.title).filter((title) => !found.has(title) && !OWN.has(title));
if (left.length) throw new Error(`These README sections are not on the website: ${left.join(', ')}`);

writeFileSync(
  join(out, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages
    .map((page) => `  <url><loc>${page.url}</loc><lastmod>2026-12-01</lastmod><priority>${page.priority}</priority></url>`)
    .join('\n')}\n</urlset>\n`,
);
writeFileSync(join(out, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}sitemap.xml\n`);
writeFileSync(join(out, '.nojekyll'), '');
console.log(`Built ${pages.length} pages into ${out}`);
