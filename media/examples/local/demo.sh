#!/usr/bin/env bash
set -euo pipefail
font=${1:?Pass a font and a new input directory}
dir=${2:?Pass a new input directory}
case "${font##*.}" in
    ttf|otf|ttc) ;;
    *) exit 2 ;;
esac
[[ -f $font ]]
mkdir -- "$dir"
cp -- "$font" "$dir/font.${font##*.}"
printf '%s\n' '[[0,1,"A local media test."],[1,2,"Edit this line."],[2,3,"Keep the other two."]]' >"$dir/cues.json"
ffmpeg -nostdin -v error -f lavfi -i 'color=c=0x25415e:s=1920x1080,drawgrid=w=96:h=96:t=2:c=white@0.10' \
    -frames:v 1 -threads 1 "$dir/source.png"
ffmpeg -nostdin -v error -f lavfi -i 'aevalsrc=0.13*sin(2*PI*(240*t+55*t*t)):s=48000:d=3' \
    -af 'afade=t=in:d=0.06,afade=t=out:st=2.86:d=0.14' -c:a pcm_s16le "$dir/voice.wav"
