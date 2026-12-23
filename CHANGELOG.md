# Changelog

## Unreleased

Added
- A request can be cancelled in Discover, on the movie's page or under its poster. Cancelling also
  removes the unfinished download from the download program, and administrators can cancel movies
  that were added in Radarr itself
- When Radarr or Sonarr finds no exact match, Requests and Discover say how many other versions there
  are, or 0 matches. **Show available versions** lists them with language, quality, size and what is
  different, to choose one from
- Other languages for a title you have: **Check other languages** on the page of a movie or a season
  asks Radarr or Sonarr what there is, and downloads the one you choose next to the file you have.
  The player's audio button lists the languages of both files, in every app, and switching keeps
  your place. The first file waits in a hidden `.languages` folder, where Radarr and Sonarr do not
  replace it. The server needs write access to the media for this
- Two files of one title in different languages are shown as one title. Two files in the same
  language, such as a film in two parts, stay separate
- Settings → Storage shows every language of a movie with its file, the hidden folder included, and
  can delete one language or all of them. Episodes are deleted in every language
- The audio menu names languages in full, in the language of the profile
- Discover can show only titles released for the market of a language, such as Hungary: films by
  their release there, TV shows by where they can be watched. It is a good sign of a dub or subtitles,
  not a promise of one
- Settings → Storage lists TV shows too: delete a whole show, a season or single episodes, from the
  disk, after showing what goes. Folders left empty go with them, and Sonarr is told, so it does not
  download them again
- Settings → Storage: finds episodes that were saved in a movie folder (and so show up as movies),
  and moves them to a TV show folder, such as Sorozatok, after showing what goes. Sonarr is told
  about the new place. The server needs write access to the media for this
- Discover also browses TV shows, for Sonarr, with the same filters as movies (genre, year,
  original language). A selector chooses movies, TV shows or both mixed together
- Sonarr: searching also lists series from Sonarr. Choosing one adds it with every season, the
  Requests page shows how many episodes have arrived, and they join the library as they download.
  Administrators set the address, key, language profiles and folder under Settings, Server
- Settings → Storage: free and used space on the library disks, a list of every film, and
  deleting one or many from the disk after showing what goes. The server needs write access to the media for this
- Settings → Activity: who is watching what right now, who is online, and 30 days of what
  people watched, searched for and requested. Profile settings say that this can be seen
- Discover and search results show each film's genres. Opening a film that is not in the
  library shows its page, with Download, then the progress, then Play

Fixed
- Making preview pictures of a 4K film no longer takes every processor core of a small server
- On graphics cards that cannot scale 10-bit video (most 4K films), conversion no longer drops
  straight to the processor: it tries the card for decoding and encoding with the processor only
  scaling, then the card for encoding only, and remembers what worked for each film
- A requested series is saved in a TV show folder of Sonarr, not one inside the movie libraries,
  where its episodes would be read as movies (folders are matched by name too, such as Sorozatok and Filmek); the Requests page warns when that has happened
- A series' year is no longer written twice in its name
- Going back returns to where you were on the page, instead of jumping to the bottom

## 0.6.0 - 2026-12-02

Added
- The iPhone and iPad app is on the App Store; the Android app is in testing on Google Play
- On LG televisions, Back on the home page leaves the app
- Radarr: searching also lists movies from Radarr. Choosing one (and a language) adds it to
  Radarr, a Requests page follows its progress, and it joins the library when downloaded.
  Administrators set the address, key, language profiles, folder and largest file size
  under Settings, Server
- A Discover page: recommended, trending, new, popular and top-rated movies from TMDB, filtered
  by genre, year and original language, each with a button to request it from Radarr
- The store apps (phone, Android TV and LG) leave out requesting films; use a web browser
- A language filter on the Movies page, from the audio in each file
- A Docker image for Intel and ARM, with a compose file, published to GitHub's registry
  with each release
- Screenshots at the top of the README
- A Windows installer: Cincinnemi runs from the notification area, with FFmpeg and Node.js
  included, no administrator rights needed, and graphics card conversion for NVIDIA, Intel
  and AMD. The first account is made from the same computer without a setup code
- The player can show subtitles earlier or later, in half-second steps
- The player has a Quality menu (1080p, 720p, 480p) for slower connections, remembered on
  each device. Lower qualities are converted, so they count toward the converted-videos limit
