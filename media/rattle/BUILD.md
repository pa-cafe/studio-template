# 在乾淨的 Linux 環境準備工具鏈

以下版本來自本次實際使用的環境。需支援 x86-64-v3、bubblewrap 使用者命名空間、合併 /usr 的 Linux 與 GNU 工具。建置快取單獨放在專用目錄。下載的是社群編譯器，僅供隔離實驗。

從 studio-template 根目錄先執行 `cd media`。若使用原始碼發行包，請進入解壓後的 `pa-media/`。以下命令都在含有 `rattle/build.sh` 的目錄執行。

```bash
set -euo pipefail
box=$(mktemp -d)
(
    cd "$box"
    git clone https://github.com/anthropics/rattle.git upstream
    git -C upstream checkout --detach 3237c1496bb7566637d2bacf51c67d8c984d4e56
    git clone https://github.com/dvelkow/rattle-prebuilt.git kit
    git -C kit checkout --detach 023f2865c5e274b30b3cda00fdecff8ad143fd18
    echo 'c5a809639ed1f4c9af8582b6788d5261d537fe1c8675e53cd4185e01f2b38d5e  kit/dist/rattle-linux-x86_64.tar.xz' | sha256sum -c -
    tar -xJf kit/dist/rattle-linux-x86_64.tar.xz -C kit rattle/bin/rattle
    mkdir -p upstream/rattle/build
    cp kit/rattle/bin/rattle upstream/rattle/build/rattle
    echo '68ba8c9432e28e9a3987d47c4d4a0ff19e1a4c2b329f409d5b0116e72f09ccdf  upstream/rattle/build/rattle' | sha256sum -c -
    curl -fLsS https://releases.bazel.build/9.3.1/release/bazel-9.3.1-linux-x86_64 -o bazel
    echo '7f775b54bbec487efaf0f49ccda1d2ed02cd34f582edfdd6aeeec76e39ef585c  bazel' | sha256sum -c -
    chmod u+x bazel upstream/rattle/build/rattle
)
bash rattle/build.sh "$box" --fetch
bash rattle/build.sh "$box"
```

只有 `--fetch` 允許建置沙箱連網。一般建置使用 `--nofetch`，核對 verdict 和執行檔逐位元一致後才安裝。程式碼沒有用略過證明的選項。證明範圍是八個純函式寫出的數學契約，包含時間取整、毫秒結束點、有效區間、字幕選取、差異判斷、單通道混色、48 kHz 取樣位置及音訊區間。檔案解析、區間合併、文字排版、快取更新與整支影片以測試及實際輸出驗收。
