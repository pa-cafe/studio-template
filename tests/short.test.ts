import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import {z} from 'zod';
import {cueAt, mediaFiles, parseShort, parseTheme, PREVIEW, PREVIEW_MAX_BYTES, previewKbps, repoUrl, splitCaption, subtitleCues, summarize, TEMPLATE_REPO, timeline, toSrt, type Short} from '../src/spec';

const json = (file: string) => JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
const short = (beats: unknown[], extra: Record<string, unknown> = {}): Short => {
  const parsed = parseShort({version: 1, title: 'Test', beats, ...extra});
  if (!parsed.ok) throw new Error(parsed.problems.join('\n'));
  return parsed.value;
};
const a = (id: string, seconds: number, extra: Record<string, unknown> = {}) => ({id, roll: 'A', caption: `${id} line.`, seconds, ...extra});
const b = (id: string, seconds: number) => ({id, roll: 'B', caption: `${id} line.`, seconds, broll: {kind: 'title', text: id}});

describe('short.json', () => {
  it('accepts the files the template ships with', () => {
    expect(parseShort(json('short.json')).ok).toBe(true);
    expect(parseTheme(json('theme.json')).ok).toBe(true);
  });

  it('lists every problem with its path', () => {
    const parsed = parseShort({version: 1, title: 'x', aroll: '../secret.mp4', beats: [
      {id: 'same', roll: 'A', caption: 'hi', seconds: 0},
      {id: 'same', roll: 'B', caption: 'hi', seconds: 2, broll: {kind: 'points', items: []}},
      {id: 'bad id!', roll: 'C', caption: 'hi', seconds: 2},
    ]});
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.problems).toEqual(expect.arrayContaining([
      expect.stringMatching(/^short\.json\.aroll: /),
      expect.stringMatching(/^short\.json\.beats\[0\]\.seconds: /),
      expect.stringMatching(/^short\.json\.beats\[1\]\.broll\.items: /),
      expect.stringMatching(/^short\.json\.beats\[2\]\.roll: /),
    ]));
  });

  it('refuses duplicate beat ids and shorts over three minutes', () => {
    const dup = parseShort({version: 1, title: 'x', beats: [a('one', 2), a('one', 2)]});
    expect(!dup.ok && dup.problems.some((p) => p.includes('"one" is used twice'))).toBe(true);
    const long = parseShort({version: 1, title: 'x', beats: [a('one', 90), a('two', 90), a('three', 1)]});
    expect(!long.ok && long.problems.some((p) => p.includes('181 s'))).toBe(true);
  });

  it('refuses a theme colour that is not #rrggbb', () => {
    const theme = {...json('theme.json'), colors: {...json('theme.json').colors, primary: 'orange'}};
    const parsed = parseTheme(theme);
    expect(!parsed.ok && parsed.problems[0]).toMatch(/^theme\.json\.colors\.primary: /);
  });

  it('names every public file the short reads', () => {
    const value = short([a('a', 2), {id: 'b', roll: 'B', caption: '', seconds: 2, broll: {kind: 'video', src: 'broll/desk.mp4'}}], {aroll: 'aroll.mp4', voice: 'voice.m4a'});
    expect(mediaFiles(value)).toEqual([{file: 'aroll.mp4', field: 'aroll'}, {file: 'voice.m4a', field: 'voice'}, {file: 'broll/desk.mp4', field: 'beats[1].broll.src'}]);
  });
});

describe('timeline', () => {
  it('lays A and B beats end to end and plays the A-roll on from where the last A beat stopped', () => {
    const plan = timeline(short([a('hook', 3), b('point', 4), a('more', 2.5), b('end', 2), a('jump', 1, {from: 0.5})]));
    expect(plan.beats.map((beat) => [beat.id, beat.startFrame, beat.frames, beat.arollFrom])).toEqual([
      ['hook', 0, 90, 0], ['point', 90, 120, null], ['more', 210, 75, 3], ['end', 285, 60, null], ['jump', 345, 30, 0.5],
    ]);
    expect(plan.frames).toBe(375);
    expect(plan.seconds).toBe(12.5);
    expect(plan.arollNeeds).toBe(5.5);
  });

  it('rounds frame edges from the running total so the length is exact', () => {
    const plan = timeline(short([a('one', 1.01), a('two', 1.01), a('three', 1.01)]));
    expect(plan.frames).toBe(Math.round(3.03 * 30));
    expect(plan.beats.reduce((sum, beat) => sum + beat.frames, 0)).toBe(plan.frames);
  });
});

