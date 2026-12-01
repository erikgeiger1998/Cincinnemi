# Cincinnemi

A self-hosted streaming server for your own movies and TV shows, with a cinematic web
interface for desktop and phone.

> Early version (0.1). Expect rough edges.

## What it does

- Scans movie and TV folders, including `.nfo` files and local artwork
- Optional posters and descriptions from TMDB
- Home screen with featured titles, continue watching and genre rows
- Search, movie pages, seasons and episodes
- Plays files directly when the browser can; otherwise converts only what is needed
- Resume, next-episode autoplay, audio track choice, text subtitles
- Separate accounts with their own watch history
- No third-party packages in the running server

## Not yet

- Hardware accelerated conversion (conversion runs on the processor)
- HDR to SDR tone mapping, so converted HDR video looks washed out
- Picture-based subtitles (PGS, VobSub)
- Manual correction of wrong matches
- TV, Android and iOS apps, music, live TV
- Docker image

## Try it on your computer

You need Node.js 24 or newer and FFmpeg.

```bash
git clone https://github.com/erikgeiger1998/cincinnemi.git
```

```bash
cd cincinnemi
```

```bash
npm ci
```

```bash
npm run build
```

```bash
deploy/demo-media.sh
```

```bash
CINCINNEMI_HOST=127.0.0.1 CINCINNEMI_MOVIES=demo-media/movies CINCINNEMI_SHOWS=demo-media/tv npm start
```

Open <http://127.0.0.1:8484> and enter the setup code printed in the terminal.

## Install on a server

See [Installing on Proxmox VE](docs/proxmox.md). The install script targets Debian 13.
All settings are described in [the example file](deploy/cincinnemi.env.example).

## Naming your files

```
movies/Film Name (2019)/Film Name (2019).mkv
movies/Film Name (2019)/Film Name (2019).en.srt
movies/Film Name (2019)/poster.jpg
tv/Show Name/Season 1/Show Name S01E01 Episode Title.mkv
```

Artwork may be called `poster`, `folder`, `cover`, `fanart` or `backdrop` (JPG, PNG or
WebP). Symbolic links are ignored.

## How playback works

| Your file | What the server does | Processor load |
| --- | --- | --- |
| MP4 with H.264 and AAC | Sends it as it is | Minimal |
| H.264 in MKV, or with AC3 or DTS sound | Repackages video, converts audio | Low |
| Other video formats | Converts video to H.264, up to 1080p | High |

HEVC and AV1 are sent without video conversion when the viewer's browser supports them.

## Security

- The first account requires a one-time code from the server log
- Passwords are hashed with scrypt; sign-in attempts are rate limited
- Every title, image, subtitle and stream requires a signed-in session
- Media folders are only read

Always use HTTPS through a reverse proxy when reachable from the internet. This project
has not had an independent security audit.

## Development

Run the server and the interface in two terminals:

```bash
npm run dev
```

```bash
npm run dev:web
```

Before sending a change:

```bash
npm run check
```

`server/` is TypeScript that Node runs directly, `web/` is React, and tests in `test/`
generate their own video files.

## Legal

Use Cincinnemi only with media you have the right to store and stream. It is an
independent project, not affiliated with Jellyfin, Plex, Netflix or Amazon.

## Credits

<a href="https://www.themoviedb.org"><img src="web/public/tmdb-logo.svg" alt="TMDB" width="120"></a>

This product uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise
approved by TMDB.

TMDB lookups are optional and each installation uses its own API key. Commercial use
requires a separate agreement with TMDB, see its
[API terms](https://www.themoviedb.org/api-terms-of-use). The TMDB logo belongs to TMDB
and is not covered by this project's license.

## License

Licensed under the [GNU General Public License v3.0 or later](LICENSE).
