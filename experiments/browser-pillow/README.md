# Studio Browser Pillow Lab

**Decision: promising for preview/still composition, not ready for production.** This isolated experiment answers "Can a viewer open Studio and do useful Python/Pillow work without Git, Node, Python or FFmpeg installed?" It uses the **existing** Studio font, palette, window illustration and Components (signature, subtitle, progress), rather than a new artwork or separate renderer. Only the pure cue_frame function was separated from narration so we do not bring NumPy and subprocess-based audio tools into a browser.

## Try locally

One-time preparation by the developer/host (not the viewer):

```sh
cd experiments/browser-pillow
npm ci --include=dev --ignore-scripts --no-audit --no-fund
npm run prepare:runtime
npm start
```

Open http://localhost:3197. Select aspect, crop and one of the existing template captions, optionally select a local image, render and download. No sign-in, cloning or dependency setup is needed by the viewer of this hosted experiment. The demo server has no upload route, account, external API, or production CAFE connection. It serves **only** explicitly listed static files on loopback. Stop with Ctrl-C. The browser downloads its Python runtime only after the first render. Both runtime and Pillow version are pinned; the build downloads the wheel once from the official CDN, verifies its SHA-256 in the npm-locked Pyodide manifest, and does not require a third-party CDN at viewer runtime. Local server validates copied runtime files against installed package and wheel hash before opening. The lockfile and source files are tracked, not the runtime binaries, local photos or screenshots.

```sh
npm test
npm run test:browser  # installed Chrome; set CHROME_PATH on other hosts
# From this directory, with Pillow 12.2.0 available in a local Python environment:
python native-benchmark.py
# Optionally compare decoded pixels against a browser-generated PNG:
python native-benchmark.py path/to/studio-preview.png
```

Browser test uses a fresh headless Chrome profile, non-user demo assets and MIME/size validation, real local file selection and a real PNG download. Test-only probe worker is only served by startServers({test:true}). It does not run as part of the user app. Tests run locally with no changes to the user's Chrome profile. Generated files remain ignored.

## 2026-12-23 measurements

Apple Silicon Mac, Chrome 159.0.8154.113 headless, Python 3.14.7 / Pillow 12.2.0 native, Pyodide 314.0.8 / Pillow 12.2.0. Use reference-results.json for exact data; timings are a local-loopback single-device observation, not a mobile or Internet benchmark.

| Operation | Local browser/Pillow | Native Pillow |
|---|---:|---:|
| First runtime init | 1,127 ms | Not comparable (Python already started) |
| 1280×720 first render | 190 ms | ~51 ms median (5 samples, warmed interpreter) |
| 1280×720 warm render | **71 ms** median of 3, same request | ~51 ms |
| 720×1280 warm render | 54 ms (one sample) | ~31 ms median |
| First app + runner before rendering | 11,799 raw HTTP body bytes | N/A |
| Runtime package files | 14,568,342 raw bytes; 7,354,503 bytes summed gzip level 9 estimates | N/A |
| App + runner first completed render | 14,717,312 raw body bytes total | N/A |
| Additional server body after repeated warm renders | **0 bytes** | N/A |

No server-side image processing. Downloaded actual 1280×720 PNG size 202,119 bytes. Repeated browser render and browser rendering of user-selected fixture matched pixel SHA256; native and WASM output hashes **do not** match (mean absolute RGB per channel <0.08 on 0–255 scale, but individual pixels differ). Font/codec/raster versions need analysis before a renderer-independent master is claimed. Keep the approved browser output as the exact revision, do not silently re-render the approved art with a different engine. Raw payload counts are server body bytes without compression or headers; gzip size is offline estimate, not measured Cloudflare or Internet transfer. Cold start on a phone/slow network and peak browser RSS were not measured.

## Boundaries / acceptance

- App origin localhost:3197 and runner origin 127.0.0.1:3198, cross-origin sandboxed iframe with scripts + same-origin **of the isolated runner only** (runtime needs same-origin static assets and module Worker). For production use a separate registrable domain with no PA Cafe cookies, not just another subdomain/port, restrict frame ancestors to the app and authorize no app API/CORS credentials. Do not deploy this loopback server or lift the restrictions.
- Parent and iframe authenticate window source + exact origin, then require a pending job ID and exact schema. Worker accepts only fixed recipe parameters (aspect, crop, existing font-supported caption, optional input bytes); no arbitrary Python string or dependency installer. Script and worker code are first-party/static. User bytes are in an in-memory virtual filesystem; no folder handle, OS filesystem, YouTube credential, API key, auth header, OAuth or raw user input in URLs. Byte arrays are transferred, not sent across HTTP. Frame payload is PNG bytes and bounded metadata rather than HTML, SVG or capabilities.
- CSP: app connect-src none; runner/worker connect-src self for static runtime/package files. Static server admits exact permitted GET paths, no query values or upload. The test proves a synthetic cross-origin fetch is blocked **before** reaching the app and iframe cannot access the parent DOM. It is **not** proof of zero egress for arbitrary malicious JS; self-origin requests remain possible to the asset host. No arbitrary code is supported. Do not expose eval, JS bridge, network, or runtime install action to user-generated recipes. Separate domain access logs, static path checks and least privilege remain important.
- Request limits: 8 MiB selected asset, 12 MP maximum before full decode, PNG/JPEG/WebP single frame, max output 8 MiB, fixed output resolution; parent timeout 60 s and runner 55 s, cancel terminates Worker, removes stale prior preview, retry starts fresh after errors. Browser process may still exceed memory or be killed by OS; Web Worker is not a hard memory quota. No mobile device stress test or malformed-codec fuzzing yet. Large media or unsupported codec falls back only to explicitly authorized native renderer in future, never auto-send elsewhere.
- End-to-end verified on desktop headless and 390px mobile viewport emulation: cold/warm/repeated, horizontal+vertical actual image, chosen input, download, invalid PNG refusal, active worker cancel and same-page recovery, no horizontal overflow; no cross-origin sentinel request, no non-GET server request. Unit tests 2/2, native Python suite 56/56 using isolated venv. Real Android/iOS browser, hosted caching, JS/WASM memory high water, full video and edit handoff to paired device remain unverified. Security boundary must be red-tested on deployed separate domain, including forged messages, cross-origin/cookie/API denial, timeout and overload, before production.
- Share/growth: no publication, no invitation rewards or product entry; experiment only. Actual Studio workflow still needs private same-job preview metadata, owner acceptance, native long-form render and publishing authorization.

## Next step

Use a separately hosted, immutable versioned runtime asset package; lazy-load only when a user picks the tool, then retain just one warm worker until idle. Keep UI transport and recipe validation small; package brand/version and work-order asset identifiers (server-verified) separately from the runtime. Start with image composition and text overlays; any needed asset is supplied by the authorized app, without credential forwarding. Add controlled edit recipes to the same native renderer. Run actual mobile networks before deciding whether a smaller Pillow build, font subsets, lazy chunks, Canvas or WebCodecs are preferable for each task. Keep long-form video, background work, local voice and privileged publishing on authorized native devices. No Cloudflare Container or DO compute is needed for this particular image generation.
