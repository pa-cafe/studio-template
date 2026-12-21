#!/usr/bin/env bash
set -euo pipefail
kit=$(realpath "${1:?kit}")
font=$(realpath "${2:?font}")
mkdir -p out
root=$(mktemp -d out/media-handoff-XXXXXXXX)

in="$root/inputs"
work="$root/work"
mkdir "$in" "$work"
bash "$kit/examples/local/demo.sh" "$font" "$in/demo"
printf 'Personal instructions.\n' > "$work/AGENTS.md"
cp "$work/AGENTS.md" "$root/saved"
jq '.[1][2]="The second line changed."' "$in/demo/cues.json" > "$in/edited.json"
run() { tests/media-offline.sh "$kit" "$in" "$work" "$@"; }
reject() {
    local name=$1
    shift
    local status=0
    run "$@" >"$root/$name.json" || status=$?
    [[ $status == 2 ]]
    jq -e --arg name "$name" '.code==$name and .status=="rejected"' "$root/$name.json"
    [[ ! -e $work/failure ]]
}
printf '%s\n' '{"beats":[{"id":"open","narration":"First beat."},{"id":"end","narration":"Last beat."}]}' >"$in/board.json"
run text /inputs/board.json --beat end -o excerpt
[[ $(cat "$work/excerpt/text.txt") == 'Last beat.' ]]
run audio /inputs/demo/voice.wav --start-ms 250 --end-ms 750 -o sample
jq -e '.samples==[12000,36000]' "$work/sample/receipt.json"
mkdir "$in/brand"
printf '%s\n' '{"host":"mark.png"}' >"$in/brand/brand.json"
ffmpeg -v error -f lavfi -i 'color=c=red:s=96x96' -frames:v 1 -threads 1 "$in/brand/mark.png"
jq -n --arg style "$(base64 -w0 "$in/brand/brand.json")" --arg png "$(base64 -w0 "$in/brand/mark.png")" \
    '{version:1,id:"sample",files:{"BRAND.md":("Sample"|@base64),"brand.json":$style,"mark.png":$png}}' >"$in/brand.json"
pin=$(sha256sum "$in/brand.json" | cut -d' ' -f1)
run image /inputs/demo/source.png --brand /inputs/brand -o local
mv "$in/brand" "$root/removed-brand"
run image /inputs/demo/source.png --brand /inputs/brand.json --brand-sha256 "$pin" -o pinned
cmp "$work/local/image.png" "$work/pinned/image.png"
jq -e --arg pin "$pin" '.brand.sha256==$pin' "$work/pinned/receipt.json"
reject brand_hash_mismatch image /inputs/demo/source.png --brand /inputs/brand.json --brand-sha256 "$(printf '%064d' 0)" -o failure
ffmpeg -v error -f lavfi -i 'testsrc2=s=512x360:r=30:d=1' -c:v mjpeg -q:v 3 -threads 1 "$in/clip.avi"
reject frame_required image /inputs/clip.avi -o failure
reject unexpected_frame image /inputs/demo/source.png --frame 0 -o failure
run image /inputs/clip.avi --frame 10 -o clip
jq -e '.source=="video" and .frame==10' "$work/clip/receipt.json"
ffmpeg -v error -i "$in/clip.avi" -vf 'select=eq(n\,10),format=rgba' -frames:v 1 -f hash - >"$root/expected-frame"
ffmpeg -v error -i "$work/clip/image.png" -vf format=rgba -f hash - | cmp "$root/expected-frame" -
for pixels in ya8 ya16be; do
    ffmpeg -v error -f lavfi -i "nullsrc=s=384x256,format=ya8,geq=lum=180:a='X*255/W',format=$pixels" -pix_fmt "$pixels" -frames:v 1 -threads 1 "$in/$pixels.png"
    run image "/inputs/$pixels.png" -o "$pixels"
    ffmpeg -v error -i "$in/$pixels.png" -vf alphaextract -f hash - >"$root/expected-alpha"
    ffmpeg -v error -i "$work/$pixels/image.png" -vf alphaextract -f hash - | cmp "$root/expected-alpha" -
