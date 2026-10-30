import {z} from 'zod';

/**
 * Everything about a short that is not drawing: reading short.json and theme.json, laying the beats on a timeline,
 * cutting captions into subtitles and writing summary.json. The composition, the render script and the tests all use it,
 * so the picture, the .srt file and the summary always agree.
 */

export const WIDTH = 1080;
export const HEIGHT = 1920;
/** The frame for the short's aspect: the vertical 1080×1920 the template was made for, or landscape 1920×1080. */
export const frameSize = (short: {aspect?: '9:16' | '16:9'}) => short.aspect === '16:9' ? {width: HEIGHT, height: WIDTH} : {width: WIDTH, height: HEIGHT};

// The cafe's studio storyboard accepts these ids, captions and lengths; staying inside them lets summary.json go back as is.
const beatId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,149}$/, 'Use letters, digits, - and _ (start with a letter or digit).');
const caption = z.string().trim().max(200);
const seconds = z.number().positive().max(90);
/** A file under public/, written the way staticFile() takes it. */
const publicFile = z.string().min(1).regex(/^(?!\/)(?!.*\.\.)[^\\]+$/, 'Give a path inside public/, such as "aroll.mp4" or "broll/desk.jpg".');
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a #rrggbb colour.');

const focus = z.strictObject({at: z.number().min(0), x: z.number().min(0).max(1), y: z.number().min(0).max(1), zoom: z.number().min(1).max(4)});
const tag = z.strictObject({text: z.string().trim().min(1).max(80), kicker: z.string().trim().max(40).optional(), at: z.number().min(0).optional()});

const brollSchema = z.discriminatedUnion('kind', [
  z.strictObject({kind: z.literal('title'), kicker: z.string().trim().max(40).optional(), text: z.string().trim().min(1).max(80)}),
  z.strictObject({kind: z.literal('points'), title: z.string().trim().max(60).optional(), items: z.array(z.string().trim().min(1).max(60)).min(1).max(5)}),
  z.strictObject({kind: z.literal('image'), src: publicFile, aspect: z.number().positive().optional(), focus: z.array(focus).max(12).optional(), tags: z.array(tag).max(4).optional()}),
  z.strictObject({kind: z.literal('video'), src: publicFile, aspect: z.number().positive().optional(), trimBefore: z.number().min(0).optional(), playbackRate: z.number().min(.25).max(4).optional(), focus: z.array(focus).max(12).optional(), tags: z.array(tag).max(4).optional()}),
]);

const beatSchema = z.discriminatedUnion('roll', [
  z.strictObject({id: beatId, roll: z.literal('A'), caption, seconds, from: z.number().min(0).optional()}),
  z.strictObject({id: beatId, roll: z.literal('B'), caption, seconds, broll: brollSchema}),
]);

const shortSchema = z.strictObject({
  version: z.literal(1),
  title: z.string().trim().min(1).max(100),
  fps: z.number().int().min(24).max(60).default(30),
  aroll: publicFile.optional(),
  voice: publicFile.optional(),
  aspect: z.enum(['9:16', '16:9']).default('9:16'),
  scriptRevision: z.number().int().positive().optional(),
  beats: z.array(beatSchema).min(1).max(60),
}).superRefine((short, ctx) => {
  const seen = new Set<string>();
  short.beats.forEach((beat, index) => {
    if (seen.has(beat.id)) ctx.addIssue({code: 'custom', path: ['beats', index, 'id'], message: `Beat id "${beat.id}" is used twice.`});
    seen.add(beat.id);
  });
  const total = short.beats.reduce((sum, beat) => sum + beat.seconds, 0);
  if (total > 180) ctx.addIssue({code: 'custom', path: ['beats'], message: `The beats add up to ${total} s; a short ends by 180 s.`});
});

const themeSchema = z.strictObject({
  channel: z.strictObject({name: z.string().trim().min(1).max(40), tag: z.string().trim().max(30).optional()}),
  colors: z.strictObject({primary: hex, background: hex, surface: hex, text: hex, onPrimary: hex, caption: hex, onCaption: hex}),
  font: z.string().min(1).max(200),
  radius: z.number().min(0).max(80),
});

export type Short = z.infer<typeof shortSchema>;
export type Beat = Short['beats'][number];
export type BRollSpec = z.infer<typeof brollSchema>;
export type Focus = z.infer<typeof focus>;
export type Tag = z.infer<typeof tag>;
export type Theme = z.infer<typeof themeSchema>;

