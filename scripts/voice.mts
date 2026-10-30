// npm run voice: reads every caption of short.json aloud at the moment its beat starts and writes public/voice.m4a, as long
// as the short. It uses the computer's own text-to-speech: `say` on macOS, `espeak-ng` elsewhere. Prefer the barista's own
// voice? Record it as public/voice.m4a instead and skip this. Either way, set "voice": "voice.m4a" in short.json.
// Prints {file, seconds, bytes, sha256} as the last line on stdout.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp, readFile, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {RenderInternals} from '@remotion/renderer';
import {parseShort, timeline} from '../src/spec.ts';
import {sayVoice, voiceFilter, voiceLines} from '../src/voice.ts';

const args = process.argv.slice(2), voiceArg = args.includes('--voice') ? args[args.indexOf('--voice') + 1] : null;
const has = (bin: string) => { try { execFileSync('which', [bin], {stdio: 'ignore'}); return true; } catch { return false; } };
const engine = has('say') ? 'say' : has('espeak-ng') ? 'espeak-ng' : null;
if (!engine) { console.error('No text-to-speech on this computer (say or espeak-ng). Record the narration as public/voice.m4a instead.'); process.exit(1); }

const parsed = parseShort(JSON.parse(await readFile(resolve('short.json'), 'utf8')));
if (!parsed.ok) { console.error(`Nothing was spoken:\n  ${parsed.problems.join('\n  ')}`); process.exit(1); }
const plan = timeline(parsed.value), lines = voiceLines(plan);
if (!lines.length) { console.error('short.json has no captions to read.'); process.exit(1); }

const dir = await mkdtemp(join(tmpdir(), 'voice-')), out = resolve('public/voice.m4a');
try {
  const installed = engine === 'say' ? execFileSync('say', ['-v', '?']).toString() : '';
  const voice = voiceArg ?? (engine === 'say' ? sayVoice(lines.map(line => line.text).join(''), installed) : null);
  const files = lines.map((line, index) => {
    // WAV, since the ffmpeg that ships with Remotion reads no AIFF.
    const file = join(dir, `${index}.wav`);
    if (engine === 'say') execFileSync('say', [...(voice ? ['-v', voice] : []), '--file-format=WAVE', '--data-format=LEI16@22050', '-o', file, line.text]);
    else execFileSync('espeak-ng', [...(voice ? ['-v', voice] : []), '-w', file, line.text]);
    return file;
  });
  await RenderInternals.callFf({
    bin: 'ffmpeg', indent: false, logLevel: 'error', binariesDirectory: null, cancelSignal: undefined,
    args: ['-y', '-loglevel', 'error', ...files.flatMap(file => ['-i', file]), '-filter_complex', voiceFilter(lines, plan.seconds), '-map', '[out]', '-c:a', 'aac', '-b:a', '96k', '-map_metadata', '-1', '-f', 'mp4', out],
  });
  const bytes = await readFile(out);
  console.error(`Wrote public/voice.m4a: ${lines.length} lines${voice ? ` in ${voice}` : ''}, ${plan.seconds} s. Set "voice": "voice.m4a" in short.json.`);
  console.log(JSON.stringify({file: 'voice.m4a', seconds: plan.seconds, bytes: (await stat(out)).size, sha256: createHash('sha256').update(bytes).digest('hex')}));
} finally { await rm(dir, {recursive: true, force: true}); }
