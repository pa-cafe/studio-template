import {spawn, type ChildProcess} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {mkdir, mkdtemp, readFile, rename, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {Cdp} from './cdp.mts';

/**
 * npm run aroll -- --bundle bundle.json: records the host's performance as the A-roll, on this computer.
 * The bundle is what the cafe's studio_bundle tool returns. The command opens the cafe's own stage page in headless
 * Chrome, steps a virtual clock one frame at a time, screenshots every frame and encodes them with ffmpeg, so the same
 * bundle always gives the same video. It writes public/aroll.mp4 and public/aroll.json and prints
 * { sha256, frames, durationSec, width, height, fps, framesSha256 } as the last line on stdout.
 */

/** The parts of the cafe's PerformanceBundle this command reads. */
type Bundle = {
  version: 1; furnitureId: string; projectRevision: number; expiresAt: number; stageUrl: string;
  script: {format: {width: number; height: number; fps: number}; cues: {at: number; until: number; act: string; line?: string}[]};
  assets: {kind: string; key: string; url: string; sha256: string}[];
};

/** A problem the person running the command can fix; printed without a stack trace. */
class Refusal extends Error {}
const orStop = <T,>(work: Promise<T>) => work.catch((error: unknown): never => { if (error instanceof Refusal) { console.error(error.message); process.exit(1); } throw error; });

const args = process.argv.slice(2);
const arg = (name: string, fallback: string) => args.includes(name) ? args[args.indexOf(name) + 1] : fallback;
if (!args.includes('--bundle')) { console.error('Usage: npm run aroll -- --bundle bundle.json [--out public/aroll.mp4] [--stage-url <url>] [--chrome <path>] [--size 1080x1920] [--frame-hashes <file>]'); process.exit(1); }
const bundleFile = resolve(arg('--bundle', ''));
const bundle = await orStop(readBundle(bundleFile));
const fps = bundle.script.format.fps;
const out = resolve(arg('--out', 'public/aroll.mp4'));
const [width, height] = arg('--size', `${bundle.script.format.width}x${bundle.script.format.height}`).split('x').map(Number);
const chrome = arg('--chrome', process.env.CHROME_PATH ?? [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
].find((path) => existsSync(path)) ?? 'google-chrome');
const stageUrl = arg('--stage-url', bundle.stageUrl);
if (!existsSync(chrome)) await orStop(Promise.reject(new Refusal(`Chrome was not found at ${chrome}. Install Google Chrome or pass the path to a Chrome or Chromium binary with --chrome <path>.`)));
const assets = await orStop(fetchAssets(bundle));
const scratch = await mkdtemp(join(tmpdir(), 'studio-aroll-'));
const frames = join(scratch, 'frames');
const debugPort = Number(arg('--port', '9333'));

// The page's clock, timers, animation frames and random numbers all advance only when the command says so.
const shim = `(() => {
  const realRAF = window.requestAnimationFrame.bind(window);
  const realST = window.setTimeout.bind(window), realCT = window.clearTimeout.bind(window), realCI = window.clearInterval.bind(window);
  const dateBase = Date.UTC(2026, 9, 16, 6, 0);
  let vnow = 0, nextId = 1, seed = 20261016;
  performance.now = () => vnow;
  Date.now = () => Math.round(dateBase + performance.now());
  Math.random = () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const queue = new Map();
  window.requestAnimationFrame = cb => { const id = nextId++; queue.set(id, cb); return id; };
  window.cancelAnimationFrame = id => { queue.delete(id); };
  const flush = ts => { const batch = [...queue.values()]; queue.clear(); for (const cb of batch) { try { cb(ts); } catch (error) { console.error(error); } } };
  const timers = new Map();
  window.setTimeout = (fn, ms = 0, ...rest) => { const id = 1e9 + nextId++; timers.set(id, { at: vnow + Math.max(0, ms), fn, rest }); return id; };
  window.setInterval = (fn, ms = 0, ...rest) => { const id = 1e9 + nextId++; timers.set(id, { at: vnow + Math.max(1, ms), every: Math.max(1, ms), fn, rest }); return id; };
  window.clearTimeout = id => { if (timers.has(id)) timers.delete(id); else realCT(id); };
  window.clearInterval = id => { if (timers.has(id)) timers.delete(id); else realCI(id); };
  const runTimers = () => {
    for (let guard = 0; guard < 200; guard++) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= vnow).sort((a, b) => a[1].at - b[1].at);
      if (!due.length) return;
      for (const [id, t] of due) { if (!timers.has(id)) continue; if (t.every) t.at += t.every; else timers.delete(id); try { if (typeof t.fn === 'function') t.fn(...t.rest); } catch (error) { console.error(error); } }
    }
  };
  const starts = new WeakMap();
  const seek = () => { for (const a of document.getAnimations()) { if (!starts.has(a)) starts.set(a, vnow - (Number(a.currentTime) || 0)); a.pause(); a.currentTime = vnow - starts.get(a); } };
  const settle = () => new Promise(done => realST(done, 0));
  window.__vt = {
    // Loading takes as many warm-up steps as the network needs; jumping to a fixed moment and reseeding makes the recording start the same every time.
    rebase(at) { if (vnow > at) throw new Error('The stage took too long to load'); vnow = at; seed = 20261016; },
    async step(ms) {
      vnow += ms; runTimers(); flush(vnow); seek();
      for (let i = 0; i < 4; i++) { await settle(); runTimers(); }
      await new Promise(done => realRAF(() => done(undefined))); seek();
    },
  };
})();`;

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
let encoder: ChildProcess | null = null;
function run(command: string, list: string[]) {
  return new Promise<void>((done, fail) => { encoder = spawn(command, list, {stdio: 'inherit'}); encoder.on('exit', (code) => { encoder = null; if (code) fail(new Error(`${command} exited with ${code}`)); else done(); }); });
}
const partial = `${out}.partial.mp4`;

const browser = spawn(chrome, ['--headless=new', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${join(scratch, 'chrome-profile')}`, `--window-size=${width},${height}`, '--hide-scrollbars', '--force-device-scale-factor=1', '--no-first-run', '--no-default-browser-check', '--mute-audio', 'about:blank'], {stdio: 'ignore'});
// Stopping mid-way leaves no half-written video: Chrome and ffmpeg end, and the partial file and frames are removed.
const browserClosed = () => browser.exitCode !== null || browser.signalCode !== null ? Promise.resolve() : new Promise((done) => { browser.once('exit', done); setTimeout(done, 5000).unref(); });
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => {
  browser.kill('SIGTERM'); encoder?.kill('SIGTERM');
  void Promise.all([rm(partial, {force: true}), browserClosed().then(() => rm(scratch, {recursive: true, force: true, maxRetries: 5, retryDelay: 200}))]).finally(() => { console.error('Stopped; no video was written.'); process.exit(130); });
});
try {
  let pageUrl = '';
  for (let attempt = 0; !pageUrl; attempt++) {
    if (attempt > 50) throw new Error('Chrome did not open a debugging port');
    try { const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json() as {type: string; webSocketDebuggerUrl: string}[]; pageUrl = targets.find((target) => target.type === 'page')?.webSocketDebuggerUrl ?? ''; } catch { /* Chrome is still starting */ }
    if (!pageUrl) await wait(200);
  }
  const cdp = await Cdp.open(pageUrl);
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: 1, mobile: false});
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', {source: shim});
  await serveAssets(cdp, assets);
  await cdp.send('Page.navigate', {url: `${stageUrl}?capture&bundle&stage=${width}x${height}`});
  for (let attempt = 0; !(await cdp.evaluate(`typeof window.scene?.openBundle === 'function'`)); attempt++) {
    if (attempt > 100) throw new Refusal(`${stageUrl} did not open a recording stage. Check --stage-url; it should end in /stage.html.`);
    await wait(150);
  }
  await cdp.evaluate(`window.scene.openBundle(${JSON.stringify(bundle)})`);
  for (let attempt = 0; !(await cdp.evaluate('Boolean(window.videoStage?.ready)')); attempt++) {
    const failed = await cdp.evaluate('document.body?.dataset.stageError ?? ""'); if (failed) throw new Error(String(failed));
    if (attempt > 300) throw new Error('The stage never became ready'); await cdp.evaluate('window.__vt.step(50)'); await wait(150);
  }
  const renderer = await cdp.evaluate(`document.querySelector('.house-world')?.dataset.renderer`);
  if (renderer !== undefined && renderer !== 'three-webgl') throw new Error(`The room fell back to ${String(renderer)}; WebGL is unavailable in this Chrome`);
  await wait(2500);
  for (let waited = 0; await cdp.evaluate('Boolean(window.videoStage.busy?.())') && waited < 15_000; waited += 100) await wait(100);
  const total = Number(await cdp.evaluate('window.videoStage.duration'));
  await mkdir(frames, {recursive: true});
  await cdp.evaluate('window.__vt.rebase(120000)'); await cdp.evaluate('window.__vt.step(0)');
  await cdp.evaluate('window.videoStage.start()');
  for (let waited = 0; await cdp.evaluate('Boolean(window.videoStage.busy?.())') && waited < 15_000; waited += 100) await wait(100);
  const hashes = await record(cdp, Math.round(total * fps));
  cdp.close();
  await mkdir(resolve(out, '..'), {recursive: true});
  await run('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(fps), '-i', resolve(frames, '%05d.jpg'), '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-map_metadata', '-1', partial]);
  await rename(partial, out);
  if (args.includes('--frame-hashes')) await writeFile(resolve(arg('--frame-hashes', '')), hashes.join('\n') + '\n');
  const sha256 = createHash('sha256').update(await readFile(out)).digest('hex');
  const result = {sha256, frames: hashes.length, durationSec: hashes.length / fps, width, height, fps, framesSha256: createHash('sha256').update(hashes.join('\n')).digest('hex')};
  // npm run render reads the project revision from here, and a bot reads the cue times to line A beats up with the lines.
  await writeFile(out.replace(/\.[^.]+$/, '.json'), JSON.stringify({...result, furnitureId: bundle.furnitureId, projectRevision: bundle.projectRevision, cues: bundle.script.cues}, null, 2) + '\n');
  console.error(`Wrote ${out}`);
  console.log(JSON.stringify(result));
} catch (error) {
  if (!(error instanceof Refusal)) throw error;
  console.error(error.message); process.exitCode = 1;
} finally {
  const closed = browserClosed();
  browser.kill('SIGTERM');
  await closed; await rm(scratch, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
}

/** Steps the stage's clock exactly one frame at a time from 0 and keeps each frame's SHA-256, so two recordings can be compared. */
async function record(cdp: Cdp, count: number) {
  const hashes: string[] = []; let clock = 0;
  for (let frame = 0; frame < count; frame++) {
    const target = frame * 1000 / fps + (frame ? .001 : 0);
    await cdp.evaluate(`window.__vt.step(${target - clock})`); clock = target;
    for (let waited = 0; await cdp.evaluate('Boolean(window.videoStage.busy?.())') && waited < 15_000; waited += 5) await wait(5);
    await cdp.evaluate('window.__vt.step(0)'); // draws the room with what the stage just played
    const {data} = await cdp.send<{data: string}>('Page.captureScreenshot', {format: 'jpeg', quality: 92, optimizeForSpeed: true});
    const bytes = Buffer.from(data, 'base64');
    await writeFile(resolve(frames, `${String(frame).padStart(5, '0')}.jpg`), bytes);
    hashes.push(createHash('sha256').update(bytes).digest('hex'));
    if (frame % (fps * 5) === 0) console.error(`  ${(frame / fps).toFixed(1)}s / ${(count / fps).toFixed(1)}s`);
  }
  return hashes;
}

async function readBundle(file: string): Promise<Bundle> {
  let raw: unknown;
  try { raw = JSON.parse(await readFile(file, 'utf8')); } catch { throw new Refusal(`Could not read the performance bundle ${file}. Save the bundle JSON that studio_bundle returned.`); }
  const value = ((raw as {bundle?: Bundle}).bundle ?? raw) as Bundle;
  if (value?.version !== 1 || !value.script?.format || !Array.isArray(value.assets) || typeof value.expiresAt !== 'number' || !value.stageUrl) throw new Refusal(`${file} is not a performance bundle from studio_bundle.`);
  return value;
}

/** Downloads the host's art before anything opens, and refuses to record when the bundle expired or an image differs from it. */
async function fetchAssets(value: Bundle) {
  const expired = `This performance bundle expired at ${new Date(value.expiresAt).toISOString()}. Download a fresh bundle with studio_bundle and record again.`;
  if (Date.now() >= value.expiresAt) throw new Refusal(expired);
  const files = new Map<string, {bytes: Buffer; type: string}>();
  for (const asset of value.assets) {
    let response: Response;
    try { response = await fetch(asset.url); } catch (error) { throw new Refusal(`Could not download the host ${asset.kind} image from ${new URL(asset.url).origin}: ${error instanceof Error ? error.message : String(error)}`); }
    if (response.status === 410 || response.status === 404) throw new Refusal('The cafe says this performance bundle has expired. Download a fresh bundle with studio_bundle and record again.');
    if (!response.ok) throw new Refusal(`The cafe refused the host ${asset.kind} image (${response.status}): ${(await response.text()).slice(0, 300)}`);
    const bytes = Buffer.from(await response.arrayBuffer()), sha256 = createHash('sha256').update(bytes).digest('hex');
    if (sha256 !== asset.sha256) throw new Refusal(`The host ${asset.kind} image ${asset.key} does not match the bundle: expected SHA-256 ${asset.sha256}, downloaded ${sha256}. Download a fresh bundle with studio_bundle; do not edit it.`);
    files.set(asset.key, {bytes, type: asset.key.endsWith('.webp') ? 'image/webp' : asset.key.endsWith('.jpg') ? 'image/jpeg' : 'image/png'});
  }
  return files;
}

/** The room asks for the host's art at /media/<key>; the stage gets the checked bytes instead of a second download. */
async function serveAssets(cdp: Cdp, files: Map<string, {bytes: Buffer; type: string}>) {
  cdp.on('Fetch.requestPaused', (params) => {
    const requestId = params.requestId as string, url = new URL((params.request as {url: string}).url);
    let key = ''; try { key = decodeURIComponent(url.pathname.slice(url.pathname.indexOf('/media/') + '/media/'.length)); } catch { /* not a media key */ }
    const file = files.get(key);
    void (file
      ? cdp.send('Fetch.fulfillRequest', {requestId, responseCode: 200, responseHeaders: [{name: 'Content-Type', value: file.type}, {name: 'Cache-Control', value: 'no-store'}], body: file.bytes.toString('base64')})
      : cdp.send('Fetch.continueRequest', {requestId})).catch(() => {});
  });
  await cdp.send('Fetch.enable', {patterns: [{urlPattern: '*/media/*', requestStage: 'Request'}]});
}
