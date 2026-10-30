import {describe, expect, it} from 'vitest';
import {parseShort, timeline} from '../src/spec';
import {sayVoice, voiceFilter, voiceLines} from '../src/voice';

describe('npm run voice', () => {
  it('reads each caption from the moment its beat starts, and mixes them into a track as long as the short', () => {
    const short = parseShort({version: 1, title: 'T', beats: [{id: 'hook', roll: 'A', caption: '大家好', seconds: 2.5}, {id: 'gap', roll: 'A', caption: '', seconds: 1}, {id: 'tip', roll: 'B', caption: '挑對豆子', seconds: 3, broll: {kind: 'title', text: 'Beans'}}]});
    if (!short.ok) throw new Error('fixture');
    const lines = voiceLines(timeline(short.value));
    expect(lines).toEqual([{id: 'hook', text: '大家好', at: 0, until: 2.5}, {id: 'tip', text: '挑對豆子', at: 3.5, until: 6.5}]);
    expect(voiceFilter(lines, 6.5)).toBe('[0:a]adelay=0:all=1[v0];[1:a]adelay=3500:all=1[v1];[v0][v1]amix=inputs=2:normalize=0,apad,atrim=0:6.5[out]');
  });

  it('picks a macOS voice for the captions\' language when one is installed', () => {
    const installed = 'Alex                en_US    # Hi\nMeijia              zh_TW    # 你好\nKyoko               ja_JP    # こんにちは\n';
    expect(sayVoice('大家好', installed)).toBe('Meijia');
    expect(sayVoice('こんにちは', installed)).toBe('Kyoko');
    expect(sayVoice('Hello', installed)).toBeNull();
    expect(sayVoice('大家好', 'Alex en_US # Hi\n')).toBeNull();
  });
});
