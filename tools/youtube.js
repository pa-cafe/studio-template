export function youtube(token = process.env.YOUTUBE_ACCESS_TOKEN) {
  if (!token) throw Error('Set YOUTUBE_ACCESS_TOKEN');
  return async (resource, params, method = 'GET', body) => {
    const res = await fetch(
      'https://www.googleapis.com/youtube/v3/' + resource + '?' + new URLSearchParams(params),
      {
        method,
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
      },
    );
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      throw Error(
        method + ' ' + resource + ' HTTP ' + res.status + ' ' + (data?.error?.errors?.[0]?.reason ?? ''),
      );
    }
    return res.status === 204 ? null : res.json();
  };
}

export async function inventory({ channelId, playlistId, playlist }, get) {
  async function list(resource, params) {
    const rows = [],
      seen = new Set();
    let pageToken;
    do {
      const page = await get(resource, { ...params, maxResults: 50, ...(pageToken ? { pageToken } : {}) });
      rows.push(...page.items);
      pageToken = page.nextPageToken;
      if (seen.has(pageToken)) throw Error('Repeated page token');
      seen.add(pageToken);
    } while (pageToken);
    return rows;
  }
  const [channel] = await list('channels', { mine: true, part: 'contentDetails' });
  if (channel?.id !== channelId) throw Error('Wrong channel');
  const playlists = (await list('playlists', { mine: true, part: 'snippet,status' })).filter(
    (p) => p.snippet.channelId === channelId,
  );
  const matches = playlists.filter((p) => (playlistId ? p.id === playlistId : p.snippet.title === playlist));
  if (matches.length > 1 || (playlistId && !matches.length)) throw Error('Check playlist ID');
  const target = matches[0];
  return { list, channel, target, playlists };
}
