/**
 * URL Detector and Parser for Otofy Search
 * Identifies direct links to channels, albums, tracks, and profiles.
 */

export type DetectedUrlType =
  | { type: 'yt_channel'; channelId: string; rawUrl: string }
  | { type: 'yt_handle'; handle: string; rawUrl: string }
  | { type: 'yt_playlist'; playlistId: string; rawUrl: string }
  | { type: 'yt_track'; videoId: string; rawUrl: string }
  | { type: 'sc_url'; scUrl: string }
  | { type: 'spotify_entity'; entityType: 'artist' | 'album' | 'track' | 'playlist'; id: string; rawUrl: string }
  | null;

export function detectMusicUrl(query: string): DetectedUrlType {
  const q = (query || '').trim();
  if (
    !/^(https?:\/\/)?(www\.|m\.|on\.)?(music\.youtube\.com|youtube\.com|youtu\.be|soundcloud\.com|open\.spotify\.com)(?:\/|\?|$)/i.test(
      q
    )
  ) {
    return null;
  }

  const urlStr = /^https?:\/\//i.test(q) ? q : `https://${q}`;
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase().replace(/^(?:www\.|m\.)/, '');

  // YouTube / YouTube Music
  if (host === 'youtube.com' || host === 'music.youtube.com') {
    const pathname = parsed.pathname.toLowerCase();

    // 1. Channel
    const channelMatch = parsed.pathname.match(/\/channel\/(UC[\w-]+)/i);
    if (channelMatch) {
      return { type: 'yt_channel', channelId: channelMatch[1], rawUrl: urlStr };
    }

    // 2. Handle
    const handleMatch = parsed.pathname.match(/^\/@([a-zA-Z0-9_.-]+)/i);
    if (handleMatch) {
      return { type: 'yt_handle', handle: handleMatch[1], rawUrl: urlStr };
    }

    // 3. Playlist / Album:
    // For /watch?v=...&list=..., detect track when v= is present unless path is /playlist
    const listId = parsed.searchParams.get('list');
    const vId = parsed.searchParams.get('v');
    const isPlaylistPath = pathname === '/playlist' || pathname.startsWith('/playlist/');
    if (listId && (isPlaylistPath || !vId)) {
      return { type: 'yt_playlist', playlistId: listId, rawUrl: urlStr };
    }

    // 4. Shorts / Embed / Live Video -> Track
    const pathVideoMatch = parsed.pathname.match(/^\/(?:shorts|embed|live)\/([a-zA-Z0-9_-]{11})(?:\/|$)/i);
    if (pathVideoMatch) {
      return { type: 'yt_track', videoId: pathVideoMatch[1], rawUrl: urlStr };
    }

    // 5. Watch Video / Track
    if (vId && /^[a-zA-Z0-9_-]{11}$/.test(vId)) {
      return { type: 'yt_track', videoId: vId, rawUrl: urlStr };
    }
  }

  if (host === 'youtu.be') {
    const vId = parsed.pathname.replace(/^\//, '').split('/')[0];
    if (vId && /^[a-zA-Z0-9_-]{11}$/.test(vId)) {
      return { type: 'yt_track', videoId: vId, rawUrl: urlStr };
    }
  }

  // SoundCloud (direct track, playlist/sets, user, or on.soundcloud.com short link)
  if (host === 'soundcloud.com' || host === 'on.soundcloud.com') {
    if (parsed.pathname && parsed.pathname !== '/') {
      return { type: 'sc_url', scUrl: urlStr };
    }
  }

  // Spotify
  if (host === 'open.spotify.com') {
    const spMatch = parsed.pathname.match(/\/(artist|album|track|playlist)\/([a-zA-Z0-9]+)/i);
    if (spMatch) {
      return {
        type: 'spotify_entity',
        entityType: spMatch[1].toLowerCase() as any,
        id: spMatch[2],
        rawUrl: urlStr,
      };
    }
  }

  return null;
}
