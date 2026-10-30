import type {timeline} from './spec';

/** What the narration says and when: each beat's caption, from the moment the beat starts. Empty captions stay silent. */
export function voiceLines(plan: ReturnType<typeof timeline>): {id: string; text: string; at: number; until: number}[] {
  return plan.beats.filter(beat => beat.caption.trim()).map(beat => ({id: beat.id, text: beat.caption.trim(), at: beat.startSec, until: beat.endSec}));
}

/** The ffmpeg filter that lays each spoken line at its moment and mixes them into one track as long as the short. */
export function voiceFilter(lines: readonly {at: number}[], seconds: number): string {
  const placed = lines.map((line, index) => `[${index}:a]adelay=${Math.round(line.at * 1000)}:all=1[v${index}]`);
  return `${placed.join(';')};${lines.map((_, index) => `[v${index}]`).join('')}amix=inputs=${lines.length}:normalize=0,apad,atrim=0:${seconds}[out]`;
}

/** A voice that reads the captions' language: macOS has Meijia for Chinese and Kyoko for Japanese; otherwise the system default. */
export function sayVoice(text: string, installed: string): string | null {
  const has = (name: string) => new RegExp(`^${name}\\s`, 'm').test(installed);
  if (/[぀-ヿ]/.test(text) && has('Kyoko')) return 'Kyoko';
  if (/[一-鿿]/.test(text)) return ['Meijia', 'Tingting', 'Sinji'].find(has) ?? null;
  if (/[가-힯]/.test(text) && has('Yuna')) return 'Yuna';
  return null;
}
