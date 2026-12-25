import pako from 'pako';
import type { ShareCodeData, Track } from '../types';

const SHARE_PREFIX = 'OTO';
const CODE_VERSION = 1;
const SHARE_PAGE_BASE = 'https://prfctcondition.github.io/otofy/share.html';
const WORKER_SHARE_BASE = 'https://otofy-cloud.otofy.workers.dev';
const shortLinkCache = new Map<string, string>();

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToUint8(base64: string): Uint8Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function uint8ToBase64Url(bytes: Uint8Array): string {
  return uint8ToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToUint8(b64url: string): Uint8Array {
  let restored = b64url.trim().replace(/-/g, '+').replace(/_/g, '/');
  while (restored.length % 4) {
    restored += '=';
  }
  return base64ToUint8(restored);
}

// Format into hyphenated groups: OTO-xxxx-xxxx-xxxx (legacy compatibility)
function formatCode(payload: string): string {
  const chunks: string[] = [];
  for (let i = 0; i < payload.length; i += 4) {
    chunks.push(payload.slice(i, i + 4));
  }
  return `${SHARE_PREFIX}-${chunks.join('-')}`;
}

export function generateShareCode(
  title: string,
  creator: string,
  tracks: Track[]
): string {
  const payload: ShareCodeData = {
    version: CODE_VERSION,
    title,
    creator,
    tracks: tracks.map((t) => ({
      title: t.title,
      artist: t.artist,
      durationSec: t.durationSec || 180,
      source: t.source as 'YT' | 'SC',
      sourceId: t.sourceId || t.id,
    })),
  };

  const json = JSON.stringify(payload);
  const compressed = pako.deflate(new TextEncoder().encode(json));
  const b64 = uint8ToBase64(compressed);
  // Replace + with . and / with _ so - is strictly the chunk separator
  const safe = b64.replace(/\+/g, '.').replace(/\//g, '_').replace(/=+$/, '');
  return formatCode(safe);
}

export function parseShareCode(code: string): ShareCodeData | null {
  try {
    const raw = code.trim();
    // Support pasting a full Otofy share link directly into legacy code importers
    const parsedLink = parseOtofyShareLink(raw);
    if (parsedLink?.kind === 'playlist') {
      return parsedLink.data;
    }

    // Remove OTO- or ZEN- prefix and all chunk-separator hyphens
    const clean = raw.replace(/^(OTO|ZEN)-/i, '').replace(/-/g, '');
    let restoredB64 = clean.replace(/\./g, '+').replace(/_/g, '/');
    while (restoredB64.length % 4) {
      restoredB64 += '=';
    }

    const compressed = base64ToUint8(restoredB64);
    const json = new TextDecoder().decode(pako.inflate(compressed));
    const data = JSON.parse(json) as ShareCodeData;

    if (!data.title || !Array.isArray(data.tracks)) {
      return null;
    }
    return data;
  } catch (err) {
    console.error('[ShareCode] Failed to parse share code:', err);
    return null;
  }
}

/**
 * Compresses common CDN artwork URLs into compact tokens:
 * - https://i1.sndcdn.com/artworks-XXXX-t500x500.jpg -> "sc:XXXX"
 * - https://i.ytimg.com/vi/<id>/hqdefault.jpg -> omitted (derived from sourceId)
 * - other https:// URLs -> kept as-is
 */
function compactArtworkUrl(url?: string, source?: 'YT' | 'SC'): string | undefined {
  if (!url || typeof url !== 'string') return undefined;
  let clean = url.trim();
  if (!clean) return undefined;
  // Unwrap otofy-art:// proxy URLs if present
  if (clean.startsWith('otofy-art://')) {
    try {
      const inner = new URL(clean).searchParams.get('url');
      if (inner) clean = inner.trim();
    } catch {}
  }
  if (!/^https?:\/\//i.test(clean)) return undefined;
  if (source === 'YT' && /i\.ytimg\.com\/vi\//i.test(clean)) {
    return undefined; // Derivable directly from YT sourceId
  }
  const scMatch = clean.match(/^https?:\/\/i1\.sndcdn\.com\/artworks-([a-zA-Z0-9_-]+)-(?:t500x500|large|t300x300|crop|original)\.(?:jpg|jpeg|png)$/i);
  if (scMatch) {
    return `sc:${scMatch[1]}`;
  }
  return clean;
}

function expandArtworkToken(token?: string, source?: 'YT' | 'SC', sourceId?: string): string | undefined {
  if (token && typeof token === 'string') {
    const t = token.trim();
    if (t.startsWith('sc:')) {
      return `https://i1.sndcdn.com/artworks-${t.slice(3)}-t500x500.jpg`;
    }
    if (/^https?:\/\//i.test(t)) {
      return t;
    }
  }
  if (source === 'YT' && sourceId && /^[a-zA-Z0-9_-]{11}$/.test(sourceId)) {
    return `https://i.ytimg.com/vi/${sourceId}/hqdefault.jpg`;
  }
  return undefined;
}

/**
 * Compact v2 tuple encoding for local zero-DB playlist links:
 * [2, title, creator, [[0|1, sourceId, title, artist, durationSec, artToken?], ...], playlistArtToken?]
 * Deflated at max compression level 9 into URL-safe base64url inside #p=...
 * (fragment hash is never sent to HTTP servers -> zero HTTP 414 limits, zero data loss).
 */
export function encodeCompactPlaylistPayload(
  title: string,
  creator: string,
  tracks: Track[],
  playlistArtworkUrl?: string
): string {
  const packedTracks = tracks
    .filter((t) => t && (t.sourceId || t.id) && t.title)
    .map((t) => {
      const src: 'YT' | 'SC' = t.source === 'SC' ? 'SC' : 'YT';
      const artTok = compactArtworkUrl(t.artworkUrl || t.thumbnail, src);
      const row: any[] = [
        src === 'SC' ? 1 : 0,
        t.sourceId || t.id,
        t.title,
        t.artist || 'Unknown Artist',
        Math.max(0, Math.round(t.durationSec || 0)),
      ];
      if (artTok) row.push(artTok);
      return row;
    });

  const plArtTok = compactArtworkUrl(playlistArtworkUrl);
  const tuplePayload: any[] = [
    2,
    (title || 'Playlist').trim(),
    (creator || 'Otofy').trim(),
    packedTracks,
  ];
  if (plArtTok) tuplePayload.push(plArtTok);

  const jsonBytes = new TextEncoder().encode(JSON.stringify(tuplePayload));
  const compressed = pako.deflate(jsonBytes, { level: 9 });
  return uint8ToBase64Url(compressed);
}

export function decodeCompactPlaylistPayload(encoded: string): ShareCodeData | null {
  try {
    const compressed = base64UrlToUint8(encoded);
    const json = new TextDecoder().decode(pako.inflate(compressed));
    const parsed = JSON.parse(json);

    // Compact v2 tuple format
    if (Array.isArray(parsed) && parsed[0] === 2 && typeof parsed[1] === 'string' && Array.isArray(parsed[3])) {
      const playlistArt = typeof parsed[4] === 'string' ? expandArtworkToken(parsed[4]) : undefined;
      return {
        version: 2,
        title: parsed[1],
        creator: typeof parsed[2] === 'string' ? parsed[2] : 'Otofy',
        ...(playlistArt ? { artworkUrl: playlistArt } : {}),
        tracks: parsed[3]
          .filter((row: any) => Array.isArray(row) && row.length >= 3)
          .map((row: any) => {
            const src: 'YT' | 'SC' = row[0] === 1 ? 'SC' : 'YT';
            const sid = String(row[1] || '');
            const art = expandArtworkToken(typeof row[5] === 'string' ? row[5] : undefined, src, sid);
            return {
              source: src,
              sourceId: sid,
              title: String(row[2] || 'Untitled'),
              artist: String(row[3] || 'Unknown Artist'),
              durationSec: typeof row[4] === 'number' && Number.isFinite(row[4]) ? row[4] : 0,
              ...(art ? { artworkUrl: art } : {}),
            };
          })
          .filter((t: any) => Boolean(t.sourceId)),
      };
    }

    // Legacy JSON object fallback
    if (parsed && typeof parsed === 'object' && typeof parsed.title === 'string' && Array.isArray(parsed.tracks)) {
      return parsed as ShareCodeData;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Compact v1 tuple encoding for a single track (100% local, zero DB):
 * [1, src(0=YT|1=SC), sourceId, title, artist, durationSec, artToken?]
 */
export function encodeCompactTrackPayload(track: Track): string {
  const src: 'YT' | 'SC' = track.source === 'SC' ? 'SC' : 'YT';
  const rawId = (track.sourceId || track.id || '').trim();
  const cleanId =
    src === 'SC'
      ? rawId.replace(/^sc-/i, '')
      : rawId.replace(/^(?:yt-|dm-yt-\d+-)/i, '');
  const artTok = compactArtworkUrl(track.artworkUrl || track.thumbnail, src);
  const tuplePayload: any[] = [
    1,
    src === 'SC' ? 1 : 0,
    cleanId,
    (track.title || 'Untitled').trim(),
    (track.artist || (src === 'SC' ? 'SoundCloud' : 'YouTube Music')).trim(),
    Math.max(0, Math.round(track.durationSec || 0)),
  ];
  if (artTok) tuplePayload.push(artTok);

  const jsonBytes = new TextEncoder().encode(JSON.stringify(tuplePayload));
  const compressed = pako.deflate(jsonBytes, { level: 9 });
  return uint8ToBase64Url(compressed);
}

export type ShareCodeTrack = ShareCodeData['tracks'][number];

export function decodeCompactTrackPayload(encoded: string): ShareCodeTrack | null {
  try {
    const compressed = base64UrlToUint8(encoded);
    const json = new TextDecoder().decode(pako.inflate(compressed));
    const parsed = JSON.parse(json);
    if (Array.isArray(parsed) && parsed[0] === 1 && typeof parsed[2] === 'string') {
      const src: 'YT' | 'SC' = parsed[1] === 1 ? 'SC' : 'YT';
      const sid = String(parsed[2] || '').trim();
      if (!sid) return null;
      const art = expandArtworkToken(typeof parsed[6] === 'string' ? parsed[6] : undefined, src, sid);
      return {
        source: src,
        sourceId: sid,
        title: String(parsed[3] || 'Untitled'),
        artist: String(parsed[4] || (src === 'SC' ? 'SoundCloud' : 'YouTube Music')),
        durationSec: typeof parsed[5] === 'number' && Number.isFinite(parsed[5]) ? parsed[5] : 0,
        ...(art ? { artworkUrl: art } : {}),
      };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Generates a clean, short, local link for a single track (zero database required, includes metadata + artwork):
 * https://prfctcondition.github.io/otofy/share.html#t=<deflated-base64url>
 */
export function generateTrackShareLink(track: Track): string {
  const encoded = encodeCompactTrackPayload(track);
  return `${SHARE_PAGE_BASE}#t=${encoded}`;
}

/**
 * Generates a clean, local, zero-DB share link for a playlist:
 * https://prfctcondition.github.io/otofy/share.html#p=<deflated-base64url>
 */
export function generatePlaylistShareLink(
  title: string,
  creator: string,
  tracks: Track[],
  playlistArtworkUrl?: string
): string {
  const encoded = encodeCompactPlaylistPayload(title, creator, tracks, playlistArtworkUrl);
  return `${SHARE_PAGE_BASE}#p=${encoded}`;
}

/**
 * Creates a short 59-char playlist link via Otofy Cloud Durable Object (no Supabase):
 * https://prfctcondition.github.io/otofy/share.html?p=k9Xm2pQa
 * Falls back to local compressed #p=... link only if offline and playlist is small enough.
 */
export async function createShortPlaylistShareLink(
  title: string,
  creator: string,
  tracks: Track[],
  playlistArtworkUrl?: string
): Promise<string> {
  const validTracks = tracks
    .filter((t) => t && (t.sourceId || t.id) && t.title)
    .slice(0, 1200)
    .map((t) => {
      const src: 'YT' | 'SC' = t.source === 'SC' ? 'SC' : 'YT';
      const art = expandArtworkToken(compactArtworkUrl(t.artworkUrl || t.thumbnail, src), src, t.sourceId || t.id);
      return {
        source: src,
        sourceId: t.sourceId || t.id,
        title: t.title,
        artist: t.artist || 'Unknown Artist',
        durationSec: Math.max(0, Math.round(t.durationSec || 0)),
        ...(art ? { artworkUrl: art } : {}),
      };
    });

  const cleanPlArt = expandArtworkToken(compactArtworkUrl(playlistArtworkUrl));
  const cacheSig = `${title}|${creator}|${cleanPlArt || ''}|${validTracks.length}|${validTracks.map((t) => t.sourceId).join(',')}`;
  const cached = shortLinkCache.get(cacheSig);
  if (cached) return cached;

  try {
    const res = await fetch(`${WORKER_SHARE_BASE}/v1/share/playlist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: (title || 'Playlist').trim(),
        creator: (creator || 'Otofy').trim(),
        ...(cleanPlArt ? { artworkUrl: cleanPlArt } : {}),
        tracks: validTracks,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.shareUrl && typeof data.shareUrl === 'string') {
        shortLinkCache.set(cacheSig, data.shareUrl);
        return data.shareUrl;
      }
    }
  } catch (err) {
    console.warn('[ShareCode] Short link creation failed, falling back to inline link:', err);
  }

  return generatePlaylistShareLink(title, creator, tracks, playlistArtworkUrl);
}

export async function fetchShortSharedPlaylist(shortId: string): Promise<ShareCodeData | null> {
  const cleanId = (shortId || '').trim();
  if (!/^[a-zA-Z0-9_-]{6,16}$/.test(cleanId)) return null;
  try {
    const res = await fetch(`${WORKER_SHARE_BASE}/v1/share/playlist/${encodeURIComponent(cleanId)}`);
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || typeof data.title !== 'string' || !Array.isArray(data.tracks)) return null;
    return {
      version: data.version || 2,
      title: data.title,
      creator: data.creator || 'Otofy',
      ...(typeof data.artworkUrl === 'string' ? { artworkUrl: data.artworkUrl } : {}),
      tracks: data.tracks.map((t: any) => ({
        source: t.source === 'SC' ? ('SC' as const) : ('YT' as const),
        sourceId: String(t.sourceId || ''),
        title: String(t.title || 'Untitled'),
        artist: String(t.artist || 'Unknown Artist'),
        durationSec: typeof t.durationSec === 'number' ? t.durationSec : 0,
        ...(typeof t.artworkUrl === 'string' ? { artworkUrl: t.artworkUrl } : {}),
      })),
    };
  } catch {
    return null;
  }
}

export type ParsedOtofyShareLink =
  | { kind: 'track'; source: 'YT' | 'SC'; sourceId: string; track?: ShareCodeTrack }
  | { kind: 'playlist'; data: ShareCodeData }
  | { kind: 'playlist_id'; id: string };

/**
 * Parses any Otofy share link:
 * - https://prfctcondition.github.io/otofy/share.html#t=<payload> or #t=YT:<id>
 * - https://prfctcondition.github.io/otofy/share.html#p=<payload>
 * - otofy://share#t=<payload>  or  otofy://share#p=<payload>
 * - otofy://track/<payload>    or  otofy://track/YT/<id>    or  otofy://track?source=YT&id=<id>
 * - otofy://playlist/<payload>
 */
export function parseOtofyShareLink(input: string): ParsedOtofyShareLink | null {
  const raw = (input || '').trim();
  if (!raw) return null;

  const isShareHttp = /^https?:\/\/[^/\s]+\/otofy\/share\.html(?:[?#]|$)/i.test(raw);
  const isOtofyProto = /^otofy:\/\/(?:share|track|playlist)(?:[/?#]|$)/i.test(raw);
  if (!isShareHttp && !isOtofyProto) return null;

  try {
    const parsed = new URL(raw);
    const hashRaw = parsed.hash ? parsed.hash.replace(/^#/, '') : '';
    const hashParams = new URLSearchParams(hashRaw);
    const searchParams = parsed.searchParams;

    // 1. Track via #t=<payload> or #t=YT:<id> or ?t=...
    const trackToken = hashParams.get('t') || searchParams.get('t');
    if (trackToken) {
      const colonIdx = trackToken.indexOf(':');
      if (colonIdx > 0 && colonIdx <= 3) {
        const prefix = trackToken.slice(0, colonIdx).toUpperCase();
        if (prefix === 'YT' || prefix === 'SC') {
          const sid = decodeURIComponent(trackToken.slice(colonIdx + 1)).trim();
          if (sid) return { kind: 'track', source: prefix, sourceId: sid };
        }
      }
      const decodedTrack = decodeCompactTrackPayload(trackToken);
      if (decodedTrack) {
        return {
          kind: 'track',
          source: decodedTrack.source,
          sourceId: decodedTrack.sourceId,
          track: decodedTrack,
        };
      }
    }

    // 2. Track via otofy://track/<payload> or otofy://track/YT/<id> or otofy://track?source=YT&id=<id>
    if (parsed.protocol === 'otofy:' && parsed.hostname === 'track') {
      const parts = parsed.pathname.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
      if (parts.length === 1 && !searchParams.get('id')) {
        const decodedTrack = decodeCompactTrackPayload(decodeURIComponent(parts[0]));
        if (decodedTrack) {
          return {
            kind: 'track',
            source: decodedTrack.source,
            sourceId: decodedTrack.sourceId,
            track: decodedTrack,
          };
        }
      }
      const srcRaw = (parts[0] || searchParams.get('source') || 'YT').toUpperCase();
      const sid = decodeURIComponent(parts[1] || searchParams.get('id') || '').trim();
      if (sid) {
        return { kind: 'track', source: srcRaw === 'SC' ? 'SC' : 'YT', sourceId: sid };
      }
    }

    // 3. Playlist via ?p=<shortId>, #p=<payload>, or otofy://playlist/<shortId|payload>
    const plPayload =
      hashParams.get('p') ||
      searchParams.get('p') ||
      (parsed.protocol === 'otofy:' && parsed.hostname === 'playlist'
        ? parsed.pathname.replace(/^\/+|\/+$/g, '').trim()
        : '');
    if (plPayload) {
      if (/^[a-zA-Z0-9_-]{6,16}$/.test(plPayload)) {
        return { kind: 'playlist_id', id: plPayload };
      }
      const decoded = decodeCompactPlaylistPayload(plPayload);
      if (decoded && decoded.tracks.length > 0) {
        return { kind: 'playlist', data: decoded };
      }
    }
  } catch {
    return null;
  }

  return null;
}
