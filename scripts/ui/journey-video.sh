#!/usr/bin/env bash
# UI-7: joins the journey's per-person recordings (Playwright, one webm per
# browser context) into one side-by-side journey.mp4: Mike's desktop, Ana's
# phone, Raj's laptop, all at 540 px high. Usage: journey-video.sh <journey dir>.
# Needs ffmpeg; without it the per-person webm files are the video.
set -euo pipefail
dir=${1:?usage: journey-video.sh <journey dir>}
if ! command -v ffmpeg >/dev/null; then
  echo "ffmpeg not found: the per-person videos are in $dir/videos/" >&2
  exit 0
fi
# Each context also records the short-lived pages axe opens; the journey is the largest file.
pick() { ls -S "$dir/videos/$1"/*.webm | head -n1; }
ffmpeg -loglevel error -y \
  -i "$(pick mike)" -i "$(pick ana)" -i "$(pick raj)" \
  -filter_complex "[0:v]scale=-2:540,setsar=1[a];[1:v]scale=-2:540,setsar=1[b];[2:v]scale=-2:540,setsar=1[c];[a][b][c]hstack=inputs=3:shortest=0,format=yuv420p[v]" \
  -map "[v]" -c:v libx264 -preset veryfast -crf 30 -movflags +faststart -r 25 "$dir/journey.mp4"
echo "$dir/journey.mp4"
