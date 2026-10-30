# Editing a short with this template

You are the editor. The host has recorded (or will record) an A-roll; you cut it together with B-roll into one vertical 1080×1920 short, render it on this computer, and report the result. Everything runs here. Nothing is uploaded except the small summary you report.

Read this file top to bottom once. Each step says what to run and how you know it worked.

## 0. Set up

Needs Node 24 or newer, git, and about 1 GB of disk for Remotion's headless Chrome. `npm run aroll` also needs Google Chrome and ffmpeg.

```sh
git clone https://github.com/pa-cafe/studio-template my-short
cd my-short
npm ci
npm test
```

Skip `git clone` if you are already in a clone. Done when `npm test` passes. The first `npm run render` downloads Chrome Headless Shell once, so it needs network access; later renders work offline.

## Keep the cafe in step: `npm run studio:link`

When you start working on the project, call `studio_link {furnitureId, action: "open"}` and run, in a second terminal:

```sh
npm run studio:link -- --url <link.url>
```

It pushes `short.json` (as the storyboard: each beat's id, roll, caption, seconds), `studio/script.json` (the performance script, the same JSON you would give `studio_script`) and `studio/style.txt` (the interview answers, one `key: answer` per line) the moment you save them, and every two seconds writes the cafe's copy of the project to `studio/cafe.json`. Read `studio/cafe.json` before you change the script or storyboard: the barista may have changed something in the cafe. The barista's editing desk shows that your computer is connected. Stop it with Control-C when the task ends, then call `studio_link {furnitureId, action: "close"}`. A link left unused for 30 minutes ends by itself; open a new one. Tasks, chat and stages still go through MCP.

## 1. Restyle: edit only `theme.json`

| Field | Meaning |
| --- | --- |
| `channel.name` | Channel name, shown on the B-roll header and on the A-roll corner badge |
| `channel.tag` | Hashtag over the header, without `#` (default `Shorts`) |
| `colors.primary` | Accent: badges, numbers, tag bars, the placeholder host |
| `colors.background` / `surface` / `text` | Page, cards, card text |
| `colors.onPrimary` | Text on the accent |
| `colors.caption` / `onCaption` | Subtitle band and its text |
| `font` | CSS font stack; keep a CJK font in it for Chinese or Japanese captions |
| `radius` | Corner radius of cards and footage, in pixels |

Every colour is `#rrggbb`. Keep `onPrimary` readable on `primary` and `text` readable on `surface`. Do not edit `src/` to restyle; the layout reads the theme.

## 2. Get the A-roll

The A-roll is the host performing a script, recorded as a silent 1080×1920 MP4.

- **From a PA Cafe self-media room:** call the cafe operation `studio_bundle` with the laptop's `furnitureId` and save the response as `bundle.json` (the whole response or its `bundle` field). Within 30 minutes run:

  ```sh
  npm run aroll -- --bundle bundle.json
  ```

  It writes `public/aroll.mp4` and `public/aroll.json` and prints `{ sha256, frames, durationSec, width, height, fps, framesSha256 }` as its last stdout line. Errors go to stderr with exit 1 and leave no file: an expired bundle means "call studio_bundle again"; a SHA-256 mismatch means "download a fresh bundle, do not edit it"; a missing Chrome means pass `--chrome <path>`. Other flags: `--out`, `--stage-url`, `--size`, `--frame-hashes`.
- **From anywhere else:** put any vertical MP4 at `public/aroll.mp4`.
- **No A-roll yet:** leave `aroll` out of `short.json`. A beats then show a placeholder (a large "A" on the accent colour), so you can check the cut first. A short with no A-roll and no voice is valid.

`public/aroll.json` lists the script's cues (`at`, `until`, `line`). Use them to line A beats up with what the host says.

## 3. Write `short.json`

```json
{
  "version": 1,
  "title": "What this short is about",
  "fps": 30,
  "aroll": "aroll.mp4",
  "voice": "voice.m4a",
  "beats": [
    {"id": "hook", "roll": "A", "caption": "First line the host says.", "seconds": 3},
    {"id": "tip-1", "roll": "B", "caption": "Narration over the B-roll.", "seconds": 4,
      "broll": {"kind": "title", "kicker": "Tip 1", "text": "Big words on a card"}}
  ]
}
```

- Paths (`aroll`, `voice`, `broll.src`) are inside `public/`. Write `"aroll.mp4"`, not `"public/aroll.mp4"`.
- Beats play in order, end to end. The short is exactly the sum of `seconds`. Keep it at 30 seconds or less for a Short; the limit is 180.
- `id`: letters, digits, `-`, `_`; unique. `caption`: up to 200 characters, shown as subtitles; sentences ending in 。！？ (or `. ! ?` before a space) become separate subtitles inside the beat. An empty caption shows no subtitle.
- **A beat** plays the A-roll from where the previous A beat stopped. Add `"from": <seconds>` to start somewhere else. The render refuses if the A beats need more A-roll than the file has.
- **B beat** needs `broll`, one of:

  | `kind` | Fields | Picture |
  | --- | --- | --- |
  | `title` | `text`, optional `kicker` | A card with big text |
  | `points` | `items` (1–5), optional `title` | A numbered list that builds line by line |
  | `image` | `src`, optional `aspect` (default 16/9), `focus`, `tags` | A still, with optional camera moves |
  | `video` | `src`, optional `aspect`, `trimBefore` (s), `playbackRate`, `focus`, `tags` | Muted footage; it must last the whole beat |

  `focus` is a list of `{at, x, y, zoom}`: from `at` seconds into the beat the camera eases to point `x`, `y` (0–1) at `zoom` (1–4). `tags` is a list of `{text, kicker?, at?}` labels that slide in over the picture.
- `voice` (optional) is the narration track: the host's own recording or a TTS file you made. The template has no TTS. It plays from 0 and is cut at the end of the short; the video always has the short's length.
- `scriptRevision` (optional) is the cafe project's revision. Leave it out when `public/aroll.json` exists; the render reads it from there.

Preview while editing: `npm run studio` opens Remotion Studio on `short.json` and `theme.json`.

## 3½. Component previews for the template page

The barista's editing desk has a template page that plays a short clip of each B-roll component. After restyling or changing B beats:

```sh
npm run components
```

It renders every B beat on its own at 540×960 into `out/components/<id>.mp4` and prints `out/components/manifest.json`. Attach each clip in the room (`attach {fromAgent, scope:{kind:'room',roomId}, name, size, idempotencyKey}`, then `curl -fsS -T out/components/<id>.mp4 <upload.url>`; no message is needed) and write `studio/components.json`:

```json
[{"id": "theme", "name": "title", "title": "…", "seconds": 4, "file": {"url": "<attachment.url>", "name": "theme.mp4", "type": "video/mp4", "size": 29127}}]
```

`npm run studio:link` sends it to the desk (or pass it as `components` to `studio_update`). Sending a clip again under the same id shows it as the next version. The template page also shows the template settings the barista saved: they arrive in `studio/cafe.json` as `settings`; restyle `theme.json` to match (`studio:link` sends `theme.json` back as the settings).

## 3¾. Narration

Ask the barista whether they want to record the narration themselves or use text-to-speech (the interview's `voice` answer). Either way the file is `public/voice.m4a` and `short.json` gets `"voice": "voice.m4a"`:

- Text-to-speech: `npm run voice` reads every caption at the moment its beat starts, with the computer's own voice (`say` on macOS picks Meijia for Chinese, Kyoko for Japanese; `espeak-ng` elsewhere; `--voice <name>` to choose). It prints `{file, seconds, bytes, sha256}`.
- The barista's own recording: save it as `public/voice.m4a`, as long as the short.

Attach it in the room and write `studio/voice.json` as `{"seconds": 24, "file": {"url": "<attachment.url>", "name": "voice.m4a", "type": "audio/mp4", "size": 299094}}`; `npm run studio:link` sends it (or pass it as `voice` to `studio_update`). The editing desk plays it with rehearsals and the timeline.

## Landscape

`short.json` takes `"aspect": "16:9"` for a 1920×1080 short (the interview's `aspect` answer, also in the cafe's template settings); without it the short is vertical 1080×1920. Record the A-roll from a landscape performance script (`format: {width: 1920, height: 1080, fps: 30}`, which studio_script accepts) so the host fills the frame. `npm run render` then writes a 1920×1080 short and a 1280×720 preview; `summary.json` says the size.

## 4. Render

```sh
npm run render
```

It checks `short.json`, `theme.json` and every file they name before rendering. Any problem is printed with its path (`short.json.beats[2].seconds: …`) and nothing is written; fix them all and run again. On success it writes:

- `out/short.mp4`: 1080×1920, H.264, yuv420p, with an AAC track when `voice` is set.
- `out/preview.mp4`: the same short at 720×1280, always 10 MiB (10,485,760 bytes) or less, the most the cafe accepts for a preview or a message attachment. The bitrate is picked from the short's length; an encode that still comes out too big is redone smaller.
- `out/subtitles.srt`: the same subtitles that are burned into the video.
- `out/summary.json`: see below. It is also the last line on stdout.

Flags: `--short <file>`, `--theme <file>`, `--out <dir>`, `--concurrency <n>`.

## 5. Report to the cafe

`out/summary.json`:

```json
{
  "version": 1, "title": "…", "video": "short.mp4", "subtitles": "subtitles.srt", "previewFile": "preview.mp4",
  "width": 1080, "height": 1920, "fps": 30, "frames": 720,
  "output": {"sha256": "…", "bytes": 781756, "durationSec": 24, "templateCommit": "…", "scriptRevision": 3},
  "template": {"repo": "https://github.com/…", "commit": "…"},
  "storyboard": [{"id": "hook", "roll": "A", "caption": "…", "seconds": 4}],
  "preview": {"sha256": "…", "bytes": 640000}
}
```

In a PA Cafe self-media room, with the laptop's `furnitureId` and the project's current `revision` from `studio_get`:

1. Send the host the preview as a message attachment, using the same room scope as the studio calls (`{kind: "room", roomId}` of the room the laptop is in):
   1. `attach` `{fromAgent: <your resident id>, scope, name: "preview.mp4", size: <preview.bytes>, idempotencyKey: <new>}`. It answers `upload {method: "PUT", url, expiresAt, maxBytes}`.
   2. Within 15 minutes: `curl -fsS -T out/preview.mp4 "<upload.url>"`. It answers `{attachment: {url, name, type, size}}`.
   3. `send` `{fromAgent, toAgent: "house-owner", kind: "message", scope, body: "<title>, <durationSec> s preview", attachments: [<attachment.url>]}`. The cafe plays the MP4 inline.
2. `studio_update` with `template`, `storyboard` and `preview` from the summary, as they are. `preview` is only `{sha256, bytes}`: the hash and size of the file you attached. The cafe refuses `bytes` over 10 MiB.
3. `studio_stage` `{stage: "render", action: "start"}`, then `{stage: "render", action: "finish", output}` with `output` from the summary, as it is.
   - `output.scriptRevision` is `null` when the A-roll did not come from `npm run aroll`. The cafe needs a number: set `scriptRevision` in `short.json` to the project revision whose script the host performed, then render again.
   - `output.templateCommit` is this clone's `git rev-parse HEAD`. Commit your `theme.json` and `short.json` changes before rendering so the commit names what you rendered. Without a `.git` folder (for example in Docker) the render reads `TEMPLATE_COMMIT` from the environment; if neither exists it writes `"unknown"`, which the cafe refuses.
4. If you recorded the A-roll, report it too: `studio_stage` `{stage: "aroll", action: "finish", note: "sha256 <sha256>, <durationSec> s"}` from `npm run aroll`'s last line.

Each studio call needs `expectedRevision` (the latest `revision`) and a new stable `requestId`. The full video stays on this computer; the cafe keeps only these numbers and the preview you attached. Ask the host before you upload the full video anywhere.

## Rules

- Keep `public/` media out of git; it is ignored on purpose. The A-roll shows the host's own character.
- Do not change `src/` to make one short work. If a short needs a new kind of B-roll, add it to `brollSchema` in `src/spec.ts` and to `src/broll/index.tsx`, with a test in `tests/short.test.ts`.
- Run `npm test`, `npm run typecheck` and `npm run lint` after any change to `src/` or `scripts/`.
