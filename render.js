import puppeteer from 'puppeteer-core';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

export async function render(dir, pitches, output, { tokens, host, logo, style }) {
  await mkdir(output, { recursive: true });
  const browser = await puppeteer.launch({
    args: ['--disable-gpu', '--force-color-profile=srgb'],
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 720 });
    await page.goto(pathToFileURL(resolve('brands/cover.html')).href);
    const family = tokens.typeface.toLowerCase().replaceAll(' ', '-');
    if (!/^[a-z0-9-]+$/.test(family) || !/^[1-9]00$/.test(String(tokens.weight))) throw Error('Invalid font');
    await page.addStyleTag({
      url: pathToFileURL(resolve('node_modules/@fontsource', family, tokens.weight + '.css')).href,
    });
    const css = await readFile(dir + '/cover.css', 'utf8');
    if (style) await page.addStyleTag({ content: style });
    const sheet = await page.addStyleTag({ content: css });
    const image = async (name) => {
      if (!/^[\w-]+\.(jpg|png)$/.test(name)) throw Error('Invalid local artwork');
      return (
        'data:image/' +
        (name.endsWith('.png') ? 'png' : 'jpeg') +
        ';base64,' +
        (await readFile(dir + '/assets/' + name, 'base64'))
      );
    };
    await page.evaluate((tokens) => {
      for (const [key, value] of Object.entries(tokens))
        document.documentElement.style.setProperty('--' + key, String(value));
    }, tokens);
    const proposals = [];
    for (const { art, ...copy } of pitches) {
      if (!/^[ABC]$/.test(copy.id)) throw Error('Invalid candidate');
      if (
        typeof art.layout !== 'string' ||
        !/^[a-z][a-z0-9-]*$/.test(art.layout) ||
        !Array.isArray(art.lines) ||
        !art.lines.length ||
        !art.lines.every((line) => typeof line === 'string' && line.trim())
      )
        throw Error('Unknown composition or missing copy');
      const scene = await image(art.asset);
      await page.evaluate(
        async ({ layout, label, lines, scene, host, logo, tokens }, sheet) => {
          document.querySelector('main').className = layout;
          const rules = sheet.sheet.cssRules;
          if (![...rules].some((rule) => rule.selectorText?.split(/[, >:]/).includes('.' + layout)))
            throw Error('Missing composition in cover.css: ' + layout);
          document.querySelector('#badge span').textContent = label;
          document.querySelector('#words').replaceChildren(
            ...lines.map((text) => {
              const div = document.createElement('div');
              div.className = 'line';
              div.textContent = text;
              return div;
            }),
          );
          for (const [id, url] of Object.entries({ scene, host, logo })) {
            const img = document.getElementById(id);
            img.src = url;
            await img.decode();
          }
          const faces = await document.fonts.load(
            tokens.weight + ' 100px "' + tokens.typeface + '"',
            label + lines.join(''),
          );
          if (!faces.length) throw Error('Missing typeface');
          await document.fonts.ready;
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          for (const el of document.querySelectorAll('.line,#badge')) {
            const range = document.createRange();
            range.selectNodeContents(el);
            const r = el.id === 'badge' ? el.getBoundingClientRect() : range.getBoundingClientRect();
            if (!r.width || !r.height || r.left < 0 || r.right > 1280 || r.bottom > 720 || r.top < 0)
              throw Error('Text outside frame: ' + el.textContent);
          }
        },
        { ...art, scene, host, logo, tokens },
        sheet,
      );
      const jpg = await page.screenshot({ type: 'jpeg', quality: 94 });
      await writeFile(output + '/' + copy.id + '.jpg', jpg);
      proposals.push({ ...copy, thumbnail: Buffer.from(jpg).toString('base64') });
    }
    return proposals;
  } finally {
    await browser.close();
  }
}