- Moving along the timeline shows a small picture of the film at that place, with the mouse, a
  finger or a held arrow on a remote. They are made behind the scenes the first time a film is
  played, and kept up to 1 GB
- Subtitle size, height and color can be chosen under Settings, in your profile, with a
  preview, and apply on every device
- The OpenSubtitles API key is entered in Settings, under Server, beside the TMDB key
- In the player, Subtitles has a More… button. Choosing a language finds the best subtitles
  for that film, downloads them and switches to them, on the web, on televisions and in the apps
- Search also finds films and shows by their original title
- Search ignores accents, so "miutan" finds "Miután"

Fixed
- The server no longer freezes for a few seconds when several people watch at once:
  conversions and file checks now run behind the server, files are read from a network share
  at half the speed they were, the server has more helpers for reading files, and a long stall
  is written to the log
- Subtitles are much larger and sit a little higher, and move up out of the way of the player
  controls, on the web, on televisions and in the apps
- In the phone, tablet and Google TV apps, the name and profile picture stay at the top
  of the home screen while it scrolls

Changed
- A new logo, two cinema tickets, on every app icon and start screen and beside the name
- The Android and iOS apps are now identified as `com.ggproduction.cincinnemi`. They
  install as a new app, so remove the old one and enter the server address again

## 0.5.0

Added
- Films that belong to a collection are gathered into one folder, listed in release
  order, and the next one follows like the next episode
- Holding left or right in the player winds through the film
- The phone, tablet and Google TV apps show collections, with larger text on a television
- On televisions, web and Google TV, a menu down the left edge that opens when selected

Changed
- On a television the player has no volume or full screen buttons
- On televisions the text and top bar are much larger, and moving with the remote is
  lighter on the TV's processor
- Wide pictures are sent at screen or row size instead of as published

Fixed
- A swipe effect meant for phones also ran on televisions
- Seasons and episodes could be skipped over when moving down with a remote
- Player controls vanished while moving between them and forgot the selected button

## 0.4.0

Added
- Apps for iPhone, iPad, Android, Google TV and LG webOS televisions, which ask for the
  server's address
- Moving previews on the home page, title pages and selected posters, made from your own
  files or from trailers kept with them
- The selected poster grows, with a remote or keyboard; the mouse opens a larger card,
  and so does a long press on a touch screen
- Remote control navigation in the web interface
- **Surprise me**, **New** labels, the time a movie would end, and a loading outline
- Settings to stop previews from playing, per person or for the whole server

Changed
- Videos play without conversion on devices that report support for their format

Upgrading keeps everything. Previews use up to 5 GB in the data folder.

## 0.3.1

Fixed
- Show names in release folders, such as `Show.Name.S01.1080p`, are read correctly, and
  seasons in separate folders form one show
- Language and streaming tags are removed from movie and episode titles
- Hungarian season and episode naming is understood
- Samples, trailers and other extras that come with downloads are skipped

Changed
- The best match is chosen by name, year and popularity
- Shows have season posters, names and descriptions

Upgrading looks every title up again, except matches chosen by hand.

## 0.3.0

Added
- Official wide artwork and title logos from TMDB
- Trailers
- Video conversion on Intel and AMD graphics cards, with a processor fallback
- Downloads: the original file, or a smaller MP4 prepared by the server

Upgrading keeps accounts, libraries, lists and watch history. Titles are looked up again
on the first scan to fetch the new artwork.

## 0.2.0

Added
- Profiles with pictures and a "Who's watching?" screen, and user management
- Library folders and server settings managed in the app
- Category rows, My list, ratings, suggestions, similar titles and popular titles
- Automatic covers, descriptions, cast and episode details, with IMDb ID correction
- Interface in English, Hungarian and Romanian, with localised titles
- Subtitle downloads from OpenSubtitles
- Skip intro and credits, playback speed and picture in picture

Changed
- Sound-only conversion no longer counts against the video conversion limit
- Converted video is limited to a few minutes around each viewer

Fixed
- Leaving the player could save the wrong resume position

Upgrading keeps accounts, libraries and watch history. All videos are read once more on
the first scan.

## 0.1.0

First version.