export type Parsed<T> = {ok: true; value: T} | {ok: false; problems: string[]};

function parse<T>(schema: z.ZodType<T>, raw: unknown, file: string): Parsed<T> {
  const result = schema.safeParse(raw);
  if (result.success) return {ok: true, value: result.data};
  return {ok: false, problems: result.error.issues.map((issue) => `${file}${issue.path.map((part) => typeof part === 'number' ? `[${part}]` : `.${String(part)}`).join('')}: ${issue.message}`)};
}

/** Checks short.json and lists every problem with its path, so one edit can fix them all. */
export const parseShort = (raw: unknown): Parsed<Short> => parse(shortSchema, raw, 'short.json');
export const parseTheme = (raw: unknown): Parsed<Theme> => parse(themeSchema, raw, 'theme.json');

export type TimedBeat = Beat & {index: number; startFrame: number; frames: number; startSec: number; endSec: number; arollFrom: number | null};

/**
 * Lays the beats end to end. Frame edges are rounded from the running total in seconds, so the short is exactly
 * round(total × fps) frames long however the beats split it. An A beat plays the A-roll from `from`, or from where
 * the previous A beat stopped.
 */
export function timeline(short: Short): {beats: TimedBeat[]; frames: number; seconds: number; arollNeeds: number} {
  let at = 0, aroll = 0, arollNeeds = 0;
  const beats = short.beats.map((beat, index): TimedBeat => {
    const startFrame = Math.round(at * short.fps), endFrame = Math.round((at + beat.seconds) * short.fps);
    let arollFrom: number | null = null;
    if (beat.roll === 'A') {
      arollFrom = beat.from ?? aroll;
      aroll = arollFrom + beat.seconds;
      arollNeeds = Math.max(arollNeeds, aroll);
    }
    const timed = {...beat, index, startFrame, frames: endFrame - startFrame, startSec: startFrame / short.fps, endSec: endFrame / short.fps, arollFrom};
    at += beat.seconds;
    return timed;
  });
  const frames = Math.round(at * short.fps);
  return {beats, frames, seconds: frames / short.fps, arollNeeds};
}

/** Every file under public/ the short reads. */
export function mediaFiles(short: Short): {file: string; field: string}[] {
  const files: {file: string; field: string}[] = [];
  if (short.aroll) files.push({file: short.aroll, field: 'aroll'});
  if (short.voice) files.push({file: short.voice, field: 'voice'});
  short.beats.forEach((beat, index) => {
    if (beat.roll === 'B' && (beat.broll.kind === 'image' || beat.broll.kind === 'video')) files.push({file: beat.broll.src, field: `beats[${index}].broll.src`});
  });
  return files;
}

export type Cue = {beatId: string; startFrame: number; endFrame: number; text: string};

/**
 * A beat's caption shown as one or more subtitles: split after sentence punctuation, each part on screen for a share
 * of the beat proportional to its length. Every cue starts and ends inside its beat.
 */
export function subtitleCues(short: Short): Cue[] {
  const cues: Cue[] = [];
  for (const beat of timeline(short).beats) {
    const parts = splitCaption(beat.caption);
    const weight = parts.reduce((sum, part) => sum + part.length, 0);
    let used = 0;
    for (const part of parts) {
      const startFrame = beat.startFrame + Math.round(beat.frames * used / weight);
      used += part.length;
      const endFrame = beat.startFrame + Math.round(beat.frames * used / weight);
      if (endFrame > startFrame) cues.push({beatId: beat.id, startFrame, endFrame, text: part});
    }
  }
  return cues;
}

export function splitCaption(text: string): string[] {
  // Full-width 。！？ always end a sentence; ASCII . ! ? only before a space or the end, so "theme.json" stays whole.
  const parts = text.trim().split(/(?<=[。！？])|(?<=[.!?])\s+/).map((part) => part.trim()).filter(Boolean);
  const short = (part: string) => part.replace(/[。！？.!?\s]/g, '').length < 4;
  // A fragment of a few characters reads badly alone; it joins its neighbour.
  const merged: string[] = [];
  for (const part of parts) {
    const last = merged.length - 1;
    if (last >= 0 && (short(part) || short(merged[last]))) merged[last] += (/[.!?]$/.test(merged[last]) ? ' ' : '') + part;
    else merged.push(part);
  }
  return merged;
}

