# Cincinnemi for Windows

The installer, tray program and build script of the Windows version. People who only want
to use it should read the **On Windows** part of the main README.

## What is in it

| File | What |
| --- | --- |
| `Launcher.cs` | The tray program, `Cincinnemi.exe`. It starts the server with the bundled Node.js, restarts it if it stops, shows its address for the apps, and ends it when you quit |
| `installer.nsi` | The installer, for NSIS. It installs for the current person, with no administrator rights |
| `build.mjs`, `lib.ts` | Gathers the files, compiles the tray program and makes the installer |
| `assets/` | The icon and the installer's pictures, made from `docs/brand/icon.png` |

The installer holds the server (`app/`), the web interface, `runtime/node.exe` (Node.js, MIT),
and `ffmpeg/ffmpeg.exe` with `ffprobe.exe` (a GPL build by BtbN). `THIRD-PARTY.txt` in the
installer says so, and where their source is.

The tray program is written for the C# compiler that is part of Windows (C# 5), so that
building it needs nothing to install.

## Building

On Windows, with Node.js 24 and [NSIS](https://nsis.sourceforge.io) (`choco install nsis`):

```bash
npm ci
node desktop/windows/build.mjs
```

The installer is `desktop/windows/out/Cincinnemi-Setup-<version>.exe`, with a `.sha256` file
beside it. The version comes from `package.json`. Node.js and FFmpeg are downloaded, and
checked against the checksums their projects publish.

On another system, `--stage-only` gathers the files into `desktop/windows/stage` without
compiling or making the installer, which is enough to check the layout:

```bash
node desktop/windows/build.mjs --stage-only
```

`.github/workflows/windows.yml` does all of this on a Windows machine whenever a version tag
such as `v0.6.0` is pushed, and attaches the installer to the release.

## Where things are on the computer

| What | Where |
| --- | --- |
| The program | `%LOCALAPPDATA%\Programs\Cincinnemi` |
| Library data: accounts, watch history, pictures, settings | `%LOCALAPPDATA%\Cincinnemi\data` |
| Server log | `%LOCALAPPDATA%\Cincinnemi\logs\server.log` |
| The port in use | `%LOCALAPPDATA%\Cincinnemi\port.txt` |

The server starts on port 8484, or the next free one up to 8499, and remembers it.

## Things to know

- The installer is not signed, so Windows SmartScreen warns the first time. A code-signing
  certificate removes that. Open source projects can often get one for free from SignPath.
- A conversion cannot be paused by signal on Windows, so one that gets far ahead of the
  viewer keeps going. The video behind the viewer is still deleted.
- Graphics cards are tried in the order NVIDIA, Intel, AMD, with the processor as the fallback.
- The tray menu's "Check for updates" opens the releases page in the browser. Nothing in the
  program contacts the internet by itself.
