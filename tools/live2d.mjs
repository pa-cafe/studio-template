import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer-core';

export async function withModel(entry, libraries, size, render) {
  const source = await realpath(entry);
  const folder = dirname(source);
  const name = basename(source);
  const json = JSON.parse(await readFile(source, 'utf8'));
  const { Moc, Textures } = json.FileReferences;
  if (json.Version !== 3 || !Moc?.endsWith('.moc3') || !Textures?.length) throw Error('Expected a Cubism model');
  const files = new Map();
  for (const asset of [Moc, ...Textures]) {
    const file = await realpath(resolve(folder, asset));
    if (!file.startsWith(folder + sep) || !/\.(png|moc3)$/i.test(file)) throw Error('Invalid local asset');
    files.set('/' + asset, await readFile(file));
  }
  files.set('/' + name, JSON.stringify({ Version: 3, FileReferences: { Moc, Textures } }));
  const browser = await puppeteer.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: ['--disable-background-networking', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  });
  try {
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      const url = new URL(req.url());
      if (url.origin !== 'http://127.0.0.1') return req.abort();
      const path = decodeURIComponent(url.pathname);
      if (path === '/') return req.respond({ contentType: 'text/html', body: '<body></body>' });
      if (!files.has(path)) return req.respond({ status: 404 });
      const contentType = path.endsWith('.png') ? 'image/png' : path.endsWith('.json') ? 'application/json' : 'application/octet-stream';
      return req.respond({ contentType, body: files.get(path) });
    });
    await page.goto('http://127.0.0.1/');
    for (const lib of ['live2dcubismcore.min.js', 'node_modules/pixi.js/dist/browser/pixi.min.js', 'node_modules/pixi-live2d-display/dist/cubism4.min.js'])
      await page.addScriptTag({ path: join(libraries, lib) });
    const ids = await page.evaluate(async (name, size) => {
      const app = new PIXI.Application({
        width: size, height: size, autoStart: false, antialias: true, preserveDrawingBuffer: true, backgroundAlpha: 0,
      });
      const model = await PIXI.live2d.Live2DModel.from('/' + encodeURIComponent(name), {
        autoInteract: false, autoUpdate: false, autoFocus: false, autoHitTest: false, motionPreload: 'NONE',
      });
      model.anchor.set(0.5);
      model.scale.set(size / Math.max(model.width, model.height));
      model.position.set(size / 2, size / 2);
      app.stage.addChild(model);
      app.stop();
      const core = model.internalModel.coreModel;
      const { parameters } = core._model;
      window.paint = (pose) => {
        parameters.values.set(parameters.defaultValues);
        for (const [id, value] of Object.entries(pose)) {
          if (!parameters.ids.includes(id)) throw Error('Unbound control: ' + id);
          core.setParameterValueById(id, value);
        }
        core.update();
        app.renderer.render(app.stage);
        return app.view;
      };
      return parameters.ids;
    }, name, size);
    const capture = async (poses, columns = 1, type = 'image/png') => {
      const data = await page.evaluate(({ poses, columns, type, size }) => {
        const sheet = document.createElement('canvas');
        sheet.width = size * columns;
        sheet.height = size * Math.ceil(poses.length / columns);
        const ctx = sheet.getContext('2d');
        poses.forEach((pose, i) => ctx.drawImage(window.paint(pose), i % columns * size, Math.floor(i / columns) * size));
        const result = sheet.toDataURL(type, 0.97);
        if (!result.startsWith('data:' + type + ';base64,')) throw Error('Could not encode poses');
        return result.split(',')[1];
      }, { poses, columns, type, size });
      return Buffer.from(data, 'base64');
    };
    return await render({ ids, capture });
  } finally {
    await browser.close();
  }
}

export function speakingPoses(ids) {
  for (const id of ['ParamEyeLOpen', 'ParamEyeROpen', 'ParamMouthOpenY'])
    if (!ids.includes(id)) throw Error('Missing speech control ' + id);
  return Array.from({ length: 72 }, (_, i) => {
    const turn = Math.floor(i / 8) - 4;
    const eye = i % 8 < 4 ? 1 : 0;
    return {
      ParamMouthOpenY: (i % 4) / 3,
      ParamEyeLOpen: eye,
      ParamEyeROpen: eye,
      ...(ids.includes('ParamAngleX') && { ParamAngleX: turn * 3.5 }),
      ...(ids.includes('ParamEyeBallX') && { ParamEyeBallX: turn * 0.08 }),
    };
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [model, library, output] = process.argv.slice(2);
  if (!output?.endsWith('.webp')) throw Error('Usage: node tools/live2d.mjs model.model3.json sdk-dir live2d.webp');
  await withModel(model, library, 640, async ({ ids, capture }) => {
    const atlas = await capture(speakingPoses(ids), 8, 'image/webp');
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, atlas);
  });
}
