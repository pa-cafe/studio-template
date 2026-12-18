import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { render } from './render.js';
import { writeFileSync, mkdirSync, copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { room } from './server.js';
import { brandFor, work } from './worker.js';
import { coverArtifacts, packagingJob } from './contract.js';
import puppeteer from 'puppeteer-core';

const input = JSON.parse(readFileSync('examples/starter/brief.json'));
test('room and renderer exchange previews, reject stale revisions and isolate the writing brief', async (t) => {
  const dir = mkdtempSync(tmpdir() + '/packaging-');
  const { ref } = brandFor('examples/starter');
  const job = packagingJob(input, ref);
  assert.deepEqual(Object.keys(job.brandAssets), ['id', 'revision']);
  assert.ok(!JSON.stringify(job).includes('templates/') && !JSON.stringify(job).includes('host.png'));
  assert.throws(() => room(() => ({ ...job, brandAssets: { ...ref, id: 'other' } }), dir), /Invalid job revision/);
  const series = {
    related: [{ id: 'example1234', title: '前作', matched: ['重新取景'] }],
    playlist: '剪輯',
    review: [{ id: 'example1234', title: '前作' }],
    duplicates: [],
    checkedAt: '2026-12-18',
  };
  const server = room(() => job, dir, () => series).listen(0, '127.0.0.1');
  t.after(() => {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  const put = (route, data, rev = '') =>
    fetch(url + route, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'if-match': rev },
      body: JSON.stringify(data),
    });
  const result = async () => (await fetch(url + '/result')).json();
  const other = room(() => packagingJob(input, { ...ref, revision: '0'.repeat(64) }), dir).listen(0, '127.0.0.1');
  await once(other, 'listening');
  t.after(() => other.close());
  await assert.rejects(
    work('http://127.0.0.1:' + other.address().port, 'examples/starter', dir),
    /Brand assets mismatch/,
  );
  await work(url, 'examples/starter', dir);
  const { revision, jobId, proposals } = await result();
  assert.equal(proposals.length, 3);
  assert.ok(!JSON.stringify(proposals).includes('assets/'));
  const artifacts = coverArtifacts(proposals, { A: 'a'.repeat(48), B: 'b'.repeat(48), C: 'c'.repeat(48) });
  assert.equal(artifacts[1].kind, 'cover');
  assert.throws(() => coverArtifacts(proposals, {}));
  assert.equal((await put('/report', { jobId, proposals, source: '/raw/file' })).status, 400);
  assert.equal((await put('/report', { jobId: '0'.repeat(64), proposals })).status, 409);
  assert.equal(
    (await put('/report', { jobId, proposals: [proposals[0], proposals[0], proposals[2]] })).status,
    400,
  );
  const browser = await puppeteer.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  );
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewport({ width: 1440, height: 970 });
  await page.goto(url);
  await page.waitForSelector('#C img', { timeout: 5000 });
  await page.evaluate(() =>
    Promise.all(Array.from(document.images, (img) => (img.src ? img.decode() : null))),
  );
  assert.equal(
    await page.$$eval('article img', (imgs) =>
      imgs.every((i) => i.naturalWidth === 1280 && i.naturalHeight === 720),
    ),
    true,
  );
  if (process.env.PROOF) await page.screenshot({ path: process.env.PROOF, fullPage: true });
  await page.click('#show-list');
  assert.equal(await page.$eval('#changes a', (el) => el.textContent), '前作');
  await page.click('#scale');
  assert.equal(await page.$eval('#A img', (i) => i.clientWidth), 320);
  const requests = [];
  const record = (req) => {
    if (req.url().startsWith('http')) requests.push(req.url());
  };
  page.on('request', record);
  await (await page.$('#files')).uploadFile(dir + '/A.jpg', dir + '/B.jpg');
  await page.waitForSelector('#history img:nth-child(2)');
  await page.$$eval('#history img', (imgs) => Promise.all(imgs.map((img) => img.decode())));
  assert.equal(await page.$eval('#history img', (i) => i.clientWidth), 320);
  await page.click('#clear');
  assert.equal(await page.$eval('#reference', (el) => el.hidden), true);
  page.off('request', record);
  assert.deepEqual(requests, []);
  await page.click('#B img');
  await page.waitForSelector('dialog[open]');
  await page.keyboard.press('Escape');
  await page.click('#all');
  assert.equal((await page.$$('details[open]')).length, 3);
  await page.click('#B button');
  await page.waitForSelector('#B.selected', { timeout: 3000 });
  const handoff = await page.$eval('#download', (a) => JSON.parse(decodeURIComponent(a.href.split(',')[1])));
  assert.equal(handoff.pitch.id, 'B');
  for (const key of ['subject', 'goal', 'action']) assert.equal(handoff.brief[key], input[key]);
  assert.equal(handoff.pitch.angle, proposals[1].angle);
  assert.ok(await page.$eval('#status', (el, goal) => el.textContent.includes(goal), input.goal));
  assert.equal(handoff.pitch.tradeoff, undefined);
  assert.deepEqual(handoff.relatedCandidates, series.related);
  assert.equal(await page.$eval('#related a', (el) => el.href), 'https://youtu.be/example1234');
  assert.deepEqual(handoff.brandAssets, ref);
  assert.ok(
    !JSON.stringify(handoff).includes(proposals[0].title) &&
      !handoff.pitch.thumbnail &&
      !handoff.brief.recommended,
  );
  await work(url, 'examples/starter', dir);
  assert.equal((await result()).revision, revision);
  assert.equal((await result()).selected, 'B');
  await page.setViewport({ width: 390, height: 844, isMobile: true });
  await page.reload();
  await page.waitForSelector('#B.selected', { timeout: 3000 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  proposals[0].title += '！';
  assert.equal((await put('/report', { jobId, proposals })).status, 409);
  assert.equal((await put('/report', { jobId, proposals }, revision)).status, 200);
  assert.equal((await result()).selected, null);
  assert.equal((await put('/choice', { id: 'B', revision })).status, 409);
  assert.deepEqual(errors, []);
});

test('a new episode can supply its own single-line composition and must keep the text visible', async (t) => {
  const dir = mkdtempSync(tmpdir() + '/editorial-');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(dir + '/assets');
  copyFileSync('examples/starter/assets/window.png', dir + '/assets/window.png');
  writeFileSync(dir + '/cover.css', '.editorial #words {left:110px;top:270px;font-size:90px}');
  const draw = (layout, line) =>
    render(
      dir,
      [{ id: 'A', art: { layout, asset: 'window.png', label: '小屋', lines: [line] } }],
      dir,
      brandFor('examples/starter'),
    );
  assert.ok((await draw('editorial', '還記得嗎？'))[0].thumbnail);
  await assert.rejects(draw('missing', '還記得嗎？'), /Missing composition/);
  await assert.rejects(draw('editorial', '跑出畫面'.repeat(10)), /Text outside frame/);
});

test('a running comparison page cannot put an old choice back after an independent render', async (t) => {
  const dir = mkdtempSync(tmpdir() + '/packaging-');
  const job = packagingJob(input, brandFor('examples/starter').ref);
  const file = dir + '/' + job.jobId + '.json';
  const save = (revision) => writeFileSync(file, JSON.stringify({ revision, selected: null }));
  const old = 'a'.repeat(64);
  const next = 'b'.repeat(64);
  save(old);
  let active = job;
  const server = room(() => active, dir).listen(0, '127.0.0.1');
  t.after(() => {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  save(next);
  const response = await fetch(url + '/choice', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ revision: old, id: 'B' }),
  });
  assert.equal(response.status, 409);
  assert.equal((await (await fetch(url + '/result')).json()).revision, next);
  assert.equal(JSON.parse(readFileSync(file)).selected, null);
  active = packagingJob({ ...input, goal: '改過的目標' }, job.brandAssets);
  const changed = await (await fetch(url + '/result')).json();
  assert.equal(changed.jobId, active.jobId);
  assert.equal(changed.revision, undefined);
});
