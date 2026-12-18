import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { digest } from './contract.js';
import { render } from './render.js';
export function brandFor(dir) {
  const id = readFileSync(dir + '/brand.txt', 'utf8').trim();
  if (!/^[a-z0-9-]+$/.test(id)) throw Error('Invalid brand');
  const root = 'brands/' + id;
  const tokens = JSON.parse(readFileSync(root + '/brand.json', 'utf8'));
  const png = (name) => {
    if (!/^[\w-]+\.png$/.test(name)) throw Error('Invalid brand artwork');
    return 'data:image/png;base64,' + readFileSync(root + '/' + name, 'base64');
  };
  const host = png(tokens.host);
  const logo = tokens.logo ? png(tokens.logo) : host;
  const style = existsSync(root + '/cover.css') ? readFileSync(root + '/cover.css', 'utf8') : '';
  const revision = digest([
    readFileSync(root + '/BRAND.md', 'utf8'),
    tokens,
    host,
    style,
    ...(tokens.logo ? [logo] : []),
  ]);
  return { tokens, host, logo, style, ref: { id, revision } };
}

export async function work(url, dir, output) {
  const { currentRevision, ...job } = await (await fetch(url + '/job')).json();
  const brand = brandFor(dir);
  if (job.brandAssets?.id !== brand.ref.id || job.brandAssets.revision !== brand.ref.revision)
    throw Error('Brand assets mismatch');
  const local = JSON.parse(readFileSync(dir + '/brief.json'));
  if (digest(local) !== digest(job.brief)) throw Error('Brief mismatch');
  const pitches = JSON.parse(readFileSync(dir + '/pitches.json'));
  const proposals = await render(dir, pitches, output, brand);
  if (brandFor(dir).ref.revision !== brand.ref.revision) throw Error('Brand assets changed during rendering');
  const response = await fetch(url + '/report', {
    method: 'PUT',
    headers: { 'content-type': 'application/json', 'if-match': currentRevision ?? '' },
    body: JSON.stringify({ jobId: job.jobId, proposals }),
  });
  if (!response.ok) throw Error('Report failed ' + response.status);
  const pending = output + '/job.' + process.pid + '.tmp';
  writeFileSync(pending, JSON.stringify(job, null, 2));
  renameSync(pending, output + '/job.json');
  console.log('Report', await response.json());
}
