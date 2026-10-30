import type {Short, Theme, timeline} from './spec';

/**
 * What `npm run studio:link` sends to the cafe and how it reads the answer. The script, storyboard and style it pushes are
 * the fields studio_script and studio_update take; the cafe answers with the project as it has it.
 */
export interface CafeSettings {channel: {name: string; tag?: string}; colors?: {primary?: string; background?: string; text?: string}; aspect: '9:16' | '16:9'}
export interface ComponentClip {id: string; name: string; title: string; seconds: number; file: {url: string; name: string; type: 'video/mp4'; size: number}}
export interface LinkPush {script?: unknown; storyboard?: {id: string; roll: 'A' | 'B'; caption: string; seconds: number; component?: {name: string; params: Record<string, unknown>}}[]; style?: string; settings?: CafeSettings; components?: ComponentClip[]; voice?: {seconds: number; file: {url: string; name: string; type: string; size: number}}}
export interface CafeProject {revision: number; expiresAt: number; script: unknown; storyboard: LinkPush['storyboard']; style: string; settings: CafeSettings | null; components: ComponentClip[]; voice: LinkPush['voice'] | null; marks: {id: string; number: number; note: string}[]; set: unknown; host: string | null; stages: Record<string, {status: string}>}

/** The storyboard the cafe keeps for a short: each beat's id, roll, caption and length, nothing about drawing it. */
export const storyboardOf = (short: Short): NonNullable<LinkPush['storyboard']> => short.beats.map(beat => ({id: beat.id, roll: beat.roll, caption: beat.caption, seconds: beat.seconds, ...(beat.roll === 'B' ? {component: componentOf(beat.broll)} : {})}));
/** A B beat's B-roll as the cafe's template component: its kind is the component, the rest are its parameters (files by name only). */
function componentOf(broll: Extract<Short['beats'][number], {roll: 'B'}>['broll']) {
  const {kind, ...rest} = broll, params: Record<string, string | number | boolean | string[]> = {};
  for (const [key, value] of Object.entries(rest)) if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || Array.isArray(value) && value.every(item => typeof item === 'string')) params[key] = value as string;
  return {name: kind, params};
}
/** The template settings the cafe keeps, read from theme.json: channel name and tag and three of its colours. */
export const settingsOf = (theme: Theme): CafeSettings => ({channel: {name: theme.channel.name, ...(theme.channel.tag ? {tag: theme.channel.tag} : {})}, colors: {primary: theme.colors.primary, background: theme.colors.background, text: theme.colors.text}, aspect: '9:16'});
/** Each B beat as a component preview: its frames in the short, so it renders exactly as it plays there. */
export function componentClips(plan: ReturnType<typeof timeline>) {
  return plan.beats.flatMap(beat => beat.roll === 'B' ? [{id: beat.id, name: beat.broll.kind, title: beat.caption.slice(0, 80) || beat.broll.kind, seconds: Math.round((beat.endSec - beat.startSec) * 100) / 100, frames: [beat.startFrame, beat.startFrame + beat.frames - 1] as [number, number]}] : []);
}

/** Only what changed since the last push, so saving one file does not resend the others. */
export function changed(next: LinkPush, last: LinkPush): LinkPush | null {
  const out: LinkPush = {};
  for (const key of ['script', 'storyboard', 'style', 'settings', 'components', 'voice'] as const) if (next[key] !== undefined && JSON.stringify(next[key]) !== JSON.stringify(last[key])) Object.assign(out, {[key]: next[key]});
  return Object.keys(out).length ? out : null;
}

/** What counts as already pushed when the link starts: every field the cafe already has, so starting never overwrites the barista's changes. */
export function baseline(local: LinkPush, cafe: Pick<CafeProject, 'script' | 'storyboard' | 'style' | 'settings' | 'components'> & Partial<Pick<CafeProject, 'voice'>>): LinkPush {
  const has = {script: cafe.script != null, storyboard: Boolean(cafe.storyboard?.length), style: Boolean(cafe.style), settings: cafe.settings != null, components: Boolean(cafe.components?.length), voice: cafe.voice != null};
  return Object.fromEntries(Object.entries(local).filter(([key]) => has[key as keyof typeof has])) as LinkPush;
}

/** Checks a studio_link url before anything is sent: the cafe gives https urls ending in a 48-hex token. Local verification runs on http://127.0.0.1. */
export function linkUrl(raw: string | undefined): URL {
  const url = (() => { try { return new URL(raw ?? ''); } catch { return null; } })();
  if (!url || !/\/api\/houses\/[a-z0-9-]{1,48}\/studio-link\/[a-f0-9]{48}$/.test(url.pathname) || !(url.protocol === 'https:' || url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname))) {
    throw new Error('Pass the url that studio_link returned: npm run studio:link -- --url <url>');
  }
  return url;
}
