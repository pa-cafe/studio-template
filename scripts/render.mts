import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {mkdir, readFile, rename, rm, stat, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {bundle} from '@remotion/bundler';
import {getVideoMetadata, renderMedia, selectComposition} from '@remotion/renderer';
import {mediaFiles, parseShort, parseTheme, subtitleCues, summarize, TEMPLATE_REPO, timeline, toSrt, type Short} from '../src/spec.ts';

/**
 * npm run render: checks short.json, theme.json and every file they name before anything renders, then writes
 * out/short.mp4, out/subtitles.srt and out/summary.json and prints the summary as the last line on stdout.
 * Progress and problems go to stderr; a problem exits 1 without an output file.
 */

const args = process.argv.slice(2);
const arg = (name: string, fallback: string) => args.includes(name) ? args[args.indexOf(name) + 1] : fallback;
const root = resolve(import.meta.dirname, '..');
const shortFile = resolve(arg('--short', 'short.json'));
const themeFile = resolve(arg('--theme', 'theme.json'));
const outDir = resolve(arg('--out', 'out'));
const publicDir = resolve(root, 'public');

function stop(problems: string[]): never {
  console.error(`Nothing was rendered:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}

async function readJson(file: string): Promise<unknown> {
  try { return JSON.parse(await readFile(file, 'utf8')); } catch (error) { stop([`Could not read ${file}: ${error instanceof Error ? error.message : String(error)}`]); }
}

const parsedShort = parseShort(await readJson(shortFile));
const parsedTheme = parseTheme(await readJson(themeFile));
const problems = [...(parsedShort.ok ? [] : parsedShort.problems), ...(parsedTheme.ok ? [] : parsedTheme.problems)];
if (!parsedShort.ok || !parsedTheme.ok) stop(problems);
const short = parsedShort.value, theme = parsedTheme.value;

const missing = mediaFiles(short).filter(({file}) => !existsSync(resolve(publicDir, file)));
if (missing.length) stop(missing.map(({file, field}) => `short.json ${field} names public/${file}, which does not exist.${field === 'aroll' ? ' Record it with npm run aroll, or remove "aroll" to render with the placeholder host.' : ''}`));
await checkLengths(short);

const arollInfo = short.aroll ? resolve(publicDir, short.aroll.replace(/\.[^.]+$/, '.json')) : '';
const scriptRevision = short.scriptRevision ?? (arollInfo && existsSync(arollInfo) ? (JSON.parse(await readFile(arollInfo, 'utf8')) as {projectRevision?: number}).projectRevision ?? null : null);

const plan = timeline(short);
await mkdir(outDir, {recursive: true});
const video = resolve(outDir, 'short.mp4'), partial = resolve(outDir, 'short.partial.mp4');
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { void rm(partial, {force: true}).finally(() => { console.error('Stopped; no video was written.'); process.exit(130); }); });

const started = performance.now();
console.error(`Rendering ${plan.beats.length} beats, ${plan.seconds.toFixed(2)} s (${plan.frames} frames)…`);
const serveUrl = await bundle({entryPoint: resolve(root, 'src/index.ts'), publicDir});
const inputProps = {short, theme};
const composition = await selectComposition({serveUrl, id: 'Short', inputProps});
let shown = -1;
await renderMedia({
  serveUrl, composition, inputProps, codec: 'h264', pixelFormat: 'yuv420p', audioCodec: 'aac', outputLocation: partial, overwrite: true,
  concurrency: args.includes('--concurrency') ? Number(arg('--concurrency', '1')) : null,
  onProgress: ({progress}) => { const tenth = Math.floor(progress * 10); if (tenth !== shown) { shown = tenth; console.error(`  ${tenth * 10}%`); } },
});
await rename(partial, video);

const bytes = (await stat(video)).size;
const sha256 = createHash('sha256').update(await readFile(video)).digest('hex');
await writeFile(resolve(outDir, 'subtitles.srt'), toSrt(subtitleCues(short), short.fps));
const summary = summarize({short, video: 'short.mp4', subtitles: 'subtitles.srt', sha256, bytes, repo: git(['remote', 'get-url', 'origin']) || TEMPLATE_REPO, commit: git(['rev-parse', 'HEAD']) || process.env.TEMPLATE_COMMIT || 'unknown', scriptRevision});
await writeFile(resolve(outDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
console.error(`Wrote ${video}, subtitles.srt and summary.json in ${((performance.now() - started) / 1000).toFixed(1)} s`);
console.log(JSON.stringify(summary));

function git(list: string[]): string {
  try { return execFileSync('git', list, {cwd: root, stdio: ['ignore', 'pipe', 'ignore']}).toString().trim(); } catch { return ''; }
}

/** Footage that runs out mid-beat would leave a frozen or black picture; say which beat needs more before rendering. */
async function checkLengths(value: Short) {
  const plan = timeline(value);
  const short: string[] = [];
  const length = async (file: string) => (await getVideoMetadata(resolve(publicDir, file))).durationInSeconds ?? 0;
  if (value.aroll && plan.arollNeeds > 0) {
    const has = await length(value.aroll);
    if (has + 1 / value.fps < plan.arollNeeds) short.push(`public/${value.aroll} is ${has.toFixed(2)} s long, but the A beats play it up to ${plan.arollNeeds.toFixed(2)} s. Shorten the A beats or set their "from".`);
  }
  for (const beat of plan.beats) {
    if (beat.roll !== 'B' || beat.broll.kind !== 'video') continue;
    const has = await length(beat.broll.src);
    const plays = (has - (beat.broll.trimBefore ?? 0)) / (beat.broll.playbackRate ?? 1);
    if (plays + 1 / value.fps < beat.seconds) short.push(`Beat "${beat.id}" lasts ${beat.seconds} s, but public/${beat.broll.src} plays for only ${plays.toFixed(2)} s after trimBefore.`);
  }
  if (short.length) stop(short);
}
