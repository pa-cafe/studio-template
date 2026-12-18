---
name: playlist-maintenance
description: 交片後或整理頻道時，檢查 YouTube 播放清單並依授權維護。
---

先想觀眾下一支會想看什麼。參考企劃、內容和既有清單，自行決定歸類、是否跨系列、排序或略過。片名命中只是線索。新建前先看能否沿用，別把沒命中的舊片當成要移除的項目。

1. 本機提供短效 YOUTUBE_ACCESS_TOKEN。照 [清單範例](../../examples/starter/playlist.example.json) 寫單份清單意圖到 out/，執行 `node tools/playlist.js out/request.json` 預覽。初查只填 channelId、playlist，已有清單可指定 playlistId。找不到時會列出現有清單。
2. 新建明寫 create（private、unlisted 或 public）。工具依序處理 remove（清單項目 ID）、move（itemId 與從 0 起算的 position）、add（本頻道公開影片 ID）。去重先挑保留哪一筆。前兩項看 before 取值，移動限手動排序清單。列出改動理由與影響，再跑預覽。
3. 只在授權涵蓋這些變更時，執行 `node tools/playlist.js out/request.json --apply <revision>`。選稿或授權上傳不含整理清單。revision 只比對版本。結果在 out/playlist/，中斷先查現況再規劃剩餘差異，勿盲重送。回報清單 ID、已核對項目與未完成項目，有 series.json 時重查並更新 Studio 快照。
