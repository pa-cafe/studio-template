// npm run components: renders every B beat of short.json on its own, at 540×960, into out/components/<id>.mp4, and writes
// out/components/manifest.json (also the last line on stdout). Attach each clip in the cafe and list them in
// studio/components.json; npm run studio:link sends that list to the editing desk's template page.
import {createHash} from 'node:crypto';
import {mkdir, readFile, rename, stat, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {bundle} from '@remotion/bundler';
import {renderMedia, selectComposition} from '@remotion/renderer';
import {componentClips} from '../src/link.ts';
import {parseShort, parseTheme, timeline} from '../src/spec.ts';

const root = resolve(import.meta.dirname, '..'), outDir = resolve('out/components');
const read = async (file: string) => JSON.parse(await readFile(resolve(file), 'utf8')) as unknown;
const short = parseShort(await read('short.json')), theme = parseTheme(await read('theme.json'));
if (!short.ok || !theme.ok) { console.error(`Nothing was rendered:\n  ${[...(short.ok ? [] : short.problems), ...(theme.ok ? [] : theme.problems)].join('\n  ')}`); process.exit(1); }
const clips = componentClips(timeline(short.value));
if (!clips.length) { console.error('short.json has no B beats, so there are no components to preview.'); process.exit(1); }

await mkdir(outDir, {recursive: true});
const serveUrl = await bundle({entryPoint: resolve(root, 'src/index.ts'), publicDir: resolve(root, 'public')});
const inputProps = {short: short.value, theme: theme.value};
const composition = await selectComposition({serveUrl, id: 'Short', inputProps});
const manifest = [];
for (const clip of clips) {
  const file = resolve(outDir, `${clip.id}.mp4`), partial = resolve(outDir, `${clip.id}.partial.mp4`);
  console.error(`Rendering ${clip.id} (${clip.name}, ${clip.seconds} s)…`);
  await renderMedia({serveUrl, composition, inputProps, codec: 'h264', pixelFormat: 'yuv420p', crf: 28, scale: .5, frameRange: clip.frames, outputLocation: partial, overwrite: true, muted: true});
  await rename(partial, file);
  const bytes = await readFile(file);
  manifest.push({id: clip.id, name: clip.name, title: clip.title, seconds: clip.seconds, file: `components/${clip.id}.mp4`, bytes: (await stat(file)).size, sha256: createHash('sha256').update(bytes).digest('hex')});
}
await writeFile(resolve(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(JSON.stringify(manifest));
