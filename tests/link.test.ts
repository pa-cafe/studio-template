import {spawn} from 'node:child_process';
import {mkdtemp, readFile, writeFile, mkdir} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, expect, it} from 'vitest';
import {baseline, changed, componentClips, linkUrl, settingsOf, storyboardOf} from '../src/link';
import {parseShort, parseTheme, timeline} from '../src/spec';
import {readFileSync} from 'node:fs';

const token = 'a'.repeat(48);

describe('studio:link', () => {
  it('keeps only the storyboard fields the cafe stores, and sends only what changed', () => {
    const parsed = parseShort({version: 1, title: 'T', beats: [{id: 'hook', roll: 'A', caption: 'Hi', seconds: 4}, {id: 'b', roll: 'B', caption: 'Bean', seconds: 2, broll: {kind: 'title', text: 'Bean'}}]});
    if (!parsed.ok) throw new Error('fixture');
    const storyboard = storyboardOf(parsed.value);
    expect(storyboard).toEqual([{id: 'hook', roll: 'A', caption: 'Hi', seconds: 4}, {id: 'b', roll: 'B', caption: 'Bean', seconds: 2, component: {name: 'title', params: {text: 'Bean'}}}]);
    expect(changed({storyboard, style: 'a'}, {})).toEqual({storyboard, style: 'a'});
    expect(changed({storyboard, style: 'a'}, {storyboard, style: 'a'})).toBeNull();
    expect(changed({storyboard, style: 'b'}, {storyboard, style: 'a'})).toEqual({style: 'b'});
    expect(baseline({storyboard, style: 'a'}, {script: null, storyboard: [], style: 'cafe', settings: null, components: []})).toEqual({style: 'a'});
  });

  it('reads the cafe\'s template settings from theme.json and plans one preview clip per B beat', () => {
    const theme = parseTheme(JSON.parse(readFileSync(new URL('../theme.json', import.meta.url), 'utf8')));
    if (!theme.ok) throw new Error('fixture');
    expect(settingsOf(theme.value)).toEqual({channel: {name: 'My Channel', tag: 'Shorts'}, colors: {primary: '#e0703a', background: '#f5efe6', text: '#2b211b'}, aspect: '9:16'});
    const short = parseShort({version: 1, title: 'T', beats: [{id: 'hook', roll: 'A', caption: 'Hi', seconds: 4}, {id: 'list', roll: 'B', caption: 'Three tips', seconds: 3, broll: {kind: 'points', items: ['a']}}]});
    if (!short.ok) throw new Error('fixture');
    expect(componentClips(timeline(short.value))).toEqual([{id: 'list', name: 'points', title: 'Three tips', seconds: 3, frames: [120, 209]}]);
  });

  it('takes only a studio_link url', () => {
    expect(linkUrl(`https://pacafe.dnplus.dev/api/houses/home-1/studio-link/${token}`).hostname).toBe('pacafe.dnplus.dev');
    expect(linkUrl(`http://127.0.0.1:8787/api/houses/home/studio-link/${token}`).port).toBe('8787');
    for (const bad of [undefined, 'nope', `http://example.com/api/houses/home/studio-link/${token}`, 'https://pacafe.dnplus.dev/api/houses/home/studio-link/short']) expect(() => linkUrl(bad)).toThrow(/studio_link/);
  });

  it('pulls the cafe\'s copy and pushes the storyboard and script when they are saved', async () => {
    const pushes: unknown[] = []; let revision = 3;
    const server = createServer((request, response) => {
      let body = '';
      request.on('data', chunk => { body += chunk; });
      request.on('end', () => {
        if (request.method === 'POST') { pushes.push(JSON.parse(body)); revision++; }
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify({revision, expiresAt: 0, script: null, storyboard: [], style: '', set: null, host: null, stages: {}}));
      });
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as {port: number}).port, dir = await mkdtemp(join(tmpdir(), 'studio-link-'));
    await writeFile(join(dir, 'short.json'), JSON.stringify({version: 1, title: 'T', beats: [{id: 'hook', roll: 'A', caption: 'Hi', seconds: 4}]}));
    const child = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', join(import.meta.dirname, '../scripts/studio-link.mts'), '--url', `http://127.0.0.1:${port}/api/houses/home/studio-link/${token}`, '--poll', '500'], {cwd: dir, stdio: 'pipe'});
    try {
      const until = async (check: () => boolean) => { for (let i = 0; i < 80 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 100)); };
      await until(() => pushes.length >= 1);
      expect(pushes[0]).toEqual({storyboard: [{id: 'hook', roll: 'A', caption: 'Hi', seconds: 4}]});
      await mkdir(join(dir, 'studio'), {recursive: true});
      await writeFile(join(dir, 'studio/script.json'), JSON.stringify({version: 1, spot: 'studio-laptop'}));
      await until(() => pushes.length >= 2);
      expect(pushes[1]).toEqual({script: {version: 1, spot: 'studio-laptop'}});
      await new Promise(resolve => setTimeout(resolve, 1500));
      expect(pushes).toHaveLength(2);
      expect(JSON.parse(await readFile(join(dir, 'studio/cafe.json'), 'utf8')).revision).toBe(5);
    } finally { child.kill(); server.close(); }
  }, 20000);
});