describe('subtitles', () => {
  it('splits a caption at sentence ends but keeps file names and short fragments whole', () => {
    expect(splitCaption('嗨！今天用三十秒，教你做短片。先打開 theme.json。')).toEqual(['嗨！今天用三十秒，教你做短片。', '先打開 theme.json。']);
    expect(splitCaption('Open theme.json first. Then render!')).toEqual(['Open theme.json first.', 'Then render!']);
    expect(splitCaption('')).toEqual([]);
  });

  it('keeps every cue inside its beat and writes them as SRT', () => {
    const value = short([a('hook', 3), {id: 'two', roll: 'B', caption: '第一句話在這裡。第二句話比較長一點。', seconds: 4, broll: {kind: 'title', text: 'x'}}, {...a('quiet', 2), caption: ''}]);
    const plan = timeline(value);
    const cues = subtitleCues(value);
    for (const cue of cues) {
      const beat = plan.beats.find((entry) => entry.id === cue.beatId)!;
      expect(cue.startFrame).toBeGreaterThanOrEqual(beat.startFrame);
      expect(cue.endFrame).toBeLessThanOrEqual(beat.startFrame + beat.frames);
    }
    expect(cues.map((cue) => cue.beatId)).toEqual(['hook', 'two', 'two']);
    expect(cueAt(cues, 95)?.text).toBe('第一句話在這裡。');
    expect(cueAt(cues, 220)).toBeNull();
    expect(toSrt(cues, 30)).toBe('1\n00:00:00,000 --> 00:00:03,000\nhook line.\n\n2\n00:00:03,000 --> 00:00:04,767\n第一句話在這裡。\n\n3\n00:00:04,767 --> 00:00:07,000\n第二句話比較長一點。\n');
  });
});

