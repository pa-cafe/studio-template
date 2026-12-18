import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const { productionSchemas } = await import(pathToFileURL(resolve(process.argv[2])));
const draft = JSON.parse(readFileSync(process.argv[3] ?? 'out/starter-film/review-draft.json'));
const input = {
  furnitureId: 'local-only',
  projectId: 'local-preview',
  expectedRevision: 0,
  requestId: draft.storyboard.hash,
  ...draft,
};
const parsed = productionSchemas.production_report.parse(input);
assert.equal(parsed.stage, 'visuals');
assert.equal(parsed.waiting, 'script');
assert.ok(parsed.artifacts.length && parsed.artifacts.every(item => item.kind === 'preview' && item.keptLocal));
assert.equal(parsed.reviews.length, 0);
assert.ok(!parsed.publish && !parsed.privacy);
assert.ok(!productionSchemas.production_report.safeParse({ ...input, stage: 'packaging' }).success);
console.log('production_report accepts the local draft with fixture IDs');
