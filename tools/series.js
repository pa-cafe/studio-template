import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { digest } from '../contract.js';
import { inventory, youtube } from './youtube.js';

export async function inspect(config, get) {
  const { channelId, topics, videoId, playlist } = config;
  if (!channelId || !playlist?.trim() || !topics?.length || topics.some((t) => !t.trim()))
    throw Error('Missing series settings');
  const { list, channel, target } = await inventory(config, get);
  const uploads = await list('playlistItems', {
    playlistId: channel.contentDetails.relatedPlaylists.uploads,
    part: 'snippet,status',
  });
  const candidates = new Set(
    uploads
      .filter(
        (i) =>
          i.status.privacyStatus === 'public' &&
          topics.some((t) => i.snippet.title.toLowerCase().includes(t.toLowerCase())),
      )
      .map((i) => i.snippet.resourceId.videoId),
  );
  if (videoId) candidates.add(videoId);
  const ids = [...candidates],
    videos = [];
  for (let i = 0; i < ids.length; i += 50) {
    const batch = await list('videos', { part: 'snippet,status', id: ids.slice(i, i + 50).join(',') });
    for (const { id, snippet, status } of batch) {
      if (!candidates.has(id) || status.privacyStatus !== 'public' || snippet.channelId !== channelId)
        continue;
      const matched = topics.filter((t) => snippet.title.toLowerCase().includes(t.toLowerCase()));
      if (matched.length || id === videoId)
        videos.push({ id, title: snippet.title, matched, publishedAt: snippet.publishedAt });
    }
  }
  videos.sort((a, b) => b.matched.length - a.matched.length || b.publishedAt.localeCompare(a.publishedAt));
  const members = target
    ? (await list('playlistItems', { playlistId: target.id, part: 'contentDetails' })).map(
        (i) => i.contentDetails.videoId,
      )
    : [];
  const current = videos.find((v) => v.id === videoId);
  const related = videos
    .filter((v) => v.id !== videoId && (!current || v.publishedAt < current.publishedAt))
    .slice(0, 3);
  return {
    related,
    playlist: target?.snippet.title ?? playlist,
    playlistId: target?.id ?? null,
    review: videos
      .filter((v) => !members.includes(v.id))
      .sort((a, b) => a.publishedAt.localeCompare(b.publishedAt)),
    duplicates: [...new Set(members.filter((id, i) => members.indexOf(id) !== i))],
    currentMissing: Boolean(videoId && !current),
  };
}

export function localSeries(name, job) {
  const path = 'out/' + name + '/series-review.json';
  try {
    const data = JSON.parse(readFileSync(path));
    if (!/^[a-z0-9-]+$/.test(data.source)) return null;
    const config = 'examples/' + data.source + '/series.json';
    if (data.jobId === job.jobId && data.config === digest(JSON.parse(readFileSync(config)))) return data;
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  return null;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const name = process.argv[2] ?? 'starter';
  if (!/^[a-z0-9-]+$/.test(name)) throw Error('Invalid example');
  const config = JSON.parse(readFileSync('examples/' + name + '/series.json'));
  const job = JSON.parse(readFileSync('out/' + name + '/job.json'));
  const plan = await inspect(config, youtube());
  const data = {
    source: name,
    jobId: job.jobId,
    config: digest(config),
    checkedAt: new Date().toISOString(),
    ...plan,
  };
  writeFileSync('out/' + name + '/series-review.json', JSON.stringify(data, null, 2));
  console.log(data);
}
