import type {Short} from './spec';

/**
 * What `npm run studio:link` sends to the cafe and how it reads the answer. The script, storyboard and style it pushes are
 * the fields studio_script and studio_update take; the cafe answers with the project as it has it.
 */
export interface LinkPush {script?: unknown; storyboard?: {id: string; roll: 'A' | 'B'; caption: string; seconds: number}[]; style?: string}
export interface CafeProject {revision: number; expiresAt: number; script: unknown; storyboard: LinkPush['storyboard']; style: string; set: unknown; host: string | null; stages: Record<string, {status: string}>}

/** The storyboard the cafe keeps for a short: each beat's id, roll, caption and length, nothing about drawing it. */
export const storyboardOf = (short: Short): NonNullable<LinkPush['storyboard']> => short.beats.map(({id, roll, caption, seconds}) => ({id, roll, caption, seconds}));

/** Only what changed since the last push, so saving one file does not resend the others. */
export function changed(next: LinkPush, last: LinkPush): LinkPush | null {
  const out: LinkPush = {};
  for (const key of ['script', 'storyboard', 'style'] as const) if (next[key] !== undefined && JSON.stringify(next[key]) !== JSON.stringify(last[key])) Object.assign(out, {[key]: next[key]});
  return Object.keys(out).length ? out : null;
}

/** Checks a studio_link url before anything is sent: the cafe gives https urls ending in a 48-hex token. Local verification runs on http://127.0.0.1. */
export function linkUrl(raw: string | undefined): URL {
  const url = (() => { try { return new URL(raw ?? ''); } catch { return null; } })();
  if (!url || !/\/api\/houses\/[a-z0-9-]{1,48}\/studio-link\/[a-f0-9]{48}$/.test(url.pathname) || !(url.protocol === 'https:' || url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname))) {
    throw new Error('Pass the url that studio_link returned: npm run studio:link -- --url <url>');
  }
  return url;
}
