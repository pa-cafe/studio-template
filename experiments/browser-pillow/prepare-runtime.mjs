import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = dirname(fileURLToPath(import.meta.url));
const source = resolve(root, 'node_modules/pyodide');
const target = resolve(root, 'runtime');
const pkg = JSON.parse(await readFile(resolve(source, 'package.json'), 'utf8'));
if (pkg.version !== '314.0.8') throw Error('Unexpected Pyodide version');
const lock = JSON.parse(await readFile(resolve(source, 'pyodide-lock.json'), 'utf8'));
const pillow = lock.packages.pillow;
if (pillow.version !== '12.2.0' || pillow.depends.length !== 0) throw Error('Unexpected Pillow package graph');
const files = ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json'];
await mkdir(target, { recursive: true });
for (const name of files) await copyFile(resolve(source, name), resolve(target, name));
const digest = b => createHash('sha256').update(b).digest('hex');
const wheel = resolve(target, pillow.file_name);
let bytes;
try { bytes = await readFile(wheel); } catch {}
if (!bytes || digest(bytes) !== pillow.sha256) {
  const url = 'https://cdn.jsdelivr.net/pyodide/v314.0.8/full/' + pillow.file_name;
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(45000) });
  if (!response.ok) throw Error('Pillow download failed: ' + response.status);
  bytes = Buffer.from(await response.arrayBuffer());
  if (digest(bytes) !== pillow.sha256) throw Error('Pillow wheel SHA256 mismatch');
  await writeFile(wheel, bytes);
}
const manifest = {};
for (const name of files.concat(pillow.file_name)) {
  const data = await readFile(resolve(target, name));
  manifest[name] = { bytes: data.length, sha256: digest(data) };
}
await writeFile(resolve(target, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify(manifest, null, 2));
