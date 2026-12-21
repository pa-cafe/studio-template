#!/usr/bin/env bash
set -euo pipefail
umask 077
root=$(cd "$(dirname "$0")/.." && pwd)
if [[ ! -x "$root/out/revise" ]]; then
    printf '%s\n' 'Missing out/revise. See rattle/BUILD.md or use the Linux bundle.' >&2
    exit 1
fi
work=$(mktemp -d /tmp/pa-media.XXXXXXXXXX)
trap 'rm -rf -- "$work"' EXIT
coproc ENGINE { IFS= read -r _; exec "$root/out/revise" cli "$work" "$@"; }
pid=$ENGINE_PID
exec {rx}<&"${ENGINE[0]}" {tx}>&"${ENGINE[1]}"
printf 'start\n' >&"$tx"
while IFS= read -r -d '' size <&"$rx"; do
    if [[ $size == done ]]; then
        IFS= read -r -d '' report <&"$rx"
        printf '%s\n' "$report"
        wait "$pid"
        exit 0
    fi
    [[ $size =~ ^[1-9][0-9]{0,3}$ ]] || exit 1
    argv=()
    for ((i = 0; i < size; i++)); do
        IFS= read -r -d '' value <&"$rx"
        argv+=("$value")
    done
    case "${argv[0]}" in
        ffmpeg|ffprobe|jq|sha256sum|base64)
            status=0
            "${argv[@]}" </dev/null >"$work/reply" || status=$?
            printf '%s\n' "$status" >&"$tx"
            ;;
        *) exit 1 ;;
    esac
done
wait "$pid"
exit 1
