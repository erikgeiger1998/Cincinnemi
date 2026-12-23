<p align="center"><img src="docs/brand/logo.svg" alt="Cincinnemi logo" width="168" /></p>

<h1 align="center">Cincinnemi</h1>

A self-hosted media server for your own movies and TV shows. It runs on your hardware,
reads your video folders and gives everyone in your home a modern streaming interface in
the browser, and in apps for phones, tablets and televisions.

<p align="center">
  <a href="https://apps.apple.com/ro/app/cincinnemi/id6841903320"><img src="https://img.shields.io/badge/App_Store-iPhone_%26_iPad-0A84FF?style=for-the-badge&logo=apple&logoColor=white" alt="Download Cincinnemi on the App Store"></a>
  <a href="#help-test-the-android-app"><img src="https://img.shields.io/badge/Google_Play-testers_wanted-FFB43A?style=for-the-badge&logo=googleplay&logoColor=black" alt="Google Play: testers wanted"></a>
  <a href="https://github.com/erikgeiger1998/Cincinnemi/releases/latest"><img src="https://img.shields.io/badge/Windows-installer-0078D4?style=for-the-badge" alt="Windows installer"></a>
  <a href="#download"><img src="https://img.shields.io/badge/APK_%26_IPK-direct_download-3DDC84?style=for-the-badge&logo=android&logoColor=black" alt="Direct downloads"></a>
</p>

Current version: 0.6.0. The project is young, so please report problems you find.

<p align="center">
  <img src="website/public/assets/img/shots/d-home.jpg" alt="The Cincinnemi home page in a browser, with a featured film and rows of films" width="880" />
</p>

<p align="center">
  <img src="website/public/assets/img/shots/tv-home.jpg" alt="The television layout, with a side menu" width="430" />
  <img src="website/public/assets/img/shots/d-player.jpg" alt="The player with subtitles and a preview picture above the timeline" width="430" />
</p>

<p align="center">
  <img src="website/public/assets/img/shots/f-home.jpg" alt="The phone app home screen" width="170" />
  <img src="website/public/assets/img/shots/f-rows.jpg" alt="Rows of films in the phone app" width="170" />
  <img src="website/public/assets/img/shots/f-title.jpg" alt="A title page in the phone app" width="170" />
  <img src="website/public/assets/img/shots/f-profile.jpg" alt="The profile page of the phone app" width="170" />
</p>

<p align="center"><sub>The web interface, a television and the phone app. The films and shows are fictional demonstration titles.</sub></p>

## Contents

