import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import puppeteer from 'puppeteer-core';

test('preview preserves the shape of landscape and portrait frames on screen', async (t) => {
  const browser = await puppeteer.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  );
  t.after(() => browser.close());
  const html = await readFile('tools/preview.html', 'utf8');
  for (const [width, height] of [[960, 540], [540, 960]]) {
    const page = await browser.newPage();
    await page.evaluate(async (w, h) => {
      const canvas = new OffscreenCanvas(w, h);
      canvas.getContext('2d').fillRect(0, 0, w, h);
      const frame = await canvas.convertToBlob({ type: 'image/jpeg' });
      window.fetch = async (url) => url === '/meta'
        ? Response.json({ revision: 'test', token: 'test', width: w * 2, height: h * 2, frames: 1, fps: 30, cues: [] })
        : new Response(frame);
    }, width, height);
    await page.setContent(html);
    await page.waitForFunction(() => document.querySelector('canvas').getContext('2d').getImageData(0, 0, 1, 1).data[3]);
    assert.ok((await page.$eval('#status', (s) => s.textContent)).includes(`${width * 2} × ${height * 2} · 30 fps`));
    for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }]) {
      await page.setViewport(viewport);
      const rect = await page.$eval('canvas', (c) => c.getBoundingClientRect().toJSON());
      assert.ok(Math.abs(rect.width - rect.height * width / height) < 1, JSON.stringify(rect));
      assert.ok(rect.left >= 0 && rect.right <= viewport.width && rect.height <= viewport.height);
    }
    await page.close();
  }
});
