#!/usr/bin/env bash
# Puts a few videos in ./media for the demonstration server:
#   - small generated clips (fictional), made with FFmpeg, so that every playback path is covered
#   - three real short films that the Blender Foundation published under Creative Commons
#     Attribution 3.0, so that reviewers see real pictures and sound. They may be shared with
#     credit, which is in each film's description.
#
# Usage: ./samples.sh [folder]          the folder defaults to ./media
#        ./samples.sh --large [folder]  also downloads Tears of Steel (370 MB)
set -euo pipefail
cd "$(dirname "$0")"
large=0
if [ "${1:-}" = "--large" ]; then large=1; shift; fi
media="${1:-media}"
movies="$media/movies"
mkdir -p "$movies"

command -v ffmpeg >/dev/null || { echo "FFmpeg is needed for the generated clips. Install it first." >&2; exit 1; }
bash ../demo-media.sh "$media"

nfo() { # <folder> <title> <year> <genre> <plot>
  cat > "$1/movie.nfo" <<NFO
<movie>
  <title>$2</title>
  <year>$3</year>
  <plot>$5</plot>
  <genre>$4</genre>
</movie>
NFO
}

film() { # <title> <year> <genre> <plot> <url> <name in the download>
  local folder="$movies/$1 ($2)"
  if [ -f "$folder/$1 ($2).mp4" ]; then echo "$1 is already here"; return; fi
  mkdir -p "$folder"
  echo "Downloading $1"
  local file
  file="$(mktemp)"
  curl -fL --retry 3 -o "$file" "$5"
  case "$5" in
    *.zip) unzip -p "$file" "$6" > "$folder/$1 ($2).mp4" ;;
    *) cp "$file" "$folder/$1 ($2).${6##*.}" ;;
  esac
  rm -f "$file"
  nfo "$folder" "$1" "$2" "$3" "$4"
}

film "Big Buck Bunny" 2008 "Animation" \
  "A giant rabbit with a heart bigger than himself teaches three bullies a lesson. (c) copyright 2008, Blender Foundation, www.bigbuckbunny.org. Creative Commons Attribution 3.0." \
  "https://download.blender.org/peach/bigbuckbunny_movies/BigBuckBunny_640x360.m4v.zip" "BigBuckBunny_640x360.m4v"
film "Sintel Trailer" 2010 "Animation" \
  "The trailer of a young woman's search for the dragon she once befriended. (c) copyright Blender Foundation, durian.blender.org. Creative Commons Attribution 3.0." \
  "https://download.blender.org/durian/trailer/sintel_trailer-480p.mp4" "sintel_trailer-480p.mp4"
if [ "$large" = 1 ]; then
  film "Tears of Steel" 2012 "Science Fiction" \
    "In a future Amsterdam, a group of warriors and scientists try to save the world from destruction by robots. (CC) Blender Foundation, mango.blender.org. Creative Commons Attribution 3.0." \
    "https://download.blender.org/demo/movies/ToS/tears_of_steel_720p.mov" "tears_of_steel_720p.mov"
fi

echo
echo "Done. $(find "$media" -type f \( -name '*.mp4' -o -name '*.mkv' -o -name '*.avi' -o -name '*.mov' \) | wc -l | tr -d ' ') videos are in $media."
