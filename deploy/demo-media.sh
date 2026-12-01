#!/usr/bin/env bash
# Creates small generated test videos, so Cincinnemi can be tried without real media.
# Usage: deploy/demo-media.sh [folder]
set -euo pipefail
out="${1:-demo-media}"
movies="$out/movies"
shows="$out/tv"

# make <file> <seconds> <video source> <extra ffmpeg options...>
make() {
  local file="$1" seconds="$2" source="$3"
  shift 3
  mkdir -p "$(dirname "$file")"
  ffmpeg -v error -nostdin -y -f lavfi -i "$source=size=1280x720:rate=24" \
    -f lavfi -i "sine=frequency=330:sample_rate=48000" -t "$seconds" -pix_fmt yuv420p "$@" "$file"
}

h264=(-c:v libx264 -preset ultrafast -g 48 -c:a aac)

make "$movies/Test Pattern (2021)/Test Pattern (2021).mp4" 150 testsrc2 "${h264[@]}" -movflags +faststart
make "$movies/Colour Bars (2019)/Colour Bars (2019).mkv" 150 smptebars -c:v libx264 -preset ultrafast -g 48 -c:a ac3
make "$movies/Old Codec (2004)/Old Codec (2004).avi" 90 testsrc -c:v mpeg4 -q:v 6 -c:a mp3
make "$movies/Fractal Journey (2023)/Fractal Journey (2023).mp4" 60 mandelbrot "${h264[@]}"
make "$shows/Signal Lab/Season 1/Signal Lab S01E01 First Light.mkv" 90 testsrc2 "${h264[@]}"
make "$shows/Signal Lab/Season 1/Signal Lab S01E02 Second Wave.mkv" 90 rgbtestsrc "${h264[@]}"
make "$shows/Signal Lab/Season 2/Signal Lab S02E01 Return.mkv" 60 smptehdbars "${h264[@]}"

printf '1\n00:00:01,000 --> 00:00:08,000\nHello from the subtitles.\n\n2\n00:01:00,000 --> 00:01:20,000\nOne minute in.\n' \
  > "$movies/Colour Bars (2019)/Colour Bars (2019).en.srt"

cat > "$movies/Test Pattern (2021)/movie.nfo" <<'NFO'
<movie>
  <title>Test Pattern</title>
  <year>2021</year>
  <plot>A generated clip for trying out the library, the player and resume.</plot>
  <genre>Demo</genre>
  <rating>8.1</rating>
</movie>
NFO

echo "Demo media created in $out"
