import test from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from '../tools/series.js';

const config = { channelId: 'ours', videoId: 'current', playlist: 'Studio', topics: ['剪輯'] };
const video = (id, channelId = 'ours', privacyStatus = 'public', publishedAt = '2025') => ({
  id,
  snippet: { channelId, title: '剪輯', publishedAt, resourceId: { videoId: id } },
  status: { privacyStatus },
});
const videos = [
  video('old'),
  video('foreign', 'other'),
  video('current', 'ours', 'public', '2026'),
  video('private', 'ours', 'private'),
  video('future', 'ours', 'public', '2027'),
];
const read = async (resource, p) => {
  if (resource === 'channels')
    return { items: [{ id: 'ours', contentDetails: { relatedPlaylists: { uploads: 'uploads' } } }] };
  if (resource === 'playlists')
    return { items: [{ id: 'existing', snippet: { channelId: 'ours', title: 'Studio' } }] };
  if (resource === 'videos') return { items: videos };
  if (p.playlistId === 'uploads')
    return p.pageToken ? { items: videos } : { items: [], nextPageToken: 'next' };
  return { items: ['old', 'old'].map((videoId) => ({ contentDetails: { videoId } })) };
};
test('read every page, only suggest earlier public work, flag duplicates and skip existing entries', async () => {
  const result = await inspect(config, read);
  assert.deepEqual(
    result.related.map((v) => v.id),
    ['old'],
  );
  assert.deepEqual(result.duplicates, ['old']);
  assert.deepEqual(
    result.review.map((v) => v.id),
    ['current', 'future'],
  );
  assert.equal(result.playlistId, 'existing');
});
test('suggest a new series without writing, fail closed on channel or playlist mismatch', async () => {
  assert.equal((await inspect({ ...config, playlist: 'other' }, read)).playlistId, null);
  await assert.rejects(inspect({ ...config, channelId: 'wrong' }, read), /Wrong channel/);
  await assert.rejects(inspect({ ...config, playlistId: 'missing' }, read), /playlist ID/);
});
