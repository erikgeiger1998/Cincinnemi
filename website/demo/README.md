# Demonstration library

The pictures on the website, and the demo server that app store reviewers need, use
**fictional** films and shows with artwork drawn by the script here. Nothing in it is
anyone's property, so it is safe to show anywhere.

1. Draw the posters and wide pictures (needs a browser):

   ```bash
   python3 website/demo/server.py
   ```

   Open <http://127.0.0.1:8777/demo/index.html>, wait for it to say "done", then stop the
   server. The pictures are in `website/demo/art/`.

2. Make the library: nfo files, artwork and still-picture videos of realistic lengths
   (needs FFmpeg and a few gigabytes of disk space):

   ```bash
   python3 website/demo/build.py
   ```

   The library is in `website/demo/media/movies` and `website/demo/media/tv`.

3. Point a Cincinnemi server at it, for example:

   ```bash
   CINCINNEMI_MOVIES=website/demo/media/movies CINCINNEMI_SHOWS=website/demo/media/tv \
     CINCINNEMI_MEDIA_ROOTS=$PWD CINCINNEMI_DATA_DIR=/tmp/cincinnemi-demo node server/main.ts
   ```

For an app store review, run this on a server that can be reached over `https://` and give
the reviewers the address and a demo account in the review notes.

Both folders created here are ignored by git.
