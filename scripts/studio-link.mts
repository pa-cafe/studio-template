// npm run studio:link -- --url <url from studio_link>
// Keeps this project and the cafe in step while you work: saving short.json, theme.json, studio/script.json, studio/style.txt or
// studio/components.json pushes them,
// and every two seconds the cafe's copy lands in studio/cafe.json, so you see what the barista changed. Stop it with Control-C.
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {watch} from 'node:fs';
import {parseArgs} from 'node:util';
import {baseline, changed, linkUrl, settingsOf, storyboardOf, type CafeProject, type LinkPush} from '../src/link.ts';
import {parseShort, parseTheme} from '../src/spec.ts';

const {values} = parseArgs({options: {url: {type: 'string'}, poll: {type: 'string', default: '2000'}}});
const url = linkUrl(values.url), poll = Math.max(500, Number(values.poll) || 2000);
const say = (line: string) => console.log(`[studio:link] ${line}`);
const text = (file: string) => readFile(file, 'utf8').catch(() => null);

async function local(): Promise<LinkPush> {
  const out: LinkPush = {};
  const short = await text('short.json');
  if (short) { const parsed = parseShort(JSON.parse(short)); if (parsed.ok) out.storyboard = storyboardOf(parsed.value); else say(`short.json is not valid yet: ${parsed.problems[0]}`); }
  const script = await text('studio/script.json');
  if (script) { try { out.script = JSON.parse(script); } catch { say('studio/script.json is not valid JSON yet'); } }
  const theme = await text('theme.json');
  if (theme) { const parsed = parseTheme(JSON.parse(theme)); if (parsed.ok) out.settings = settingsOf(parsed.value); }
  const voice = await text('studio/voice.json');
  if (voice) { try { out.voice = JSON.parse(voice) as LinkPush['voice']; } catch { say('studio/voice.json is not valid JSON yet'); } }
  const components = await text('studio/components.json');
  if (components) { try { out.components = JSON.parse(components) as LinkPush['components']; } catch { say('studio/components.json is not valid JSON yet'); } }
  const style = await text('studio/style.txt');
  if (style !== null) out.style = style.trim();
  return out;
}

async function send(method: 'GET' | 'POST', body?: LinkPush): Promise<CafeProject> {
  const response = await fetch(url, {method, headers: body ? {'Content-Type': 'application/json'} : {}, body: body ? JSON.stringify(body) : undefined});
  const answer = await response.json().catch(() => null) as (CafeProject & {error?: {message?: string}}) | null;
  if (response.status === 410) { say('The cafe ended this link. Open a new one with studio_link.'); process.exit(1); }
  if (!response.ok || !answer) throw new Error(answer?.error?.message ?? `The cafe answered ${response.status}`);
  return answer;
}

let pushed: LinkPush = {}, seen = -1, timer: NodeJS.Timeout | undefined;
async function mirror(project: CafeProject) {
  if (project.revision === seen) return;
  seen = project.revision;
  await mkdir('studio', {recursive: true});
  await writeFile('studio/cafe.json', `${JSON.stringify(project, null, 2)}\n`);
  say(`cafe is at revision ${project.revision}; its copy is in studio/cafe.json`);
}
async function push() {
  const next = await local(), diff = changed(next, pushed);
  if (!diff) return;
  try { await mirror(await send('POST', diff)); pushed = {...pushed, ...diff}; say(`pushed ${Object.keys(diff).join(', ')}`); }
  catch (error) { say(`push failed: ${error instanceof Error ? error.message : error}`); }
}
const soon = () => { clearTimeout(timer); timer = setTimeout(() => void push(), 300); };

// On start the cafe may already hold what the barista changed (a caption fix, new settings): what it has counts as pushed,
// so starting the link never overwrites it; your next save of that file does.
const first = await send('GET'), here = await local();
await mirror(first);
pushed = baseline(here, first);
await push();
for (const target of ['short.json', 'theme.json', 'studio']) { try { watch(target, {recursive: target === 'studio'}, (_, name) => { if (name !== 'cafe.json') soon(); }); } catch { /* the file appears later; the poll below still pushes it */ } }
say(`linked; watching short.json, theme.json and studio/`);
setInterval(() => void send('GET').then(mirror, error => say(`pull failed: ${error instanceof Error ? error.message : error}`)).then(push), poll);
