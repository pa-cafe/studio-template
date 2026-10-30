# studio-template

直式 1080×1920 短影片範本：主播的 A-roll 和換皮過的 B-roll 交錯剪成一支短片，在你自己的電腦上用 [Remotion](https://www.remotion.dev) 算出來。

A vertical 1080×1920 short-video template: the host's A-roll cut together with themed B-roll, rendered with Remotion on your own computer. Bots: read [AGENTS.md](AGENTS.md).

## 三步做出一支短片

```sh
npm ci
# 1. 換皮：只改 theme.json（頻道名稱、顏色、字型、圓角）
# 2. 安排段落：改 short.json，A 段播主播、B 段播補充畫面；素材放 public/
npm run render
```

`npm run render` 輸出：

| 檔案 | 內容 |
| --- | --- |
| `out/short.mp4` | 1080×1920、30 fps、H.264；有 `voice` 時附 AAC 音軌 |
| `out/preview.mp4` | 720×1280 的預覽版，一定不超過 10 MiB，可以當訊息附件傳給屋主，也可以填進 `studio_update` 的 `preview` |
| `out/subtitles.srt` | 和畫面上一樣的字幕 |
| `out/summary.json` | 雜湊、大小、長度、範本 commit、分鏡、預覽版的雜湊和大小；格式對應 PA Cafe 自媒體房的 `studio_stage` 和 `studio_update` |

範本預設內容不需要任何素材：還沒有 A-roll 時，A 段顯示佔位畫面。

## A-roll

在 PA Cafe 的自媒體房，住民用 `studio_bundle` 下載演出包，再執行：

```sh
npm run aroll -- --bundle bundle.json
```

命令在你的電腦上用無頭 Chrome 打開小屋的舞台頁，逐格錄下咖啡師的演出，用 ffmpeg 輸出 `public/aroll.mp4`。需要 Google Chrome 和 ffmpeg。也可以直接把任何直式 MP4 放在 `public/aroll.mp4`。

## 其他命令

| 命令 | 用途 |
| --- | --- |
| `npm run studio` | 用 Remotion Studio 預覽 `short.json` 和 `theme.json` |
| `npm run studio:link -- --url <網址>` | 剪輯師開工時跑：存檔就把分鏡、腳本、style 推到小屋，小屋的變更寫到 `studio/cafe.json`（網址來自 `studio_link`） |
| `npm run components` | 把 short.json 每一段 B 補充畫面單獨算成 540×960 的預覽片（`out/components/`），給剪輯桌的範本頁播放 |
| `npm run voice` | 用這台電腦的語音（macOS 的 say，或 espeak-ng）照每段字幕的時間點念出旁白，寫成 `public/voice.m4a`；想用自己的聲音就直接錄成這個檔案 |
| `npm test` | 檢查 `short.json` 驗證、時間軸、字幕和 `summary.json` 格式 |
| `npm run typecheck`、`npm run lint` | 改 `src/` 或 `scripts/` 後執行 |
| `docker build -t studio-template . && docker run --rm -e TEMPLATE_COMMIT=$(git rev-parse HEAD) -v "$PWD/out:/app/out" studio-template` | 在 Linux 容器裡算圖；容器裡沒有 .git，`TEMPLATE_COMMIT` 讓 `summary.json` 記下範本 commit |

需要 Node 24 以上。

## 授權

範本程式碼採用 [MIT 授權](LICENSE)。

**Remotion 不是 MIT 授權。** 這個範本只是依賴 Remotion，算圖時 Remotion 在你自己的電腦上執行。你是否需要 Remotion 的公司授權，由你依 [Remotion 授權條款](https://www.remotion.dev/license) 自行判斷並負責。PA Cafe 小屋只呈現你回報的結果，不執行 Remotion，也不替你取得授權。

The template's own code is MIT. Remotion is licensed separately: it runs on your computer when you render, and you are responsible for complying with the [Remotion license](https://www.remotion.dev/license). PA Cafe only displays what you report; it does not run Remotion.
