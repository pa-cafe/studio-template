#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export LC_ALL=C
target=${1:-out/dist}
mkdir -p "$target"
target=$(realpath "$target")
cd media
files=(
    .gitignore pa-media README.md examples/local/demo.sh
    rattle/{host.sh,build.sh,BUILD.md}
    rattle/{cli,media}/{BUILD.bazel,proofs/Lib.antt}
    rattle/cli/src/{app,art,audio,audit,base,brand,cache,image,main,output,plan,text}.rt
    rattle/media/src/{audio,captions,lib,redraw,timeline}.rt
)
for path in "${files[@]}" out/revise; do
    [[ -f $path && ! -L $path ]]
done
[[ -x out/revise && -x pa-media && -x rattle/host.sh ]]
pack() {
    local name=$1
    shift
    tar --mtime=@0 --owner=0 --group=0 --numeric-owner --mode='u+rw,go+r,go-w,a+X' \
        --transform='s|^|pa-media/|' \
        -cf - "${files[@]}" "$@" -C .. LICENSE | gzip -n > "$target/$name.tar.gz"
}
pack pa-media-source
pack pa-media-linux-x86_64 out/revise
cd "$target"
sha256sum pa-media-{source,linux-x86_64}.tar.gz >SHA256SUMS
sha256sum -c SHA256SUMS
