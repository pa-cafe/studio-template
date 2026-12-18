import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { room } from './server.js';
import { work, brandFor } from './worker.js';
import { packagingJob } from './contract.js';
const name = process.argv[2] ?? 'starter';
if (!/^[a-z0-9-]+$/.test(name)) throw Error('Invalid example');
const dir = 'examples/' + name;
const job = packagingJob(JSON.parse(readFileSync(dir + '/brief.json')), brandFor(dir).ref);
const server = room(() => job, '.room').listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  await work('http://127.0.0.1:' + server.address().port, dir, 'out/' + name);
} finally {
  server.close();
}
