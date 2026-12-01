# Cincinnemi website

The project website: home page, apps, user guide, server guide, reference, support and
the legal pages that the app stores ask for. It is plain HTML, CSS and a little JavaScript,
built by one script with no packages.

```bash
node website/build.mjs
```

The result is in `website/dist`. To look at it:

```bash
python3 -m http.server 8800 -d website/dist
```

## How it is made

| Where | What |
| --- | --- |
| `src/pages/` | One file per page: a few `key: value` lines, then the page's HTML |
| `src/layout.html` | The header, footer and meta tags around every page |
| `src/icons.svg` | The icons, as one sprite |
| `public/` | Copied as it is: styles, scripts, fonts, pictures |
| `markdown.mjs` | A small renderer for the README and `docs/` |
| `demo/` | The fictional library behind the screenshots, and for app store review |

The guide, server and reference pages pull sections from the repository's `README.md` and
`docs/proxmox.md` with `{{readme:Section}}`, `{{readme:Section/Subsection}}` and
`{{doc:docs/proxmox.md}}`, so the website and the README cannot drift apart. The build
stops with an error if a README section is on no page.

The privacy policy says the site sets no cookies and loads nothing from other websites.
`test/website.test.ts` checks that, and checks every link.

## Publishing

`.github/workflows/pages.yml` builds and publishes the site to GitHub Pages whenever
something in `website/`, `README.md` or `docs/` changes on `main`.

Once, in the repository's **Settings → Pages**, set the source to **GitHub Actions**.

For a domain of your own, add it under **Settings → Pages**. The workflow builds with the
address Pages reports, so the links, the sitemap and the social previews follow it. To build
for another address by hand, set `SITE_URL`:

```bash
SITE_URL=https://cinema.example.com/ node website/build.mjs
```

## Screenshots

The pictures in `public/assets/img/shots` are real screens of the web interface, a
television and the phone app, taken with the demonstration library in `demo/`.
