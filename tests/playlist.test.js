import test from 'node:test';
import assert from 'node:assert/strict';
import { apply, preview } from '../tools/playlist.js';
import { youtube } from '../tools/youtube.js';

const base = { channelId: 'ours', playlist: '剪輯' };
const create = { ...base, create: 'private', add: ['a', 'b', 'a'] };
const entry = (id, videoId) => ({ id, snippet: { resourceId: { videoId }, title: videoId } });
function fixture(exists = true) {
  const state = {
    exists,
    rows: exists ? [entry('i1', 'a'), entry('i2', 'a'), entry('i3', 'b')] : [],
    writes: [],
    log: [],
  };
  state.record = (row) => state.log.push(row.event);
  state.api = async (resource, p, method = 'GET', body) => {
    if (method === 'GET') {
      if (resource === 'channels') return { items: [{ id: 'ours' }] };
      if (resource === 'playlists')
        return {
          items: state.exists
            ? [
                {
                  id: 'PL',
                  snippet: { channelId: 'ours', title: '剪輯' },
                  status: { privacyStatus: 'private' },
                },
              ]
            : [],
        };
      if (resource === 'videos')
        return {
          items: p.id
            .split(',')
            .map((id) => ({
              id,
              snippet: { channelId: id === 'other' ? 'other' : 'ours', title: id },
              status: { privacyStatus: id === 'hidden' ? 'private' : 'public' },
            })),
        };
      assert.equal(p.playlistId, 'PL');
      return { items: state.rows };
    }
    state.writes.push(method);
    if (resource === 'playlists') {
      assert.deepEqual(body, { snippet: { title: '剪輯' }, status: { privacyStatus: 'private' } });
      state.exists = true;
      return { id: 'PL' };
    }
    if (method === 'DELETE') {
      state.rows = state.rows.filter((i) => i.id !== p.id);
      return null;
    }
    assert.equal(body.snippet.playlistId, 'PL');
    if (method === 'PUT') {
      assert.equal(p.part, 'snippet');
      const [item] = state.rows.splice(
        state.rows.findIndex((i) => i.id === body.id),
        1,
      );
      state.rows.splice(body.snippet.position, 0, item);
      return item;
    }
    const item = entry('item' + state.writes.length, body.snippet.resourceId.videoId);
    if (!state.ignore) state.rows.push(item);
    if (state.disconnect) throw Error('timeout');
    return item;
  };
  return state;
}
async function run(f, request) {
  const plan = await preview(request, f.api);
  return apply(request, plan.revision, f.api, f.record);
}
test('preview is read only, create once and verify each distinct insertion', async () => {
  const f = fixture(false);
  const plan = await preview(create, f.api);
  assert.deepEqual(f.writes, []);
  await apply(create, plan.revision, f.api, f.record);
  assert.deepEqual(f.writes, ['POST', 'POST', 'POST']);
  assert.equal(f.log.filter((e) => e === 'verified').length, 3);
  await assert.rejects(run(f, create), /exists/);
  assert.equal((await run(f, { ...base, playlistId: 'PL', add: ['a', 'b'] })).count, 0);
});
test('remove one duplicate by item ID, reorder and add a manually selected video', async () => {
  const f = fixture();
  await run(f, { ...base, remove: ['i2'], move: [{ itemId: 'i3', position: 0 }], add: ['c'] });
  assert.deepEqual(f.writes, ['DELETE', 'PUT', 'POST']);
  assert.deepEqual(
    f.rows.map((i) => i.id),
    ['i3', 'i1', 'item3'],
  );
});
test('reject stale state, wrong targets, unknown removals and non-public additions before writing', async () => {
  const f = fixture();
  const req = { ...base, add: ['c'] };
  const plan = await preview(req, f.api);
  f.rows.reverse();
  await assert.rejects(apply(req, plan.revision, f.api, f.record), /Stale/);
  for (const extra of [
    { channelId: 'other' },
    { playlistId: 'bad' },
    { remove: ['a'] },
    { add: ['hidden'] },
    { add: ['other'] },
    { move: [{ itemId: 'i1', position: 9 }] },
  ])
    await assert.rejects(run(f, { ...req, ...extra }));
  assert.deepEqual(f.writes, []);
});
test('stop after ambiguous writes or a readback mismatch, replan against current membership', async () => {
  const f = fixture();
  f.disconnect = true;
  await assert.rejects(run(f, { ...base, add: ['c', 'd'] }), /timeout/);
  assert.equal(f.writes.length, 1);
  f.disconnect = false;
  f.ignore = true;
  await assert.rejects(run(f, { ...base, add: ['c', 'd', 'e'] }), /readback/);
  assert.equal(f.writes.length, 2);
  assert.ok(!f.log.includes('complete'));
});
test('YouTube client uses query ID for deletion, accepts 204 and reports rejected writes', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer test');
    if (options.method === 'DELETE') {
      assert.equal(new URL(url).searchParams.get('id'), 'item');
      return new Response(null, { status: 204 });
    }
    return Response.json({ error: { errors: [{ reason: 'forbidden' }] } }, { status: 403 });
  });
  const api = youtube('test');
  assert.equal(await api('playlistItems', { id: 'item' }, 'DELETE'), null);
  await assert.rejects(api('playlistItems', {}, 'POST', {}), /403 forbidden/);
});
