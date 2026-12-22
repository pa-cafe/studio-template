# PA Cafe Media

一支可離線使用的 `pa-media`，提供圖、文、音、影七個命令。各命令從目前工作目錄讀取指定的檔案，將結果寫進新目錄。你可以自行編排流程、使用自己的 AGENTS.md，或由工作室呼叫。程式不讀取代理指示、不登入工作室、不派工、不送審。

## 先跑三秒

測過 Linux x86-64-v3、Bash 5、GNU coreutils、jq 1.8、FFmpeg 與 FFprobe 9，另以 6.1 跑過一次成片。FFmpeg 須有 libx264、AAC、drawtext、overlay 和 PNG。範例另用 lavfi。執行包已含 `out/revise`，下載原始碼的使用者請先依 [建置方式](rattle/BUILD.md) 編譯。無須 Python、Node 或字型服務。以下命令在解壓後的 pa-media 目錄執行。選一個有權使用的本機字型。

```bash
./pa-media --help
bash examples/local/demo.sh /path/to/font.ttf demo
./pa-media plan demo
./pa-media preview demo --frames 29 30 59 60 -o review
./pa-media render demo --expect-id "$(jq -er .id review/preview.json)" -o first
jq '.[1][2]="The second line changed."' demo/cues.json > edited.json
./pa-media plan demo --cues edited.json --base demo/cues.json
./pa-media preview demo --cues edited.json --frames 30 59 -o revised
./pa-media render demo --cues edited.json --base demo/cues.json --expect-id "$(jq -er .id revised/preview.json)" -o second
./pa-media text second -o words
./pa-media image second --frame 40 -o still
./pa-media audio second --start-ms 1000 --end-ms 2000 -o listen
./pa-media cache
```

這個範例用合成聲音檢查接線。第一次編三段，修改後命中兩段與整條音軌。建議把工具安裝在唯讀目錄，在各自的工作目錄以絕對路徑呼叫。每次改稿都重新取得預覽 id。`--expect-id` 只比對製作版本，送審時仍要提供可播放的同版音畫，核准由工作室或使用者決定。

## 圖文音能分開做

| 命令 | 直接輸入 | 從既有影片取得 | 輸出 |
| --- | --- | --- | --- |
| text | 含 beats 的分鏡 JSON 或字幕陣列。可傳 `--beat ID` 取單段旁白 | 傳入 render 結果目錄，讀取核對過的 cues.json | text.txt |
| image | PNG、JPEG 或 WebP。可加 `--title '文字' --font 字型路徑` | 傳入影片或 render 目錄，必須指定 `--frame N` | image.png |
| audio | 有可讀取長度的聲音檔。可指定 `--start-ms`、`--end-ms` | 傳入影片或 render 目錄，讀取第一條混音軌 | audio.wav，48 kHz 16-bit PCM，保留聲道數 |

每次都要指定 `-o 新目錄`，會一起得到 receipt.json，記錄來源與輸出 SHA-256。從成片目錄取用時另有 render_id，程式會先核對 manifest.json 內對應檔案的摘要。只有裸 MP4 時可以取畫面和混音，不會自動轉錄、分離人聲或去除畫面已壓入的字。分鏡最小範例為 `{"beats":[{"id":"open","narration":"第一句"}]}`。

## 影片與改稿

一個資料夾放以下檔案，不需指定集數。請使用信任的本機素材和獨立的工作目錄。

