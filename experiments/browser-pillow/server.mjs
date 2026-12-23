import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve, extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { APP_ORIGIN, RUNNER_ORIGIN } from './protocol.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const repo = resolve(root, '../..');
const mime = { '.html':'text/html; charset=utf-8', '.mjs':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8',
  '.wasm':'application/wasm', '.json':'application/json', '.py':'text/plain; charset=utf-8', '.png':'image/png', '.ttf':'font/ttf',
  '.whl':'application/octet-stream', '.zip':'application/zip' };
const common = "default-src 'none'; base-uri 'none'; object-src 'none'; form-action 'none'; ";
const appCsp = common + "script-src 'self'; style-src 'self'; img-src blob:; frame-src " + RUNNER_ORIGIN + "; frame-ancestors 'none'; connect-src 'none'";
const runnerCsp = common + "script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; frame-ancestors " + APP_ORIGIN;
const appPaths = new Map([['/',resolve(root,'index.html')], ['/app.mjs',resolve(root,'app.mjs')], ['/protocol.mjs',resolve(root,'protocol.mjs')], ['/style.css',resolve(root,'style.css')]]);
const runnerPaths = new Map([
  ['/runner.html',resolve(root,'runner.html')], ['/runner.mjs',resolve(root,'runner.mjs')], ['/worker.mjs',resolve(root,'worker.mjs')], ['/protocol.mjs',resolve(root,'protocol.mjs')],
  ['/render.py',resolve(root,'render.py')], ['/brands/components.py',resolve(repo,'brands/components.py')], ['/tools/timing.py',resolve(repo,'tools/timing.py')],
  ['/assets/window.png',resolve(repo,'examples/starter/assets/window.png')], ['/assets/window-study.ttf',resolve(repo,'examples/starter/assets/window-study.ttf')],
  ['/assets/mark.png',resolve(repo,'brands/default/mark.png')], ['/assets/brand.json',resolve(repo,'brands/default/brand.json')]
]);
async function runtimePaths() {
  const manifest = JSON.parse(await readFile(resolve(root,'runtime/manifest.json'),'utf8'));
  const locked = JSON.parse(await readFile(resolve(root,'node_modules/pyodide/pyodide-lock.json'),'utf8'));
  const wheel = locked.packages.pillow;
  const expected = ['pyodide.mjs','pyodide.asm.mjs','pyodide.asm.wasm','python_stdlib.zip','pyodide-lock.json',wheel.file_name];
  if (Object.keys(manifest).length !== expected.length || wheel.sha256 !== manifest[wheel.file_name]?.sha256) throw Error('Unexpected runtime manifest; run npm run prepare:runtime');
  const result = new Map();
  for (const name of expected) {
    const entry = manifest[name], path = resolve(root,'runtime',name);
    const bytes = await readFile(path);
    if (!entry || bytes.length !== entry.bytes || createHash('sha256').update(bytes).digest('hex') !== entry.sha256) throw Error('Runtime hash mismatch: '+name);
    if (name !== wheel.file_name) {
      const installed = await readFile(resolve(root,'node_modules/pyodide',name));
      if (createHash('sha256').update(installed).digest('hex') !== entry.sha256) throw Error('Runtime differs from npm-locked package');
    }
    result.set('/runtime/'+name, path);
  }
  return result;
}
function bind(server, origin) {
  const url = new URL(origin);
  return new Promise((ok, bad) => { server.once('error',bad); server.listen(Number(url.port), url.hostname, () => {server.off('error',bad); ok(server);}); });
}
function makeServer(paths, origin, csp, metrics, test) {
  return createServer(async (req,res) => {
    res.setHeader('Content-Security-Policy', csp);
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=(), payment=(), usb=()');
    res.setHeader('Cache-Control','no-store');
    if (req.headers.host !== new URL(origin).host || req.method !== 'GET') {metrics.rejectedMethods++;res.writeHead(405).end();return;}
    if (test && req.url === '/forbidden-probe') {metrics.forbidden++;res.writeHead(200,{'content-type':'text/plain'}).end('synthetic sentinel');return;}
    // Exact path only: no traversal, query-string data, upload or API forwarding.
    const file = paths.get(req.url);
    if (!file) {res.writeHead(404).end();return;}
    try {
      const bytes = await readFile(file);
      metrics[origin] = (metrics[origin]??0)+bytes.length;
      res.setHeader('Content-Type', mime[extname(file)]??'application/octet-stream');
      res.setHeader('Content-Length', bytes.length);
      if (req.url.startsWith('/runtime/')) res.setHeader('Cache-Control','public, max-age=31536000, immutable');
      res.writeHead(200).end(bytes);
    } catch {res.writeHead(404).end();}
  });
}
export async function startServers({ test=false }={}) {
  const paths = new Map([...runnerPaths, ...await runtimePaths()]);
  if (test) paths.set('/probe-worker.mjs',resolve(root,'probe-worker.mjs'));
  const metrics={forbidden:0,rejectedMethods:0};
  const app = await bind(makeServer(appPaths,APP_ORIGIN,appCsp,metrics,test),APP_ORIGIN);
  let runner;
  try {runner=await bind(makeServer(paths,RUNNER_ORIGIN,runnerCsp,metrics,false),RUNNER_ORIGIN);}
  catch(error){app.close();throw error;}
  return { metrics, close:()=>Promise.all([app,runner].map(s=>new Promise(ok=>s.close(ok)))) };
}
if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const servers = await startServers();
  console.log('Open '+APP_ORIGIN+' (local isolated demo)');
  for(const signal of ['SIGINT','SIGTERM']) process.once(signal,async()=>{await servers.close();process.exit(0);});
}
