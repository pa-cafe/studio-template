import {describe, expect, it} from 'vitest';
import {frameSize, parseShort, summarize} from '../src/spec';

describe('aspect', () => {
  it('renders a vertical short unless short.json asks for landscape, and says so in summary.json', () => {
    const parsed = parseShort({version: 1, title: 'T', aspect: '16:9', beats: [{id: 'hook', roll: 'A', caption: 'Hi', seconds: 2}]});
    if (!parsed.ok) throw new Error(parsed.problems.join('\n'));
    expect(frameSize(parsed.value)).toEqual({width: 1920, height: 1080});
    expect(frameSize({})).toEqual({width: 1080, height: 1920});
    const summary = summarize({short: parsed.value, video: 'short.mp4', subtitles: 'subtitles.srt', sha256: 'a'.repeat(64), bytes: 1, repo: 'https://github.com/pa-cafe/studio-template', commit: 'abcdef1', scriptRevision: 1, preview: {file: 'preview.mp4', sha256: 'b'.repeat(64), bytes: 1}});
    expect([summary.width, summary.height]).toEqual([1920, 1080]);
    expect(parseShort({version: 1, title: 'T', aspect: '4:3', beats: [{id: 'a', roll: 'A', caption: '', seconds: 1}]}).ok).toBe(false);
  });
});