done
printf '%s\n' '{"resolution":"4k","fps":30,"aspect":"16:9"}' >"$in/demo/output.json"
reject output_mismatch plan /inputs/demo
printf '%s\n' '{"resolution":"1080p","fps":60,"aspect":"16:9"}' >"$in/demo/output.json"
reject output_mismatch preview /inputs/demo --frames 0 -o failure
printf '%s\n' '{"resolution":"1080p","fps":30,"aspect":"9:16"}' >"$in/demo/output.json"
reject output_mismatch render /inputs/demo -o failure
printf '%s\n' '{"resolution":"1080p","fps":30,"aspect":"16:9"}' >"$in/demo/output.json"
[[ ! -e $work/out/render-cache ]]
run plan /inputs/demo | jq -e '.frames==90 and .reused==0'
run preview /inputs/demo --frames 29 30 59 60 -o review | jq -e '.images|length==4'
pin=$(jq -r .id "$work/review/preview.json")
run render /inputs/demo --expect-id "$pin" -o first | jq -e '.encode_frames==90 and .segments==3'
edited=(/inputs/demo --cues /inputs/edited.json --base /inputs/demo/cues.json)
run plan "${edited[@]}" | jq -e '.reused==2 and .changed_ranges==[[30,60]] and .reuse_audio'
reject stale_preview render "${edited[@]}" --expect-id "$pin" -o failure
run preview "${edited[@]}" --frames 30 59 -o revised | jq -e '.images|length==2'
revised=$(jq -er .id "$work/revised/preview.json")
run render "${edited[@]}" --expect-id "$revised" -o second | jq -e '.reused==2 and .encode_frames==30 and .reuse_audio'
voice=$(sha256sum "$in/demo/voice.wav" | cut -d' ' -f1)
jq -e --arg sha "$voice" '.voice_sha256 == $sha' "$work/first/manifest.json" "$work/second/manifest.json"
[[ ! -e "$work/second/voice.wav" ]]
run text second -o words
grep -F 'The second line changed.' "$work/words/text.txt"
run image second --frame 40 -o still
run audio second --start-ms 1000 --end-ms 2000 -o listen
jq -e '.samples==[48000,96000]' "$work/listen/receipt.json"
run cache | jq -e '.entries==5'
reject output_exists text second -o words
reject duplicate_option text second -o failure -o repeated
ffmpeg -v error -i "$in/demo/voice.wav" -af 'adelay=150:all=1,atrim=duration=3' -c:a pcm_s16le "$in/demo/mix.wav"
reject voice_mismatch render /inputs/demo -o failure
mv "$in/demo/mix.wav" "$in/delayed.wav"
cache="$work/out/render-cache/pa-media-native-v1"
piece=$(jq -r '.pieces[0]|.key+"."+.sha256+".mp4"' "$work/first/manifest.json")
[[ -f $cache/$piece ]]
printf 'broken' >"$cache/$piece"
run plan /inputs/demo | jq -e '.reused==2 and .encode_ranges==[[0,30]]'
run render /inputs/demo -o repaired | jq -e '.reused==2 and .encode_ranges==[[0,30]]'
cmp "$work/first/revision.mp4" "$work/repaired/revision.mp4"
printf 'untouched' >"$cache/other.mp4"
run cache --trim-to-mib 0 | jq -e '.bytes==0 and .entries==0 and .evicted==5'
[[ $(cat "$cache/other.mp4") == untouched ]]
run render /inputs/demo -o runA >"$root/a.json" &
one=$!
run render "${edited[@]}" -o runB >"$root/b.json" &
two=$!
wait "$one"
wait "$two"
cmp "$work/runA/revision.mp4" "$work/first/revision.mp4"
cmp "$work/runB/revision.mp4" "$work/second/revision.mp4"
cmp "$root/saved" "$work/AGENTS.md"
run cache | jq -e '.entries==5'
run render /inputs/demo -o warm | jq -e '.reused==3 and .encode_frames==0 and .reuse_audio'
cmp "$work/warm/revision.mp4" "$work/first/revision.mp4"
mkdir "$in/tail"
cp "$in/demo"/{font.*,source.png} "$in/tail/"
ffmpeg -v error -i "$in/demo/voice.wav" -af atrim=end_sample=48480 -c:a pcm_s16le "$in/tail/voice.wav"
printf '%s\n' '[[0,1.030,"Too long."]]' >"$in/tail/cues.json"
reject cue_audio_range plan /inputs/tail
mv "$in/tail/cues.json" "$in/overrun.json"
printf '%s\n' '[[0,1.010,"Exact tail."]]' >"$in/tail/cues.json"
reject cue_audio_range preview /inputs/tail --draft --cues /inputs/overrun.json --frames 30 -o failure
reject cue_audio_range render /inputs/tail --draft --cues /inputs/overrun.json -o failure
run render /inputs/tail -o exact | jq -e '.frames==31 and .captions==1'
jq -s '{initial: .[0].encode_frames, revised: .[1].encode_ranges, recovered: .[2].encode_ranges, warm: .[3].encode_frames, rejected: [.[4:][].code], concurrentIdentical: true, instructionsPreserved: true}' "$work"/{first,second,repaired,warm}/manifest.json "$root"/{brand_hash_mismatch,output_mismatch,frame_required,unexpected_frame,stale_preview,output_exists,duplicate_option,voice_mismatch,cue_audio_range}.json >"$root/result.json"
cat "$root/result.json"
echo "$root"
