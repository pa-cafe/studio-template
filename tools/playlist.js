import { readFileSync, mkdirSync, appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { digest } from '../contract.js';
import { inventory, youtube } from './youtube.js';

const id = z.string().regex(/^[a-zA-Z0-9_.=-]+$/);
const intent = z.strictObject({
  channelId: id,
  playlist: z.string().trim().min(1).max(150),
  playlistId: id.optional(),
  create: z.enum(['private', 'unlisted', 'public']).optional(),
  add: z.array(id).default([]),
  remove: z.array(id).default([]),
  move: z.array(z.strictObject({ itemId: id, position: z.int().nonnegative() })).default([]),
});

async function members(list, playlistId) {
  const rows = await list('playlistItems', { playlistId, part: 'snippet' });
  return rows.map(({ id: itemId, snippet }) => ({
    itemId: id.parse(itemId),
    videoId: id.parse(snippet.resourceId.videoId),
    title: snippet.title,
  }));
}

export async function preview(input, api) {
  const request = intent.parse(input);
  const { list, target, playlists } = await inventory(request, api);
  if (target && request.create) throw Error('Playlist exists. Review it by ID before editing.');
  if (target && target.snippet.title !== request.playlist) throw Error('Playlist title changed');
  if (!target && !request.create && request.add.length)
    throw Error('Specify visibility to create a playlist');
  const before = target ? await members(list, target.id) : [];
  const after = before.slice(),
    changes = [];
  if (request.create) changes.push({ kind: 'create', visibility: request.create });
  for (const itemId of request.remove) {
    const index = after.findIndex((i) => i.itemId === itemId);
    if (index < 0) throw Error('Unknown item ' + itemId);
    changes.push({ kind: 'remove', ...after.splice(index, 1)[0] });
  }
  for (const { itemId, position } of request.move) {
    const index = after.findIndex((i) => i.itemId === itemId);
    if (index < 0 || position >= after.length) throw Error('Check item and position');
    if (index === position) continue;
    const [item] = after.splice(index, 1);
    changes.push({ kind: 'move', ...item, position });
    after.splice(position, 0, item);
  }
  const add = [...new Set(request.add)].filter((v) => !after.some((i) => i.videoId === v));
  for (let i = 0; i < add.length; i += 50) {
    const batch = add.slice(i, i + 50);
    const videos = await list('videos', { part: 'snippet,status', id: batch.join(',') });
    for (const videoId of batch) {
      const video = videos.find((v) => v.id === videoId);
      if (video?.snippet.channelId !== request.channelId || video.status.privacyStatus !== 'public')
        throw Error('Expected a public channel video ' + videoId);
      changes.push({ kind: 'add', videoId, title: video.snippet.title });
    }
  }
  const plan = {
    channelId: request.channelId,
    playlist: request.playlist,
    playlistId: target?.id ?? null,
    visibility: target?.status.privacyStatus ?? request.create ?? null,
    before,
    changes,
  };
  return {
    ...plan,
    revision: digest(plan),
    available: target ? undefined : playlists.map((p) => ({ id: p.id, title: p.snippet.title })),
  };
}

export async function apply(input, revision, api, record) {
  const plan = await preview(input, api);
  if (plan.revision !== revision) throw Error('Stale plan. Preview again.');
  let playlistId = plan.playlistId;
  const expected = plan.before.slice();
  record({ event: 'start', plan });
  for (const change of plan.changes) {
    record({ event: 'attempt', playlistId, change });
    const { kind, itemId, videoId, position } = change;
    if (kind === 'create') {
      const created = await api('playlists', { part: 'snippet,status' }, 'POST', {
        snippet: { title: plan.playlist },
        status: { privacyStatus: change.visibility },
      });
      playlistId = id.parse(created.id);
    } else if (kind === 'remove') {
      await api('playlistItems', { id: itemId }, 'DELETE');
      expected.splice(
        expected.findIndex((i) => i.itemId === itemId),
        1,
      );
    } else {
      const snippet = { playlistId, resourceId: { kind: 'youtube#video', videoId } };
      if (kind === 'move') {
        await api('playlistItems', { part: 'snippet' }, 'PUT', {
          id: itemId,
          snippet: { ...snippet, position },
        });
        const [item] = expected.splice(
          expected.findIndex((i) => i.itemId === itemId),
          1,
        );
        expected.splice(position, 0, item);
      } else {
        const inserted = await api('playlistItems', { part: 'snippet' }, 'POST', { snippet });
        expected.push({ itemId: id.parse(inserted.id), videoId });
      }
    }
    record({ event: 'acknowledged', playlistId, change });
    const { list, target } = await inventory({ ...plan, playlistId }, api);
    if (target.snippet.title !== plan.playlist || target.status.privacyStatus !== plan.visibility)
      throw Error('Playlist metadata changed');
    const actual = await members(list, playlistId);
    const keys = (items) => items.map((i) => [i.itemId, i.videoId]);
    if (digest(keys(actual)) !== digest(keys(expected)))
      throw Error('Playlist readback differs. Preview again.');
    record({ event: 'verified', playlistId, items: keys(actual) });
  }
  record({ event: 'complete', playlistId, count: plan.changes.length });
  return { playlistId, count: plan.changes.length };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { apply: { type: 'string' } },
  });
  if (positionals.length !== 1) throw Error('node tools/playlist.js request.json [--apply revision]');
  const input = JSON.parse(readFileSync(positionals[0]));
  const api = youtube();
  if (values.apply === undefined) console.log(JSON.stringify(await preview(input, api), null, 2));
  else {
    mkdirSync('out/playlist', { recursive: true });
    const path = 'out/playlist/' + crypto.randomUUID() + '.jsonl';
    console.error(path);
    const record = (row) =>
      appendFileSync(path, JSON.stringify({ at: new Date().toISOString(), ...row }) + '\n', { mode: 0o600 });
    try {
      console.log(await apply(input, values.apply, api, record));
    } catch (e) {
      record({ event: 'stopped', error: e.message });
      throw e;
    }
  }
}
