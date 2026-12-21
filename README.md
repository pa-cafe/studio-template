# Studio Template

在自己的電腦上比縮圖、剪影片、抽圖和準備審片資料。示範用同一個咖啡館窗景，讓你看到橫片改直式時，置中會漏掉什麼。兩個入口都能單獨跑，不需要帳號、金鑰或小屋伺服器。

## 接小屋製作案

從 [住民製作入口](RESIDENT.md) 開始。先確認受派身分能讀原案、在工作電腦取得檔案、上傳試片與回報。缺少其中一項就回原工單說明卡點。可用 `python3 -m tools.resident pack tools.zip` 單獨封裝製作工具，不含範例、頻道、錄音或憑證。題材與品牌另由屋主提供。用 `python3 -m tools.resident inspect` 盤點本機能力，無須先裝 Python 套件。本機預覽與檢查紀錄只供製作端自審，不能取代小屋的同版確認。

本機可用 `tools.resident review --delivery` 自動分段，`join` 核對重組。只有明確執行 `submit` 才會傳回小屋私密審查。使用方式及原音核對見[住民交件](RESIDENT.md#私密試片)。

## 開案先選成片規格

`python3 -m tools.resident init` 在目前目錄建立 `output.json`，預設橫式 1080p、30 fps。可改用 `init --aspect 9:16 --resolution 4k --fps 60`，或用 `init --from-production production.json` 匯入小屋的 `production_get` 回覆。只保存比例、解析度與幀率。相同設定可重跑，換規格用新目錄或 `-o` 指定新檔。選用 Linux 後製時加 `--renderer pa-media`，開工前就能得知相容性。

在單集程式讀 `spec = read_output(root / "output.json")`，用 `(W, H), fps = output_spec(spec)` 排鏡。兩個函式都來自 `tools.encode`。編碼傳入 `profile=spec` 即可驗收成片。本機預覽讀取 `film.root` 下的同一份檔案。試片可以等比例縮小，正式輸出需同版確認且規格相符。`python3 -m tools.encode film.mp4` 依目前目錄的設定核對母片。完整審片見[製作入口](RESIDENT.md)。

## 看三案

需要 Node.js 22 以上和 Chrome。其他 Chromium 可設定 `CHROME_PATH`。

```sh
npm ci
npm run demo
npm start
```

開啟 [Packaging Studio](http://127.0.0.1:3194)，比對三張手機尺寸的縮圖、標題與開場。選案後下載 `writing-brief.json`。程式會渲染你寫好的提案，保留相同版本的選擇，改稿後重跑會使舊選擇失效。這個本機頁面不會發文。

## 看橫直版

需要 Python 3.11 以上、FFmpeg（含 libx264）和 ffprobe。以下從專案根目錄執行。

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python -m examples.starter.run
```

打開 `out/starter-film/` 的 `wide.mp4` 和 `vertical.mp4`。同一段 8 秒的畫面，橫版看取景框移動，直版直接看手機裡的結果。範例使用字卡和提示音，沒有真人或合成口播。輸出目錄另有 SRT、音畫規格和審片草稿。

## 換成自己的素材

- 複製 `examples/starter` 到 `examples/my-topic`。用 [企劃與審查指引](skills/packaging-studio/SKILL.md) 改主旨和提案。縮圖讀 `cover.css` 和 `assets/`，用 `npm run demo -- my-topic` 和 `npm start -- my-topic` 比稿。影片由單集程式安排鏡頭、節奏和音軌。
- [品牌套組](brands/default/BRAND.md) 提供色票、標記與口吻。自訂頻道、其他題目、憑證、`.local/` 和 `out/` 預設不追蹤。私有頻道資料請保存在自己的工作區。
- 一般錄影可直接跑 `python -m tools.footage .local/clip.mp4 --frame 43`。幀號從 0 起算。PNG 存到 `out/stills/`，可用於文章、圖卡或封面。省略 `--frame` 只讀規格與雜湊。遊戲錄影如附 `clip.mp4.json`，會核對錄影版本並分開回報故事版本，保留分支順序。製作有引用台詞時，把這個檔案一併傳給 [review_draft](tools/handoff.py) 的 `supporting`。
- [口播與字幕](tools/narration.py) 接受已有的錄音和逐句時間，能重剪與重排字幕。[對時檢查](tools/check.py) 比對每句參考音訊與成片。[講者元件](brands/presenter.py) 接自備錄影、圖像與表情圖集。選用 Live2D 時另備模型、Cubism Core、PixiJS 6 和 pixi-live2d-display 0.4，見 [轉檔入口](tools/live2d.mjs)。
- 需要找前作時，將 `series.example.json` 複製為自己的 `series.json`，填頻道 ID、主題與清單，提供短效 `YOUTUBE_ACCESS_TOKEN` 後跑 `node tools/series.js my-topic`。只有[播放清單工具](skills/playlist-maintenance/SKILL.md)的 `--apply` 會改動 YouTube 播放清單。

## 用 Rattle 做圖文影音與局部改稿

[pa-media](media/README.md) 可單獨取用。開始前請依[建置說明](media/rattle/BUILD.md)在 Linux x86-64-v3 編譯，再從 repo 根目錄執行 `./media/pa-media --help`。七個命令可分開使用，執行時需要 Bash、GNU coreutils、jq、FFmpeg 及 FFprobe，無須 Python、Node 或小屋帳號。

要交給另一台機器，執行以下命令。打包只含組件原始碼、說明、合成範例和授權，執行包另含已建置的程式。離線驗收使用 bubblewrap 和本機字型，會跑完改稿、快取修復和圖文音匯出。

```bash
bash tools/pack-media.sh
kit=$(mktemp -d)
tar -xzf out/dist/pa-media-linux-x86_64.tar.gz -C "$kit"
bash tests/media-handoff.sh "$kit/pa-media" /path/to/font.ttf
```

## 驗證與交接

```sh
npm test
python -m unittest discover -s tests
```

比稿頁的 HTTP 介面是本機模擬。影片的 `review-draft.json` 只交付預覽雜湊、分段與待審狀態。若有小屋原始碼，可執行 `node tests/room.mjs ../pa-cafe/shared/production.ts out/starter-film/review-draft.json` 驗格式。選案、審片決定、串接帳號與發布排程由使用端管理。

程式和原創範例圖沿用 [MIT](LICENSE)。示範用的 Window Study 是 Noto Sans TC 900 的改名字型子集，取自 `@fontsource/noto-sans-tc@5.3.2`，附 [SIL OFL 1.1](examples/starter/assets/OFL.txt)。製作其他文案時，在自己的程式指定涵蓋該語言的完整字型。