/** The subtitle on screen at `frame`, or null between captions. */
export function cueAt(cues: Cue[], frame: number): Cue | null {
  return cues.find((cue) => frame >= cue.startFrame && frame < cue.endFrame) ?? null;
}

const stamp = (frame: number, fps: number) => {
  const ms = Math.round(frame * 1000 / fps);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
};

export function toSrt(cues: Cue[], fps: number): string {
  return cues.map((cue, i) => `${i + 1}\n${stamp(cue.startFrame, fps)} --> ${stamp(cue.endFrame, fps)}\n${cue.text}\n`).join('\n');
}

/** Where the template lives; a clone without a web origin reports this. */
export const TEMPLATE_REPO = 'https://github.com/pa-cafe/studio-template';

/**
 * The clone's origin as a web URL for summary.json. SSH remotes become https; a local path or anything else becomes
 * TEMPLATE_REPO, so no path on this computer leaves it and the cafe always gets a URL.
 */
export function repoUrl(origin: string): string {
  const ssh = origin.trim().match(/^git@([^:]+):(.+?)(?:\.git)?$/);
  const url = ssh ? `https://${ssh[1]}/${ssh[2]}` : origin.trim().replace(/\.git$/, '');
  return /^https:\/\/[^/\s]+\/[^\s]+$/.test(url) && url.length <= 300 ? url : TEMPLATE_REPO;
}

/**
 * The largest preview the cafe keeps: studio_update's preview.bytes and a message attachment both stop at 10 MiB
 * (PREVIEW_MAX_BYTES and ATTACHMENT_MAX_BYTES in the cafe).
 */
export const PREVIEW_MAX_BYTES = 10 * 1024 * 1024;
export const PREVIEW = {width: 720, height: 1280, crf: 26, audioKbps: 96, maxVideoKbps: 2500, minVideoKbps: 150};

/**
 * Video bitrate cap for the preview's `attempt`-th encode (0 first): what fits 90% of the limit over the short's length,
 * at most maxVideoKbps, three quarters of that on each retry. Null when even the floor would not fit.
 */
export function previewKbps(durationSec: number, attempt = 0): number | null {
  const fits = PREVIEW_MAX_BYTES * .9 * 8 / durationSec / 1000 - PREVIEW.audioKbps;
  const kbps = Math.floor(Math.min(PREVIEW.maxVideoKbps, fits) * .75 ** attempt);
  return kbps >= PREVIEW.minVideoKbps ? kbps : null;
}

export type Summary = {
  version: 1;
  title: string;
  video: string;
  subtitles: string;
  /** A smaller copy of the video for the cafe: attach it to a message and pass `preview` to studio_update. */
  previewFile: string;
  width: number;
  height: number;
  fps: number;
  frames: number;
  /** The `output` of studio_stage { stage: 'render', action: 'finish' }. */
  output: {sha256: string; bytes: number; durationSec: number; templateCommit: string; scriptRevision: number | null};
  /** The `template` and `storyboard` of studio_update. */
  template: {repo: string; commit: string};
  storyboard: {id: string; roll: 'A' | 'B'; caption: string; seconds: number}[];
  /** The `preview` of studio_update. */
  preview: {sha256: string; bytes: number};
};

export function summarize(input: {short: Short; video: string; subtitles: string; sha256: string; bytes: number; repo: string; commit: string; scriptRevision: number | null; preview: {file: string; sha256: string; bytes: number}}): Summary {
  const {short} = input;
  const plan = timeline(short);
  return {
    version: 1,
    title: short.title,
    video: input.video,
    subtitles: input.subtitles,
    previewFile: input.preview.file,
    width: frameSize(input.short).width,
    height: frameSize(input.short).height,
    fps: short.fps,
    frames: plan.frames,
    output: {sha256: input.sha256, bytes: input.bytes, durationSec: plan.seconds, templateCommit: input.commit, scriptRevision: input.scriptRevision},
    template: {repo: input.repo, commit: input.commit},
    storyboard: plan.beats.map((beat) => ({id: beat.id, roll: beat.roll, caption: beat.caption, seconds: beat.seconds})),
    preview: {sha256: input.preview.sha256, bytes: input.preview.bytes},
  };
}
