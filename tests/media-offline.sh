#!/usr/bin/env bash
set -euo pipefail
kit=$(realpath "$1")
inputs=$(realpath "$2")
work=$(realpath "$3")
shift 3
programs=(/usr/bin/{bash,env,dirname,mktemp,rm,jq,sha256sum,base64,ffmpeg,ffprobe})
mapfile -t libraries < <(ldd "${programs[@]}" | awk '/=> \// {print $3} /^[[:space:]]+\// {print $1}' | sort -u)
mounts=()
for f in "${programs[@]}" "${libraries[@]}"; do
    [[ $f != *python* ]]
    mounts+=(--ro-bind "$f" "$f")
done
exec bwrap --unshare-all --die-with-parent "${mounts[@]}" \
    --dev /dev --proc /proc --tmpfs /tmp --ro-bind "$kit" /kit \
    --ro-bind "$inputs" /inputs --bind "$work" /work --chdir /work \
    --clearenv --setenv PATH /usr/bin --setenv HOME /tmp --setenv LANG C.UTF-8 \
    /usr/bin/bash -ec '
        if command -v python || command -v python3 || command -v node; then exit 1; fi
        [[ ! -e /home && ! -e /kit/.git && ! -e /kit/.venv ]]
        while read -r dev _; do [[ $dev != *: || $dev == lo: ]]; done < /proc/net/dev
        exec /kit/pa-media "$@"
    ' pa-media "$@"