- [Download](#download)
- [Features](#features)
- [Requirements](#requirements)
- [Installation](#installation)
- [First steps](#first-steps)
- [Apps](#apps)
- [Organising your files](#organising-your-files)
- [Using Cincinnemi](#using-cincinnemi)
- [Configuration](#configuration)
- [Updating and backups](#updating-and-backups)
- [Troubleshooting](#troubleshooting)
- [Security](#security)
- [Limitations](#limitations)
- [Development](#development)

## Download

| Where you watch | Get it | Film requests (Radarr) |
| --- | --- | --- |
| iPhone and iPad | [App Store](https://apps.apple.com/ro/app/cincinnemi/id6841903320) | No |
| Android phones, tablets, Google TV | [Google Play](https://play.google.com/store/apps/details?id=com.ggproduction.cincinnemi), in testing: [volunteers needed](#help-test-the-android-app) | No |
| Android phones, tablets, Google TV, without a store | [cincinnemi-0.6.0.apk](https://github.com/erikgeiger1998/Cincinnemi/raw/downloads/cincinnemi-0.6.0.apk) | No |
| The same, with film requests | [cincinnemi-radarr-0.6.0.apk](https://github.com/erikgeiger1998/Cincinnemi/raw/downloads/cincinnemi-radarr-0.6.0.apk) | Yes |
| LG television | [org.cincinnemi.tv_0.6.0_all.ipk](https://github.com/erikgeiger1998/Cincinnemi/raw/downloads/org.cincinnemi.tv_0.6.0_all.ipk) | No |
| LG television, with film requests | [org.cincinnemi.tv.radarr_0.6.0_all.ipk](https://github.com/erikgeiger1998/Cincinnemi/raw/downloads/org.cincinnemi.tv.radarr_0.6.0_all.ipk) | Yes |
| Windows server | [Installer from the latest release](https://github.com/erikgeiger1998/Cincinnemi/releases/latest) | Included |
| Linux or Docker server | [Installation](#installation) | Included |
| Any browser | Open your server's address | Included |

The apps are clients: you need a Cincinnemi server first, and no films come with them.
The Radarr builds install beside the others, under their own name or ID. They come from the
[`radarr-personal`](https://github.com/erikgeiger1998/Cincinnemi/tree/radarr-personal) branch. An APK from here is signed with a
different key than the Google Play copy, so remove one before installing the other. LG
packages need the TV's Developer Mode, see [LG television](#lg-television).

### Help test the Android app

The Google Play version is in **testing**, and I need volunteers before it can be released
to everyone. You need an Android phone, tablet or Google TV and a Google account.

1. Send me the email address of your Google account through the
   [private report form](https://github.com/erikgeiger1998/Cincinnemi/security/advisories/new) (title it "Android tester").
   Please do **not** post your address in a public issue.
2. Wait until I have added you to the testers.
3. [Join the test](https://play.google.com/apps/testing/com.ggproduction.cincinnemi), then install from [Google Play](https://play.google.com/store/apps/details?id=com.ggproduction.cincinnemi). The store link works
   only for people who have been added.
4. Stay in the test for at least 14 days, and tell me what breaks in an
   [issue](https://github.com/erikgeiger1998/Cincinnemi/issues/new).

Your address is used only to give you access to the test, and is removed if you ask.

### How it fits together

```mermaid
flowchart LR
  files[(Your video folders)] --> server[Cincinnemi server]
  tmdb[TMDB: artwork and details] -.-> server
  subs[OpenSubtitles] -.-> server
  server --> web[Browsers]
  server --> mobile[iPhone, iPad, Android, Google TV]
  server --> lg[LG television]
  server <-.optional.-> radarr[Your Radarr]
```

## Features

**Browsing**
- Official wide artwork and title logos on the home page and title pages
- Moving previews behind the home page banner and title pages, with sound on request
- The selected poster grows and starts playing, with a mouse, a remote or a long press
- **Surprise me** picks something to watch, and recent additions are marked **New**
- Film collections in one folder, watched in release order like a series
- On televisions, a side menu that opens when the remote reaches it
- Trailers, when TMDB lists one
- Featured titles, continue watching, new additions, popular titles and highly rated ones
- A row for every category in your library, on the home page and the movie and show pages
- My list, ratings, "Because you watched" suggestions and similar titles
- Search by title, original title, category, actor or director, with or without accents

**Requesting films** (optional, with your own Radarr)
- Search finds films outside your library, and a Discover page filters them by genre, year and language
- A film you do not have yet has its own page, with **Download** where **Play** would be and the progress in its place
- A Requests page follows each download; finished films join the library by themselves

**Administration**
- Free and used space on the disks that hold your libraries
- Delete films from the disk, one or many at once, after seeing exactly which files go
- See who is watching what right now, and what people watched, searched for and requested

**Watching**
- Plays files directly when the browser can, and converts only what is needed
- Resumes where each person stopped, on any device
- Next episode autoplay, and skip buttons for intros and credits marked in chapters
- Audio track and subtitle choice, playback speed, picture in picture
- One title in several languages, from one file or several, switched with the audio button
- Subtitle delay in half-second steps, for files that are slightly out of sync
- Video quality choice (1080p, 720p, 480p) for slower connections, remembered on each device
- Small pictures of the film as you move along the timeline, made in the background the first time a film is played
- Hold the left or right arrow to wind through a film
- Several people can watch at the same time, including the same title
- Converts video on Intel or AMD graphics cards, with the processor as a fallback
- Downloads for offline watching: the original file or a smaller MP4 for phones

**People**
- Profiles with their own picture, history, list and playback choices
- A "Who's watching?" screen for shared devices
- Interface in English, Hungarian and Romanian, with official titles and descriptions in
  each profile's language

**Apps**
- iPhone, iPad, Android phones and tablets, Google TV and LG webOS televisions
- Connects to a server on your home network or at your own `https://` address

**Library**
- Reads movie and TV folders, `.nfo` files and local artwork
- Fetches covers, descriptions, cast and episode details from TMDB
- Asks for an IMDb ID when a title cannot be found, and lets you correct wrong matches
- Downloads missing subtitles from OpenSubtitles with each person's own account
- In the player, **Subtitles → More…** lists languages; choosing one finds the best matching subtitles for that film, downloads them and starts them
- Folders, people and server settings are managed in the app

The running server uses no third-party packages.

## Requirements

- A Linux server, virtual machine or container (the install script targets **Debian 13**), a
  computer or NAS that runs **Docker**, or a Windows 10 or 11 computer with the installer.
- 2 processor cores and 2 GB of memory for direct playback. Converting video needs much
  more processor power; 4 cores or more are recommended.
- A few gigabytes of free disk space per simultaneous converted stream, and room for
  prepared downloads.
- Optional: an Intel or AMD graphics card for faster conversion.
- A modern browser: Chrome, Edge, Firefox or Safari.

The script installs FFmpeg and Node.js 24 for you.

## Installation

### On a Debian 13 server

Run as `root`:

```bash
apt-get update && apt-get install -y git
```

```bash
git clone https://github.com/erikgeiger1998/cincinnemi.git /root/cincinnemi
```

```bash
bash /root/cincinnemi/deploy/install.sh
```

Set your video folders:

```bash
nano /etc/cincinnemi.env
```

```bash
systemctl restart cincinnemi
```

Read the setup code:

```bash
journalctl -u cincinnemi | grep 'setup code' | tail -n 1
```

### With Docker

The image holds Node.js, FFmpeg and Cincinnemi, for Intel and ARM processors. Copy
[`compose.yaml`](compose.yaml) to the computer, change `/path/to/your/media` to the folder
with your movies and shows, and start it:

```bash
docker compose up -d
```

Read the one-time setup code from the log:

```bash
docker compose logs cincinnemi | grep "setup code"
```

Open `http://<computer>:8484`, enter the code and create the administrator account, then add
folders from `/media` under **Settings → Libraries**.

Accounts, watch history and pictures are in the `cincinnemi-data` volume. Your media is
mounted read-only; remove `:ro` only if you want to delete films from the app. If a bind-mounted media folder is not readable by the container's user,
run it as the owner of your files with `user: "<uid>:<gid>"` in the compose file. To use an
Intel or AMD graphics card, uncomment the `devices` and `group_add` lines, with the number
that `getent group render` gives on the host.

To update:

```bash
docker compose pull && docker compose up -d
```

To build the image yourself instead of downloading it, replace the `image:` line with
`build: .` and run `docker compose up -d --build`.

### On Windows

The easiest way on a Windows 10 or 11 computer. Download `Cincinnemi-Setup-<version>.exe`
from the [latest release](https://github.com/erikgeiger1998/Cincinnemi/releases/latest) and
run it. It installs for your own Windows account, needs no administrator rights, and brings
everything it needs, including Node.js and FFmpeg.

1. Windows may say that it protected your PC, because the installer is not signed yet. Choose
   **More info**, then **Run anyway**.
2. When the installer finishes, Cincinnemi starts and opens a page in your browser. Create the
   administrator account there; no setup code is asked for on the computer itself.
3. Under **Settings → Libraries**, add your movie and show folders. The drives of the
   computer are listed, such as `D:\`.
4. Windows asks whether Cincinnemi may use the network. Allow it on private networks, so that
   phones and televisions at home can connect.
5. In the apps, type the address that the tray menu shows, such as `192.168.1.20:8484`.

Cincinnemi runs from the notification area, next to the clock. Its menu opens the web page,
shows and copies the address for the apps, starts Cincinnemi with Windows, keeps the
computer awake, opens the log folder, checks for updates, restarts the server and quits it.
It restarts the server by itself if it ever stops.

The program is in `%LOCALAPPDATA%\Programs\Cincinnemi`, and your library data (accounts,
watch history, pictures) is apart from it in `%LOCALAPPDATA%\Cincinnemi`. To update, run the
newer installer; your data stays. To remove it, use **Apps** in Windows settings, which asks
whether to delete the data too. Settings from the table below can be set as Windows
environment variables, and the app's own settings work as everywhere else.

On Windows the server tries graphics cards in turn, NVIDIA, Intel and then AMD, to convert
video; **Settings → Server** shows which one is in use. To build the installer yourself, see
[desktop/windows](desktop/windows/README.md).

### On Proxmox VE

Follow the [Proxmox guide](docs/proxmox.md). It covers creating the container, sharing
your media read-only, installing, and publishing the server on your own domain.

### On your computer, to try it out

You need Node.js 24 or newer and FFmpeg.

```bash
git clone https://github.com/erikgeiger1998/cincinnemi.git
```

```bash
cd cincinnemi
```

```bash
npm ci && npm run build
```

```bash
deploy/demo-media.sh
```

```bash
CINCINNEMI_HOST=127.0.0.1 CINCINNEMI_MOVIES=demo-media/movies CINCINNEMI_SHOWS=demo-media/tv npm start
```

Open <http://127.0.0.1:8484> and enter the setup code printed in the terminal.

## First steps

1. Open `http://<server-address>:8484` from your home network.
2. Enter the setup code and create the administrator account. Do this before the server
   is reachable from the internet.
3. Under **Settings → Libraries**, check your folders or add them with **Add library**.
4. Under **Settings → Server**, add a [TMDB API key](https://www.themoviedb.org/settings/api)
   for covers and descriptions. It is free for non-commercial use.
5. Under **Settings → People**, create a profile for everyone who will watch.

## Apps

Every app first asks for the address of your server. At home that can be a local address
such as `192.168.1.50`; from elsewhere, use your `https://` address. Plain `http` is
accepted only for addresses inside a home network.

Update the server before installing the apps: they need version 0.4.0 or newer.

The iPhone and iPad app is on the [App Store](https://apps.apple.com/ro/app/cincinnemi/id6841903320); the Android app is [in testing on Google Play](#help-test-the-android-app). Ready-made files are under [Download](#download), or build the apps yourself as below.

### iPhone, iPad, Android and Google TV

You need [Flutter](https://docs.flutter.dev/get-started/install), then:

```bash
cd apps/mobile
```

```bash
flutter pub get
```

**Android phones, tablets and Google TV** need Android Studio or the Android SDK:

```bash
flutter build apk --release
```

The file is `build/app/outputs/flutter-apk/app-release.apk`. Copy it to a phone and open
it, allowing installation from that source. For a television, turn on developer options
and network debugging on the TV, then:

```bash
adb connect <tv-address>
```

```bash
adb install build/app/outputs/flutter-apk/app-release.apk
```

The release build is signed with the debug key of the computer that built it. An update
built on another computer needs the old app removed first. To publish in a store, set up
[your own signing key](https://docs.flutter.dev/deployment/android).

**iPhone and iPad** need a Mac with Xcode. Open `ios/Runner.xcworkspace`, choose your
team under **Signing & Capabilities**, change the bundle identifier if Xcode asks for a
unique one, then connect the device and run:

```bash
flutter run --release
```

With a free Apple account the app stops opening after seven days and has to be installed
again. A paid developer account removes that limit and allows TestFlight.

### LG television

webOS 23 (2023 models) or newer is recommended.

1. On the TV, install **Developer Mode** from the LG Content Store, sign in with a free
   [LG developer account](https://webostv.developer.lge.com), and turn on
   **Dev Mode Status** and **Key Server**.
2. On your computer, install LG's tools and add the TV, using the address and passphrase
   shown on its screen:

```bash
npm install -g @webos-tools/cli
```

```bash
ares-setup-device
```

```bash
ares-novacom --device <tv-name> --getkey
```

3. Build and install the app:

```bash
ares-package apps/webos -o apps/dist
```

```bash
ares-install --device <tv-name> apps/dist/org.cincinnemi.tv_0.6.0_all.ipk
```

LG ends developer sessions after a while and then removes such apps. Extend the session
in the Developer Mode app before it runs out. The TV's web browser also works: open your
server's address with `?tv=1` at the end for remote control navigation.

## Organising your files

```
movies/
  Film Name (2019)/
    Film Name (2019).mkv
    Film Name (2019).en.srt
    poster.jpg
tv/
  Show Name/
    Season 1/
      Show Name S01E01 Episode Title.mkv
```

- Release-style names such as `Film.Name.2019.1080p.mkv` are understood too.
- Each season may have its own folder, such as `Show.Name.S01.1080p` or `Show Name 2. évad`.
  Folders with the same show name appear as one show.
- Including the year gives much better matches.
- Artwork may be named `poster`, `folder`, `cover`, `fanart` or `backdrop`, as JPG, PNG
  or WebP.
- An IMDb ID in a name, such as `Film Name (2019) {imdb-tt0000000}`, is used directly.
- Samples, trailers and extras are skipped: files such as `sample-film`, `film.sample` or
  `film-trailer`, folders such as `Sample` or `Extras`, and a much smaller second video
  beside a film (under 5% of its size and 250 MB).
- Symbolic links are ignored.

## Using Cincinnemi

### Artwork and trailers

With a TMDB key, each title gets the wide picture and title logo published for it, in the
profile's language where one exists. Until then, a frame from the video is shown.

The **Trailer** button appears when TMDB lists a YouTube trailer. Nothing is loaded from
YouTube until someone presses it; pressing it connects that browser to YouTube, which
learns the address of your server's site.

### Collections

With a TMDB key, films that TMDB groups together, such as a trilogy, are gathered into a
collection as soon as two of them are in your library. Collections have their own row on
the home page and stand in place of their films on the **Movies** page. They list the
films in release order, and the next one follows when a film ends.

### Previews

The banner on the home page and the picture on a title page start moving after a moment,
and so does a poster selected with a remote, the mouse or a long press. Previews start
silent; the speaker button turns the sound on.

The server makes them from your own files:

- A trailer kept with a film is used when there is one: `Film Name (2019)-trailer.mp4`
  beside it, or `trailer.mp4` or a `Trailers` folder in the film's own folder.
- Otherwise short moments from the first two thirds of the film are joined together.
- A show is previewed with its first episode.

Previews for what is on the home page are prepared ahead, one at a time at low priority,
and others when someone first looks at them, which can take a minute. They are kept in
the data folder, up to 5 GB by default; the least used ones are removed first. Check that
the disk has room, or change `CINCINNEMI_PREVIEW_CACHE_GB`.

Each person can stop previews from playing under **Settings → My profile**, and an
administrator can turn them off under **Settings → Server**.

While someone is watching, previews and timeline pictures wait, and a library scan reads
one new file at a time with short rests, so that playback comes first. New films can
therefore take a little longer to show up.

### Downloads

**Download** on a movie or episode offers two choices:

- **Smaller copy:** the server prepares an MP4 of up to 720p, one at a time, and keeps it
  for two days. It plays on phones and tablets.
- **Original file:** exactly as stored. Some devices need a player such as VLC.

Subtitles can be saved separately. Saved files play in the device's own player, and watch
progress is not updated. An administrator can turn downloads off under
**Settings → Server**.

### Graphics card acceleration

At startup the server tries a short test conversion on `/dev/dri/renderD128`. If it
works, video is converted on the card; if a particular film fails there, the processor
takes over. The status is shown under **Settings → Server**. HDR tone mapping works on
cards that support it, mainly Intel. Proxmox users: see the
[graphics section of the guide](docs/proxmox.md#graphics-card-acceleration-optional).

NVIDIA cards are not supported yet.

### Libraries and details

Scans run at startup, at a set interval and when you press **Scan**. With a TMDB key,
new titles receive their covers and descriptions during the scan. The best match for the
name and year provides the title, poster, wide picture and logo, as well as season
posters and episode titles. Titles and IDs come from TMDB, which also records each
title's IMDb ID; IMDb itself is not queried. Titles that are not
found appear under **Settings → Libraries**, where you paste their IMDb ID. The same box
on a title's page fixes a wrong match. Text from `.nfo` files takes priority.

**Refresh info** looks everything up again and keeps the matches you chose yourself.
Removing a library deletes its watch history; your files are never changed.

Categories come from TMDB or `.nfo` files.

### Profiles

Each profile signs in with a username and password once on a device. Afterwards it can be
chosen with one click on the "Who's watching?" screen. Administrator profiles always ask
for the password. **Manage this device** removes remembered profiles.

Under **Settings → My profile**, each person picks a picture, app language, preferred
audio and subtitle languages, and autoplay.

### Requesting films with Radarr

If you run [Radarr](https://radarr.video), Cincinnemi can ask it for films. An administrator
enters its address and API key under **Settings → Server**, then chooses the quality and
language profiles, the folder and the largest file size. Use a folder that is also one of
your libraries.

People then search or open **Discover**, where each film shows its genres. Choosing a poster or
title opens the film's page: **Download** (with a language) asks Radarr for it, the button
gives way to the progress, and **Play** appears as soon as the file is in the library.
Everything asked for is also under **Requests**, where a request can be cancelled or repeated. It can
be cancelled in Discover too, on the film's page or under its poster. Cancelling also removes the
unfinished download from your download program. Administrators can cancel films that were added in
Radarr itself.

**When there is no exact match.** If Radarr or Sonarr has not started a download after a minute, the
server looks at what your indexers do have. Requests and Discover then say how many other versions
there are, or **0 matches**. **Show available versions** lists each one with its language, quality,
size and what is different from the request, and **Download** fetches it. Files over the size limit
can only be chosen by an administrator. For a series this goes season by season. The server looks
again once a day for films and every three days for series. Each look is one more search at your
indexers, which matters if they limit how many you may do.

The App Store, Google Play and
standard APK and LG builds leave this out; use a browser or a Radarr build. Request only
films you have the right to obtain.

**Series, with Sonarr.** If you also run [Sonarr](https://sonarr.tv) (version 4), searching lists
series too. Add its address and API key under **Settings → Server** (or set
`CINCINNEMI_SONARR_URL` and `CINCINNEMI_SONARR_KEY`), and make it save into one of your TV show
libraries. **Fetch this series** adds every season; the **Requests** page counts the episodes as
they arrive. Discover stays about films, and deleting from Storage covers films only.

### Other languages for a title you have

The page of a movie, and each season of a show, lists the languages you can hear it in. With
Radarr (movies) or Sonarr (series) set up, **Check other languages** asks your indexers what else
there is. **Download** fetches the chosen language as a second file and keeps the one you have. When
it has arrived, the audio button in the player lists both, and a profile's preferred audio language
picks the right file by itself. The two files are separate, so each uses its own disk space, and
different cuts of a film may be a few seconds apart when you switch.

- Radarr and Sonarr keep one file per title and delete the old one. So the server first moves
  your file to a hidden folder beside it, such as `Film (2020)/.languages/hu/`, which both programs
  leave alone. Cancelling the download, or a download that cannot start, moves it back.
- Radarr stops monitoring the movie, and Sonarr those episodes, so neither replaces the new file.
- The server needs to be allowed to write to the media folder, as for deleting (see below).
- Languages come from the names of the releases, which are sometimes wrong. The page says so when
  the file that arrived does not have the language.
- You can also add a file yourself: put `Film.2020.1080p.ENG.mkv` next to `Film.2020.1080p.HUN.mkv`.
  They become one film when their audio tracks name different languages.

### Disk space, deleting films and activity

These are for administrators, under **Settings**.

**Storage** shows the free and used space of each disk with a library on it, and lists every
film in your libraries with its size and place on the disk. Delete films one at a time, or
tick several (or **Select all**) and **Delete selected**. Either way you first see what will go: the whole folder when it holds only
that film, otherwise the film and the files named after it. A film in several languages lists each
file, with the hidden folder it may be in, and you can untick the ones to keep. Deleting cannot be undone. A
film requested through Radarr is also taken out of Radarr, so it is not downloaded again.
A torrent client that keeps its own hard-linked copy still holds the space. TV shows cannot
be deleted here.

The server can only delete where it is allowed to write, and the standard installations
let it only read your media:

- **Debian or Proxmox:** make the media writable for the `cincinnemi` user, then run
  `systemctl edit cincinnemi`, add the lines `[Service]` and `ReadWritePaths=/media` (your
  media folder), and restart the service. On Proxmox, also share the folder without `ro=1`
- **Docker:** remove `:ro` from the media volume, and make sure the container's user may write there
- **Windows:** nothing to change if your Windows account may delete the files

**Activity** shows who is playing what (with the position, device and whether it is being
converted), who is online, and the last 30 days of sign-ins, searches, films watched,
downloads, ratings and requests. Everyone is told about this in their profile settings.

### Subtitles

Subtitles beside a video and text subtitles inside it are listed in the player.

To download missing ones, each person connects an OpenSubtitles account under
**Settings → My profile** and picks languages. They are fetched when playback starts,
count against that account's daily limit and are shown only to that person. Passwords are
stored encrypted, with the key kept in the data folder.

The server needs one OpenSubtitles API key.
[OpenSubtitles issues one per application](https://opensubtitles.stoplight.io/docs/opensubtitles-api/f43c0749230b3-terms-of-use-for-integrators),
from the API consumers page of an OpenSubtitles account. An administrator enters it under
**Settings → Server → OpenSubtitles API key**, or sets `CINCINNEMI_OPENSUBTITLES_KEY`; a
key saved in Settings wins. The maintainer's own build may carry a key in
`APPLICATION_KEY` in `server/opensubtitles.ts`. Without a key, the download features stay off.

### Skip intro and credits

The buttons appear when a video has chapters named like "Intro", "Opening" or "End
Credits". Files without such chapters play as usual.

### How playback works

| Your file | What the server does | Processor load |
| --- | --- | --- |
| MP4 with H.264 and AAC | Sends it as it is | Minimal |
| H.264 in MKV, or with AC3, EAC3 or DTS sound | Repackages video, converts audio | Low |
| Other video formats | Converts video to H.264, up to 1080p | High |

HEVC and AV1 are sent without video conversion when the browser supports them. Choosing a
different audio track also uses the server. Converted video is kept only for a few
minutes around each viewer.

## Configuration

Settings live in `/etc/cincinnemi.env`. Restart the service after editing. Values saved
in the app under **Settings** take priority over this file.

| Variable | Default | Meaning |
| --- | --- | --- |
| `CINCINNEMI_MOVIES` | none | Movie folders added on first start, separated by `:` |
| `CINCINNEMI_SHOWS` | none | TV show folders added on first start |
| `CINCINNEMI_MEDIA_ROOTS` | `/mnt:/media:/srv` | Folders libraries may be chosen from |
| `CINCINNEMI_DATA_DIR` | `data` | Database, artwork and temporary files |
| `CINCINNEMI_HOST` | `0.0.0.0` | Address to listen on |
| `CINCINNEMI_PORT` | `8484` | Port to listen on |
| `CINCINNEMI_TRUST_PROXY` | `0` | Set to `1` behind your own reverse proxy |
| `CINCINNEMI_SECURE_COOKIES` | `auto` | `auto`, `always` or `never` |
| `CINCINNEMI_TMDB_KEY` | none | TMDB API key or read token |
| `CINCINNEMI_TMDB_LANGUAGE` | `en-US` | Default language of descriptions |
| `CINCINNEMI_SUBTITLE_ENCODING` | `windows-1252` | For subtitle files that are not UTF-8; use `windows-1250` for Central European languages |
| `CINCINNEMI_MAX_TRANSCODES` | `2` | Videos converted at once |
| `CINCINNEMI_MAX_STREAMS` | `10` | All converted streams at once |
| `CINCINNEMI_SCAN_INTERVAL_MINUTES` | `60` | `0` turns automatic scans off |
| `CINCINNEMI_OPENSUBTITLES_KEY` | none | OpenSubtitles API key, if not saved in Settings |
| `CINCINNEMI_HWACCEL` | `auto` | `off` converts on the processor only |
| `CINCINNEMI_VAAPI_DEVICE` | `/dev/dri/renderD128` | Graphics device |
| `CINCINNEMI_ALLOW_DOWNLOADS` | `1` | `0` turns downloads off |
| `CINCINNEMI_PREVIEWS` | `1` | `0` turns previews off |
| `CINCINNEMI_PREVIEW_CACHE_GB` | `5` | Disk space previews may use |
| `CINCINNEMI_LOCAL_SETUP` | `0` | `1` lets the first account be made from the computer itself without the setup code. The Windows installer sets it |
| `CINCINNEMI_FFMPEG`, `CINCINNEMI_FFPROBE` | `ffmpeg`, `ffprobe` | Where FFmpeg and FFprobe are, when not on the path |

## Updating and backups

```bash
git -C /root/cincinnemi pull
```

```bash
bash /root/cincinnemi/deploy/install.sh
```

Settings, accounts and watch history are kept. Before updating, the script copies the
database to `/var/lib/cincinnemi/backups` and keeps the last five copies.

For your own backups, stop the service and copy `/var/lib/cincinnemi/cincinnemi.db*`,
`/var/lib/cincinnemi/secret.key` and `/etc/cincinnemi.env`.

## Troubleshooting

Follow the server log:

```bash
journalctl -u cincinnemi -f
```

| Problem | What to check |
| --- | --- |
| No videos appear | The service user must be able to read them: `runuser -u cincinnemi -- ls /your/folder`. Look at the scan problems under **Settings → Libraries**. |
| No covers or categories | Add a TMDB key under **Settings → Server**, then scan. |
| A film is matched wrongly | Open its page and paste the correct IMDb ID. |
| Playback stutters | "Converting video" in the player means the processor is doing the heavy work. Set up graphics card acceleration, or try a browser that supports HEVC. |
| Players freeze and the server cannot be reached for a few seconds when several people watch | The log then says "The server could not answer". Converting video on the processor is too much for the container: give it more cores, turn on graphics card acceleration under **Settings → Server**, and keep **Videos converted at once** to what the processor can do. Conversions run behind the server, so ten people playing files directly or with only a change of container need little. |
| No wide artwork or trailer | Add a TMDB key and press **Refresh info** under **Settings → Libraries**. |
| Subtitle letters look wrong | Change the encoding under **Settings → Server**. |
| The server does not start | Read the log. A common cause is that the port is already in use. |

Forgotten password:

```bash
cd /opt/cincinnemi && runuser -u cincinnemi -- env CINCINNEMI_DATA_DIR=/var/lib/cincinnemi /opt/cincinnemi-node/bin/node server/main.ts reset-password <username>
```

## Security

- The first account requires a one-time code from the server log
- Passwords are hashed with scrypt, and sign-in attempts are rate limited
- Every title, image, subtitle and stream requires a signed-in session
- Administrator profiles always require a password
- Libraries can only be chosen inside the configured media folders
- Media files are only read, unless an administrator deletes a film; that needs write access
  you have to give the server yourself
- Administrators can see what each person watches, searches for and requests (kept 30 days)

When the server is reachable from the internet, always use HTTPS through a reverse proxy
and do not forward port 8484 directly. The project has not had an independent security
audit.

## Limitations

- No NVIDIA acceleration on Linux yet (the Windows installer can use NVIDIA cards)
- On Windows, a conversion that gets far ahead of the viewer is not paused, so it uses more
  temporary disk space than on Linux
- The Windows installer is not signed yet, so Windows shows a warning the first time
- Without a card that supports tone mapping, converted HDR video looks washed out
- Offline watching saves files to the device; there is no offline mode inside the app
- Picture-based subtitles (PGS, VobSub) are not shown
- The Google Play app is still in testing and the LG app is installed by hand; there is no Apple TV or Samsung app
- No music, live TV or parental controls
- The Docker image has no NVIDIA support yet

## Development

Run the server and the interface in two terminals:

```bash
npm run dev
```

```bash
npm run dev:web
```

Before sending a change, run the type check, tests and build:

```bash
npm run check
```

| Folder | Contents |
| --- | --- |
| `server/` | TypeScript that Node.js runs directly: scanning, accounts, playback, metadata |
| `web/` | The React interface. Translations are in `web/src/translations.ts` |
| `apps/mobile/` | The Flutter app for iOS, iPadOS, Android and Google TV |
| `apps/webos/` | The LG television app, which opens the web interface |
| `test/` | Tests that generate their own video files |
| `deploy/` | Install script, service definition and example settings |
| `Dockerfile`, `compose.yaml` | The container image and an example Docker Compose file |
| `desktop/windows/` | The Windows installer: tray program, installer script and build script |
| `website/` | The project website, published with GitHub Pages. Its guide pages are made from this README and `docs/`, so editing them here updates the site |

The app has its own checks, run inside `apps/mobile`:

```bash
flutter analyze
```

```bash
flutter test
```

To add a language, add its column in `web/src/translations.ts`, list it in
`web/src/i18n.ts` and in `APP_LANGUAGES` in `server/languages.ts`.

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

Subtitles provided by [OpenSubtitles.com](https://opensubtitles.com).

## License

Licensed under the [GNU General Public License v3.0 or later](LICENSE).
