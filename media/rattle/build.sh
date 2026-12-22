set -euo pipefail
root=$(cd "$(dirname "$0")" && pwd)
box=$(cd "$1" && pwd)
cd "$box"
mkdir -p cache upstream/rattle/pamedia
network=()
action=build
options=(--nofetch --spawn_strategy=local)
if [[ ${2:-} == --fetch ]]; then
    network=(--share-net --ro-bind /etc/resolv.conf /etc/resolv.conf --ro-bind /etc/ca-certificates /etc/ca-certificates --ro-bind /etc/ssl /etc/ssl)
    action=fetch
    options=()
fi
bwrap --unshare-all "${network[@]}" --die-with-parent --ro-bind /usr /usr --symlink usr/lib lib --symlink usr/lib64 lib64 \
    --symlink usr/bin bin --dev /dev --proc /proc --ro-bind /etc/passwd /etc/passwd \
    --ro-bind /etc/group /etc/group --tmpfs /tmp --bind "$PWD/upstream" /src \
    --ro-bind "$root" /src/rattle/pamedia --bind "$PWD/cache" /cache --ro-bind "$PWD/bazel" /bazel \
    --chdir /src/rattle --clearenv --setenv PATH /usr/bin:/bin --setenv HOME /cache \
    --setenv USER builder --setenv LANG C.UTF-8 /bazel --batch --output_user_root=/cache/bzl \
    --host_jvm_args=-XX:ActiveProcessorCount=3 "$action" --jobs=2 --local_resources=cpu=2 \
    --local_resources=memory=10000 "${options[@]}" //pamedia/cli:revise
if [[ $action == fetch ]]; then exit 0; fi
files=(cache/bzl/*/execroot/_main/bazel-out/k8-fastbuild/bin/pamedia/cli/revise)
[[ ${#files[@]} == 1 && -x "${files[0]}" ]]
exe="${files[0]}"
cmp "$exe.verdict" "$exe"
mkdir -p "$root/../out"
install -m 755 "$exe" "$root/../out/revise"
sha256sum "$exe" "$exe.theorem" "$exe.verdict"
