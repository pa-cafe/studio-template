import { localSeries } from './tools/series.js';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync, renameSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { brief, report, choice, digest } from './contract.js';

export function room(getJob, dir, series = () => null) {
  const current = () => {
    const job = getJob();
    const { jobId, ...config } = job;
    brief.parse(job.brief);
    if (jobId !== digest(config)) throw Error('Invalid job revision');
    const file = dir + '/' + jobId + '.json';
    return { job, file, state: existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null };
  };
  current();
  mkdirSync(dir, { recursive: true });
  const save = (file, value) => {
    const temp = file + '.' + process.pid + '.tmp';
    writeFileSync(temp, JSON.stringify(value));
    renameSync(temp, file);
  };
  return createServer(async (req, res) => {
    const send = (status, data) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(data));
    };
    try {
      if (req.headers.host !== '127.0.0.1:' + req.socket.localPort) return send(403, 'local only');
      if (req.method === 'GET') {
        const { job, state } = current();
        if (req.url === '/job') return send(200, { ...job, currentRevision: state?.revision });
        if (req.url === '/result') return send(200, { ...job, ...state, series: series(job) });
        if (req.url === '/') {
          res.writeHead(200, {
            'content-type': 'text/html;charset=utf-8',
            'content-security-policy':
              "default-src 'self'; img-src data: blob:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'",
          });
          return res.end(readFileSync('web/index.html'));
        }
      }
      if (req.method !== 'PUT' || !['/report', '/choice'].includes(req.url)) return send(404, 'missing');
      if (
        req.headers['content-type'] !== 'application/json' ||
        (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host)
      )
        return send(403, 'origin');
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 6200000) return send(413, 'preview too large');
        chunks.push(chunk);
      }
      const data = JSON.parse(Buffer.concat(chunks));
      const { job, file, state } = current();
      if (req.url === '/report') {
        const { jobId, proposals } = report.parse(data);
        if (jobId !== job.jobId) return send(409, 'wrong job');
        const revision = digest({ jobId, proposals });
        if (state?.revision === revision) return send(200, { revision });
        if ((req.headers['if-match'] ?? '') !== (state?.revision ?? '')) return send(409, 'stale version');
        save(file, { revision, proposals, selected: null });
        return send(200, { revision });
      }
      const { revision, id } = choice.parse(data);
      if (!state || state.revision !== revision) return send(409, 'stale version');
      save(file, { ...state, selected: id });
      return send(200, { selected: id });
    } catch (error) {
      send(error instanceof SyntaxError || error.name === 'ZodError' ? 400 : 500, 'invalid request');
    }
  });
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '.').href) {
  const name = process.argv[2] ?? 'starter';
  if (!/^[a-z0-9-]+$/.test(name)) throw Error('Invalid example');
  const getJob = () => JSON.parse(readFileSync('out/' + name + '/job.json'));
  room(getJob, '.room', (job) => localSeries(name, job)).listen(
    Number(process.env.PORT ?? 3194),
    '127.0.0.1',
    function () {
      console.log('http://127.0.0.1:' + this.address().port);
    },
  );
}