describe('summary.json', () => {
  // The cafe's studio_stage render output and studio_update storyboard, as the cafe checks them.
  const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
  const commit = z.string().regex(/^[a-f0-9]{7,40}$/);
  const output = z.strictObject({sha256, bytes: z.number().int().positive(), durationSec: z.number().positive().max(3600), templateCommit: commit, scriptRevision: z.number().int().positive()});
  const storyboard = z.array(z.strictObject({id: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,149}$/), roll: z.enum(['A', 'B']), caption: z.string().trim().max(200), seconds: z.number().positive().max(90)})).max(60);
  const template = z.strictObject({repo: z.string().url().max(300), commit});
  const preview = z.strictObject({sha256, bytes: z.number().int().positive().max(10 * 1024 * 1024)});

  const value = short([a('hook', 3), b('point', 4.5)]);
  const summary = summarize({short: value, video: 'short.mp4', subtitles: 'subtitles.srt', sha256: 'a'.repeat(64), bytes: 1234, repo: 'https://github.com/pa-cafe/studio-template', commit: 'abcdef1234567', scriptRevision: 7, preview: {file: 'preview.mp4', sha256: 'b'.repeat(64), bytes: 456789}});

  it('carries what studio_stage and studio_update take, unchanged', () => {
    expect(output.parse(summary.output)).toEqual({sha256: 'a'.repeat(64), bytes: 1234, durationSec: 7.5, templateCommit: 'abcdef1234567', scriptRevision: 7});
    expect(storyboard.parse(summary.storyboard)).toEqual([{id: 'hook', roll: 'A', caption: 'hook line.', seconds: 3}, {id: 'point', roll: 'B', caption: 'point line.', seconds: 4.5}]);
    expect(template.parse(summary.template)).toEqual({repo: 'https://github.com/pa-cafe/studio-template', commit: 'abcdef1234567'});
    expect(preview.parse(summary.preview)).toEqual({sha256: 'b'.repeat(64), bytes: 456789});
  });

  it('describes the file it summarises', () => {
    expect(summary).toMatchObject({version: 1, title: 'Test', video: 'short.mp4', subtitles: 'subtitles.srt', previewFile: 'preview.mp4', width: 1080, height: 1920, fps: 30, frames: 225});
  });

  it('reports the origin as a web URL and never a path on this computer', () => {
    expect(repoUrl('https://github.com/someone/my-short.git')).toBe('https://github.com/someone/my-short');
    expect(repoUrl('git@github.com:someone/my-short.git')).toBe('https://github.com/someone/my-short');
    expect(repoUrl('/home/me/studio-template')).toBe(TEMPLATE_REPO);
    expect(repoUrl('')).toBe(TEMPLATE_REPO);
  });

  it('removes credentials and URL parameters from the serialized summary', () => {
    for (const origin of [
      'https://fake-user:fake-token@github.com/someone/my-short.git',
      'https://fake-token@github.com/someone/my-short.git',
      'https://fake%40user:fake%3Atoken@github.com/someone/my-short.git',
      'git@fake-user@github.com:someone/my-short.git',
      'https://github.com/someone/my-short?token=fake-token#fake-fragment',
    ]) {
      const safe = summarize({short: value, video: 'short.mp4', subtitles: 'subtitles.srt', sha256: 'a'.repeat(64), bytes: 1, repo: repoUrl(origin), commit: 'abcdef1', scriptRevision: null, preview: {file: 'preview.mp4', sha256: 'b'.repeat(64), bytes: 1}});
      expect(safe.template.repo).toBe('https://github.com/someone/my-short');
      for (const serialized of [JSON.stringify(safe, null, 2) + '\n', JSON.stringify(safe)]) {
        expect(serialized).not.toMatch(/fake|%40|%3A/);
      }
    }
    expect(repoUrl('https://[invalid]/repo')).toBe(TEMPLATE_REPO);
    expect(repoUrl(`https://github.com/org/${'é'.repeat(50)}`)).toBe(TEMPLATE_REPO);
  });

  it('leaves scriptRevision null when no A-roll from the cafe says which script it played', () => {
    const local = summarize({short: value, video: 'short.mp4', subtitles: 'subtitles.srt', sha256: 'a'.repeat(64), bytes: 1, repo: 'https://example.com/x', commit: 'abcdef1', scriptRevision: null, preview: {file: 'preview.mp4', sha256: 'b'.repeat(64), bytes: 1}});
    expect(local.output.scriptRevision).toBeNull();
  });
});

describe('preview', () => {
  it('uses the cafe limit for studio_update previews and message attachments', () => {
    expect(PREVIEW_MAX_BYTES).toBe(10 * 1024 * 1024);
    expect(PREVIEW).toMatchObject({width: 720, height: 1280});
  });

  it('picks a bitrate whose video and audio fit under the limit for any length a short may have', () => {
    for (const seconds of [1, 24, 30, 60, 90, 180]) {
      const kbps = previewKbps(seconds)!;
      expect(kbps).toBeGreaterThanOrEqual(PREVIEW.minVideoKbps);
      expect(kbps).toBeLessThanOrEqual(PREVIEW.maxVideoKbps);
      expect((kbps + PREVIEW.audioKbps) * 1000 / 8 * seconds).toBeLessThan(PREVIEW_MAX_BYTES * .9 + 1);
    }
    expect(previewKbps(24)).toBe(PREVIEW.maxVideoKbps);
  });

  it('lowers the bitrate on each retry and gives up when nothing fits', () => {
    expect(previewKbps(180, 1)!).toBeLessThan(previewKbps(180, 0)!);
    expect(previewKbps(180, 10)).toBeNull();
    expect(previewKbps(3600)).toBeNull();
  });
});