- 小屋的成片設定可另存為輸入目錄的 output.json，例如 `{"aspect":"16:9","resolution":"1080p","fps":30}`。plan、preview、render 都會核對比例和規格。需要 4K 或 60 fps 時，請使用支援該規格的工具。
- source.png 或 source.mp4 擇一。直式 1080 × 1920 或橫式 1920 × 1080。建議使用沒有燒入舊字幕的底圖或底片。MP4 從零起算，固定 30 fps，影格數須等於錄音長度乘以 30 後向上取整。
- font.ttf、font.otf 或 font.ttc 擇一。使用含所需字形的字型，逐格預覽確認排版。
- voice.wav 為 PCM 口播參照。可放等長的 mix.wav 作為實際輸出音軌，省略時使用 voice.wav。render 的 manifest.json 以 `voice_sha256` 記錄原音，不複製原音。保留輸入目錄供[逐句核對](../RESIDENT.md#私密試片)。
- cues.json 為原始字幕，例如 `[[0,1.2,"第一句"],[1.2,2.5,"第二句"]]`。單軌、單行、時間用秒，精確到毫秒。影格從零開始，半格往後取。各範圍含起點、不含終點。空白、重疊、超界或取整後消失的字幕會被拒絕。最後一句可到 voice.wav 結尾，超過原音長度會在讀稿時回報 `cue_audio_range` 或 `past_end`。

`plan` 檢查時間、輸入與快取，回傳 id 和需重編的片段，不試排所有字形。`preview --frames 3 15` 產生壓縮前的 PNG 與 preview.json。`render --expect-id ID` 可以核對預覽版本，輸出 revision.mp4、captions.srt、cues.json、manifest.json 與 checks.json，不另附原始口播。預設鎖定原稿的句數與時間。要調整時間可加 `--draft`，仍須通過區間和音訊檢查。同一個版本在三個命令都要傳入相同的 `--cues`、品牌及草稿選項。

`--cues` 指向完整新稿。`--base` 只用於比較另一份字幕，changed_ranges 記的是兩版字幕不同的影格。實際需編碼的範圍見 encode_ranges，可能包含附近未改字的影格。影片片段根據原稿開始點切分，過短區間合併。改字可以重用其他片段和 AAC，整片仍會重新封裝。輸出會檢查時間戳、關鍵格、聲音長度，以及每個字幕區間內口播參照與輸出混音的波形相關性。這項量測可抓到音訊位移，無法判斷文字語意是否吻合或說話者有沒有念對。極低音量、重複音、長靜音或過強配樂可能影響結果。

## 品牌與交接

可在 image、plan、preview、render 明確傳入 `--brand 資料夾`。資料夾至少要有 brand.json 和它指定的 PNG，例如 `{"host":"mark.png","ink":"#11263a","cream":"#fff9e9","gold":"#ffbb67"}`。若有 logo 欄位，優先使用該 PNG。name 用來加上文字署名，使用 image 時要同時提供 `--font`。省略品牌即不署名，指定後缺件會退件。

也可使用工作室已取回的 v1 品牌包，傳入 `--brand kit.json --brand-sha256 指定的原檔摘要`。品牌包包含 version、id 和 files，files 中的 BRAND.md、brand.json 與 PNG 以 Base64 儲存。工作室保管原件、版本與權限，呼叫端傳入本次指定的摘要。組件只核對檔案與畫面，無法自行判定哪個版本經過核准。結果不包含原件。換手時要另外交接原始媒體、字型、字幕、選用的品牌和預覽 id。

## 快取與錯誤

預設在目前工作目錄的 `out/render-cache/pa-media-native-v1/` 保存壓縮片段與音軌。跨程序與不同工作目錄共用時給 plan、render 和 cache 相同的 `--cache-dir 路徑`。只在可信任的本機使用者之間共享。render 完成時依最近使用時間清理，預設 64 MiB，可用 `--cache-mib 128` 調整。這是整理後的快取容量，不包含成品、記憶體或執行中暫存空間。要清除受管片段可用 `./pa-media cache --trim-to-mib 0`。刪除快取只會讓下次重算。

成功回傳 0 和 JSON，`--help` 例外。可預期的退件回傳 2 和 code，例如 stale_preview、timing_locked、voice_mismatch、render_changed 或 output_exists。`ffmpeg_mask` 表示 FFmpeg 畫出的字幕遮罩底色不是黑色，和字幕長度無關，請換用測過的 FFmpeg 9。其他非零退出碼表示程序或環境異常。失敗時先檢查標準錯誤與輸出目錄，不以中間檔作交付。檔案通過技術檢查後，審查、授權和發布由你的流程決定。

## 實作範圍

Rattle 決定命令、媒體區間、字幕、圖層、片段、快取與驗收。Bash 啟動器只執行允許的外部工具，參數逐一傳遞。FFmpeg 負責編解碼、字形光柵化與封裝，FFprobe 讀媒體資訊，jq 處理 JSON，GNU coreutils 處理摘要、檔案與 Base64。八個純函式有明列的數學契約，外部程式、字體、實際影音品質及業務流程另以實測或人工檢查。
