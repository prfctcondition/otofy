import { ListenRoomDO } from './ListenRoomDO';
import { UserSyncDO } from './UserSyncDO';

export { ListenRoomDO, UserSyncDO };

export interface Env {
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  JOIN_BASE_URL: string;
  GOOGLE_OAUTH_CLIENT_ID?: string;
  GOOGLE_OAUTH_CLIENT_SECRET?: string;
  LISTEN_ROOM: DurableObjectNamespace<ListenRoomDO>;
  USER_SYNC: DurableObjectNamespace<UserSyncDO>;
}

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Device-Id',
};

const MAX_AVATAR_BYTES = 128 * 1024; // 128 KB max for 512x512 WebP

function isValidWebP(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 12) return false;
  // RIFF....WEBP
  return (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  );
}

function isValidUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
    },
  });
}

function extractBearerToken(request: Request, url: URL): string | null {
  const auth = request.headers.get('Authorization');
  if (auth && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim() || null;
  }
  const qToken = url.searchParams.get('token');
  return qToken ? qToken.trim() : null;
}

async function fetchSupabaseUser(
  env: Env,
  jwt: string
): Promise<{ id: string; email?: string; user_metadata?: any; app_metadata?: any } | null> {
  const res = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${jwt}`,
    },
  });
  if (!res.ok) return null;
  const user = (await res.json()) as any;
  if (!user?.id) return null;
  return user;
}

function sanitizeRoomToken(raw: string): string | null {
  const cleaned = raw.trim();
  if (!/^[a-zA-Z0-9_-]{6,32}$/.test(cleaned)) return null;
  return cleaned;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    // 1. Health & Supabase Keep-Alive
    if (path === '/' || path === '/health') {
      let dbOk: boolean | undefined;
      if (url.searchParams.get('pingDb') === '1') {
        try {
          const r = await fetch(`${env.SUPABASE_URL}/rest/v1/`, {
            headers: { apikey: env.SUPABASE_ANON_KEY },
          });
          dbOk = r.ok;
        } catch {
          dbOk = false;
        }
      }
      return jsonResponse({
        ok: true,
        service: 'otofy-cloud',
        version: '1.2.6',
        serverNowMs: Date.now(),
        ...(dbOk !== undefined ? { dbOk } : {}),
      });
    }

    // 1.5 Edge-cached latest GitHub release proxy (avoids api.github.com 60/hr IP rate limit for RU/VPN users)
    if (path === '/v1/update/latest' && request.method === 'GET') {
      try {
        const ghRes = await fetch('https://api.github.com/repos/prfctcondition/otofy/releases/latest', {
          headers: {
            'User-Agent': 'Otofy-Cloud-Updater/1.2.0',
            Accept: 'application/vnd.github.v3+json',
          },
          cf: { cacheTtl: 300, cacheEverything: true } as any,
        });
        if (!ghRes.ok) {
          return jsonResponse({ error: `GitHub returned ${ghRes.status}` }, ghRes.status);
        }
        const data: any = await ghRes.json();
        return new Response(JSON.stringify(data), {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'public, max-age=300',
            ...CORS_HEADERS,
          },
        });
      } catch (err: any) {
        return jsonResponse({ error: err?.message || 'Failed to fetch latest release' }, 502);
      }
    }

    // 1.6 Google OAuth 2.0 PKCE Proxy for YouTube Data API v3 (keeps Client ID & Secret strictly server-side)
    if (path === '/v1/oauth/google/config' && request.method === 'GET') {
      const configured = Boolean(env.GOOGLE_OAUTH_CLIENT_ID && env.GOOGLE_OAUTH_CLIENT_SECRET);
      if (!configured) {
        return jsonResponse({ enabled: false, error: 'Google OAuth is not configured on server' }, 503);
      }
      return jsonResponse({
        enabled: true,
        clientId: env.GOOGLE_OAUTH_CLIENT_ID,
      });
    }

    if (path === '/v1/oauth/google/exchange' && request.method === 'POST') {
      if (!env.GOOGLE_OAUTH_CLIENT_ID || !env.GOOGLE_OAUTH_CLIENT_SECRET) {
        return jsonResponse({ error: 'Google OAuth is not configured on server' }, 503);
      }
      try {
        const body = (await request.json()) as {
          code?: string;
          codeVerifier?: string;
          redirectUri?: string;
        };
        const code = (body.code || '').trim();
        const codeVerifier = (body.codeVerifier || '').trim();
        const redirectUri = (body.redirectUri || '').trim();
        if (!code || !codeVerifier || !/^http:\/\/127\.0\.0\.1:\d{4,5}\/oauth\/google\/callback$/.test(redirectUri)) {
          return jsonResponse({ error: 'Invalid OAuth exchange parameters' }, 400);
        }

        const params = new URLSearchParams({
          client_id: env.GOOGLE_OAUTH_CLIENT_ID,
          client_secret: env.GOOGLE_OAUTH_CLIENT_SECRET,
          code,
          code_verifier: codeVerifier,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
        });

        const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: params.toString(),
        });
        const tokenData = (await tokenRes.json()) as any;
        if (!tokenRes.ok || !tokenData?.access_token) {
          return jsonResponse(
            { error: tokenData?.error_description || tokenData?.error || 'Token exchange failed' },
            tokenRes.status || 400
          );
        }
        return jsonResponse({
          access_token: tokenData.access_token,
          refresh_token: tokenData.refresh_token,
          expires_in: tokenData.expires_in,
          scope: tokenData.scope,
          token_type: tokenData.token_type,
        });
      } catch (err: any) {
        return jsonResponse({ error: err?.message || 'OAuth exchange error' }, 400);
      }
    }

    if (path === '/v1/oauth/google/refresh' && request.method === 'POST') {
      if (!env.GOOGLE_OAUTH_CLIENT_ID || !env.GOOGLE_OAUTH_CLIENT_SECRET) {
        return jsonResponse({ error: 'Google OAuth is not configured on server' }, 503);
      }
      try {
        const body = (await request.json()) as { refreshToken?: string };
        const refreshToken = (body.refreshToken || '').trim();
        if (!refreshToken) {
          return jsonResponse({ error: 'Missing refreshToken' }, 400);
        }

        const params = new URLSearchParams({
          client_id: env.GOOGLE_OAUTH_CLIENT_ID,
          client_secret: env.GOOGLE_OAUTH_CLIENT_SECRET,
          refresh_token: refreshToken,
          grant_type: 'refresh_token',
        });

        const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: params.toString(),
        });
        const tokenData = (await tokenRes.json()) as any;
        if (!tokenRes.ok || !tokenData?.access_token) {
          return jsonResponse(
            { error: tokenData?.error_description || tokenData?.error || 'Token refresh failed' },
            tokenRes.status || 400
          );
        }
        return jsonResponse({
          access_token: tokenData.access_token,
          expires_in: tokenData.expires_in,
          scope: tokenData.scope,
          token_type: tokenData.token_type,
        });
      } catch (err: any) {
        return jsonResponse({ error: err?.message || 'OAuth refresh error' }, 400);
      }
    }

    // 2. Auth Endpoints (Proxy to Supabase Auth so RU clients talk only to Worker)
    if (path === '/v1/auth/register' && request.method === 'POST') {
      try {
        const body = (await request.json()) as { email?: string; password?: string; username?: string };
        const res = await fetch(`${env.SUPABASE_URL}/auth/v1/signup`, {
          method: 'POST',
          headers: {
            apikey: env.SUPABASE_ANON_KEY,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            email: body.email,
            password: body.password,
            data: body.username ? { username: body.username } : undefined,
          }),
        });
        const data = await res.json();
        return jsonResponse(data, res.status);
      } catch (err: any) {
        return jsonResponse({ error: err?.message || 'Registration failed' }, 400);
      }
    }

    if (path === '/v1/auth/login' && request.method === 'POST') {
      try {
        const body = (await request.json()) as { email?: string; password?: string };
        const res = await fetch(`${env.SUPABASE_URL}/auth/v1/token?grant_type=password`, {
          method: 'POST',
          headers: {
            apikey: env.SUPABASE_ANON_KEY,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            email: body.email,
            password: body.password,
          }),
        });
        const data = await res.json();
        return jsonResponse(data, res.status);
      } catch (err: any) {
        return jsonResponse({ error: err?.message || 'Login failed' }, 400);
      }
    }

    if (path === '/v1/auth/refresh' && request.method === 'POST') {
      try {
        const body = (await request.json()) as { refresh_token?: string };
        const res = await fetch(`${env.SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
          method: 'POST',
          headers: {
            apikey: env.SUPABASE_ANON_KEY,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ refresh_token: body.refresh_token }),
        });
        const data = await res.json();
        return jsonResponse(data, res.status);
      } catch (err: any) {
        return jsonResponse({ error: err?.message || 'Refresh failed' }, 400);
      }
    }

    if (path === '/v1/auth/me' && request.method === 'GET') {
      const jwt = extractBearerToken(request, url);
      if (!jwt) return jsonResponse({ error: 'Missing bearer token' }, 401);
      const user = await fetchSupabaseUser(env, jwt);
      if (!user) return jsonResponse({ error: 'Invalid or expired token' }, 401);
      const rawBadge = user.app_metadata?.otofy_badge;
      const badge: 'creator' | 'crimson' | null =
        rawBadge === 'creator' || rawBadge === 'crimson' ? rawBadge : null;
      return jsonResponse({
        id: user.id,
        email: user.email,
        username: user.user_metadata?.username || user.user_metadata?.full_name || user.email?.split('@')[0] || 'User',
        avatarUrl: user.user_metadata?.avatar_url || null,
        badge,
      });
    }

    if (path === '/v1/auth/discord' && request.method === 'GET') {
      const redirectTo = url.searchParams.get('redirect_to') || `${env.JOIN_BASE_URL.replace(/join\.html$/, 'auth.html')}`;
      const oauthUrl = `${env.SUPABASE_URL}/auth/v1/authorize?provider=discord&redirect_to=${encodeURIComponent(redirectTo)}`;
      return Response.redirect(oauthUrl, 302);
    }

    // 2.4 Profile Display Name Update
    if (path === '/v1/profile/username' && (request.method === 'PATCH' || request.method === 'POST')) {
      const jwt = extractBearerToken(request, url);
      if (!jwt) return jsonResponse({ error: 'Unauthorized' }, 401);
      const user = await fetchSupabaseUser(env, jwt);
      if (!user?.id) return jsonResponse({ error: 'Invalid or expired token' }, 401);

      const body = await request.json().catch(() => null) as { username?: string } | null;
      const cleanName = typeof body?.username === 'string' ? body.username.trim().replace(/\s+/g, ' ') : '';
      if (cleanName.length < 2 || cleanName.length > 32) {
        return jsonResponse({ error: 'Display name must be between 2 and 32 characters' }, 400);
      }

      const updateRes = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
        method: 'PUT',
        headers: {
          apikey: env.SUPABASE_ANON_KEY,
          Authorization: `Bearer ${jwt}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ data: { username: cleanName } }),
      });

      if (!updateRes.ok) {
        const errBody = await updateRes.text().catch(() => '');
        return jsonResponse({ error: `Failed to update display name: ${updateRes.status} ${errBody}` }, 502);
      }

      return jsonResponse({ ok: true, username: cleanName });
    }

    // 2.5 Profile Avatar Upload / Delete / Edge-Cached Serve (WebP stored in UserSyncDO SQLite)
    if (path === '/v1/profile/avatar' && request.method === 'POST') {
      const jwt = extractBearerToken(request, url);
      if (!jwt) return jsonResponse({ error: 'Unauthorized' }, 401);
      const user = await fetchSupabaseUser(env, jwt);
      if (!user?.id) return jsonResponse({ error: 'Invalid or expired token' }, 401);

      const buf = await request.arrayBuffer();
      if (buf.byteLength === 0 || buf.byteLength > MAX_AVATAR_BYTES) {
        return jsonResponse({ error: `Avatar must be between 1 byte and ${MAX_AVATAR_BYTES} bytes` }, 400);
      }
      const bytes = new Uint8Array(buf);
      if (!isValidWebP(bytes)) {
        return jsonResponse({ error: 'Avatar must be a valid WebP image' }, 400);
      }

      const syncStub = env.USER_SYNC.getByName(user.id);
      await syncStub.saveAvatar(bytes);

      const avatarUrl = `${url.origin}/v1/avatars/${user.id}?v=${Date.now()}`;
      const updateRes = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
        method: 'PUT',
        headers: {
          apikey: env.SUPABASE_ANON_KEY,
          Authorization: `Bearer ${jwt}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ data: { avatar_url: avatarUrl } }),
      });

      if (!updateRes.ok) {
        const errBody = await updateRes.text().catch(() => '');
        return jsonResponse({ error: `Failed to save avatar metadata: ${updateRes.status} ${errBody}` }, 502);
      }

      return jsonResponse({ ok: true, avatarUrl, bytes: bytes.byteLength });
    }

    if (path === '/v1/profile/avatar' && request.method === 'DELETE') {
      const jwt = extractBearerToken(request, url);
      if (!jwt) return jsonResponse({ error: 'Unauthorized' }, 401);
      const user = await fetchSupabaseUser(env, jwt);
      if (!user?.id) return jsonResponse({ error: 'Invalid or expired token' }, 401);

      const syncStub = env.USER_SYNC.getByName(user.id);
      await syncStub.deleteAvatar();

      await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
        method: 'PUT',
        headers: {
          apikey: env.SUPABASE_ANON_KEY,
          Authorization: `Bearer ${jwt}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ data: { avatar_url: null } }),
      }).catch(() => {});

      return jsonResponse({ ok: true, avatarUrl: null });
    }

    const avatarMatch = path.match(/^\/v1\/avatars\/([^/]+)$/);
    if (avatarMatch && request.method === 'GET') {
      const targetUserId = decodeURIComponent(avatarMatch[1]).trim();
      if (!isValidUuid(targetUserId)) {
        return new Response('Invalid avatar ID', { status: 400, headers: CORS_HEADERS });
      }

      const cache = (caches as unknown as { default: Cache }).default;
      const cacheKey = new Request(url.toString(), { method: 'GET' });
      const cached = await cache.match(cacheKey);
      if (cached) return cached;

      const syncStub = env.USER_SYNC.getByName(targetUserId);
      const bytes = await syncStub.getAvatar();
      if (!bytes || bytes.byteLength === 0) {
        return new Response('Avatar not found', { status: 404, headers: CORS_HEADERS });
      }

      const hasVersion = url.searchParams.has('v');
      const response = new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': 'image/webp',
          'Cache-Control': hasVersion ? 'public, max-age=31536000, immutable' : 'public, max-age=300',
          'Cross-Origin-Resource-Policy': 'cross-origin',
          ...CORS_HEADERS,
        },
      });
      await cache.put(cacheKey, response.clone()).catch(() => {});
      return response;
    }

    // 3. Delta Sync Endpoints
    if (path === '/v1/sync/push' && request.method === 'POST') {
      const jwt = extractBearerToken(request, url);
      if (!jwt) return jsonResponse({ error: 'Unauthorized' }, 401);

      let body: { ops?: unknown[]; deviceId?: string };
      try {
        body = (await request.json()) as { ops?: unknown[]; deviceId?: string };
      } catch {
        return jsonResponse({ error: 'Invalid JSON body' }, 400);
      }
      if (!Array.isArray(body.ops)) {
        return jsonResponse({ error: 'ops must be an array' }, 400);
      }

      const rpcRes = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/push_sync_batch`, {
        method: 'POST',
        headers: {
          apikey: env.SUPABASE_ANON_KEY,
          Authorization: `Bearer ${jwt}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ p_ops: body.ops }),
      });

      const rpcData = (await rpcRes.json()) as any;
      if (!rpcRes.ok) {
        return jsonResponse(rpcData, rpcRes.status);
      }

      // Notify user's other connected devices via UserSyncDO
      const rev = typeof rpcData?.rev === 'number' ? rpcData.rev : Number(rpcData?.rev || 0);
      if (rev > 0) {
        const user = await fetchSupabaseUser(env, jwt);
        if (user?.id) {
          const senderDeviceId = body.deviceId || request.headers.get('X-Device-Id') || undefined;
          const syncStub = env.USER_SYNC.getByName(user.id);
          await syncStub.notifyRevision(rev, senderDeviceId);
        }
      }

      return jsonResponse({ ok: true, rev });
    }

    if (path === '/v1/sync/pull' && request.method === 'GET') {
      const jwt = extractBearerToken(request, url);
      if (!jwt) return jsonResponse({ error: 'Unauthorized' }, 401);
      const sinceRev = Math.max(0, parseInt(url.searchParams.get('since_rev') || '0', 10) || 0);

      const rpcRes = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/pull_sync_delta`, {
        method: 'POST',
        headers: {
          apikey: env.SUPABASE_ANON_KEY,
          Authorization: `Bearer ${jwt}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ p_since_rev: sinceRev }),
      });

      const rpcData = await rpcRes.json();
      return jsonResponse(rpcData, rpcRes.status);
    }

    if (path === '/v1/sync/ws') {
      const jwt = extractBearerToken(request, url);
      if (!jwt) return jsonResponse({ error: 'Unauthorized' }, 401);
      const user = await fetchSupabaseUser(env, jwt);
      if (!user) return jsonResponse({ error: 'Invalid token' }, 401);
      const syncStub = env.USER_SYNC.getByName(user.id);
      return syncStub.fetch(request);
    }

    // 4. Listen Together Room Endpoints (/v1/room/:token/info, /ws, /close)
    const roomMatch = path.match(/^\/v1\/room\/([^/]+)\/(info|ws|close)$/);
    if (roomMatch) {
      const roomToken = sanitizeRoomToken(decodeURIComponent(roomMatch[1]));
      if (!roomToken) {
        return jsonResponse({ error: 'Invalid room token' }, 400);
      }
      const action = roomMatch[2];
      const roomStub = env.LISTEN_ROOM.getByName(roomToken);

      if (action === 'info' && request.method === 'GET') {
        const info = await roomStub.getPublicInfo();
        return jsonResponse(info);
      }
      if (action === 'close' && request.method === 'POST') {
        const body = await request.json().catch(() => null) as { clientId?: string } | null;
        const clientId = typeof body?.clientId === 'string' ? body.clientId : '';
        const res = await roomStub.closeByHost(clientId);
        return jsonResponse(res);
      }
      if (action === 'ws') {
        return roomStub.fetch(request);
      }
    }

    // 5. Short Share Links via Cloudflare Durable Object SQLite (zero Supabase changes)
    if (path === '/v1/share/playlist' && request.method === 'POST') {
      const contentLen = parseInt(request.headers.get('content-length') || '0', 10);
      if (contentLen > 384 * 1024) {
        return jsonResponse({ error: 'Playlist payload too large' }, 413);
      }

      let body: any;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: 'Invalid JSON body' }, 400);
      }

      const title = typeof body?.title === 'string' ? body.title.trim().slice(0, 200) : '';
      const creator = typeof body?.creator === 'string' && body.creator.trim() ? body.creator.trim().slice(0, 120) : 'Otofy';
      const artworkUrl =
        typeof body?.artworkUrl === 'string' && body.artworkUrl.trim()
          ? body.artworkUrl.trim().slice(0, 500)
          : undefined;
      const rawTracks = Array.isArray(body?.tracks) ? body.tracks.slice(0, 1200) : [];

      if (!title || rawTracks.length === 0) {
        return jsonResponse({ error: 'Playlist must have a title and at least one track' }, 400);
      }

      const compactTracks = rawTracks
        .map((t: any) => {
          const src = t?.source === 'SC' ? 'SC' : 'YT';
          const sid = typeof t?.sourceId === 'string' && t.sourceId.trim() ? t.sourceId.trim().slice(0, 64) : (typeof t?.id === 'string' ? t.id.trim().slice(0, 64) : '');
          const tTitle = typeof t?.title === 'string' ? t.title.trim().slice(0, 180) : '';
          const tArtist = typeof t?.artist === 'string' ? t.artist.trim().slice(0, 140) : 'Unknown Artist';
          if (!sid || !tTitle) return null;
          const durSec = typeof t?.durationSec === 'number' && Number.isFinite(t.durationSec) && t.durationSec > 0 ? Math.round(t.durationSec) : 0;
          const art =
            typeof t?.artworkUrl === 'string' && t.artworkUrl.trim()
              ? t.artworkUrl.trim().slice(0, 500)
              : undefined;
          return {
            source: src,
            sourceId: sid,
            title: tTitle,
            artist: tArtist,
            durationSec: durSec,
            ...(art ? { artworkUrl: art } : {}),
          };
        })
        .filter(Boolean);

      if (compactTracks.length === 0) {
        return jsonResponse({ error: 'No valid tracks in playlist' }, 400);
      }

      const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
      const rand = new Uint8Array(8);
      crypto.getRandomValues(rand);
      let shortId = '';
      for (let i = 0; i < rand.length; i++) {
        shortId += alphabet[rand[i] % alphabet.length];
      }

      const storedPayload = JSON.stringify({
        version: 2,
        id: shortId,
        title,
        creator,
        ...(artworkUrl ? { artworkUrl } : {}),
        tracks: compactTracks,
        createdAt: Date.now(),
      });

      const shareStub = env.USER_SYNC.getByName(`share:${shortId}`);
      await shareStub.saveSharedPlaylist(storedPayload);

      const shareBase = (env.JOIN_BASE_URL || 'https://prfctcondition.github.io/otofy/join.html').replace(/join\.html$/i, 'share.html');
      return jsonResponse({
        ok: true,
        id: shortId,
        shareUrl: `${shareBase}?p=${shortId}`,
        deepLink: `otofy://playlist/${shortId}`,
      });
    }

    const sharePlaylistMatch = path.match(/^\/v1\/share\/playlist\/([a-zA-Z0-9_-]{6,16})$/);
    if (sharePlaylistMatch && request.method === 'GET') {
      const shortId = sharePlaylistMatch[1];
      const cache = (caches as unknown as { default: Cache }).default;
      const cacheKey = new Request(url.toString(), { method: 'GET' });
      const cached = await cache.match(cacheKey);
      if (cached) return cached;

      const shareStub = env.USER_SYNC.getByName(`share:${shortId}`);
      const storedJson = await shareStub.getSharedPlaylist();
      if (!storedJson) {
        return jsonResponse({ error: 'Playlist not found' }, 404);
      }

      const response = new Response(storedJson, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=86400',
          ...CORS_HEADERS,
        },
      });
      await cache.put(cacheKey, response.clone()).catch(() => {});
      return response;
    }

    // Stateless Track Preview Metadata Helper (for docs/share.html — zero database usage)
    if (path === '/v1/share/track' && request.method === 'GET') {
      const src = (url.searchParams.get('source') || 'YT').toUpperCase() === 'SC' ? 'SC' : 'YT';
      const trackId = (url.searchParams.get('id') || '').trim();
      if (!trackId || trackId.length > 64) {
        return jsonResponse({ error: 'Invalid track id' }, 400);
      }

      const cache = (caches as unknown as { default: Cache }).default;
      const cacheKey = new Request(url.toString(), { method: 'GET' });
      const cached = await cache.match(cacheKey);
      if (cached) return cached;

      if (src === 'YT' && /^[a-zA-Z0-9_-]{11}$/.test(trackId)) {
        try {
          const oRes = await fetch(
            `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${trackId}`)}&format=json`
          );
          if (oRes.ok) {
            const o: any = await oRes.json();
            const title = String(o?.title || 'YouTube Track');
            const artist = String(o?.author_name || 'YouTube Music').replace(/\s*-\s*Topic$/i, '').trim();
            const artworkUrl = `https://i.ytimg.com/vi/${trackId}/hqdefault.jpg`;
            const response = new Response(
              JSON.stringify({ ok: true, source: 'YT', sourceId: trackId, title, artist, artworkUrl }),
              {
                status: 200,
                headers: {
                  'Content-Type': 'application/json; charset=utf-8',
                  'Cache-Control': 'public, max-age=3600',
                  ...CORS_HEADERS,
                },
              }
            );
            await cache.put(cacheKey, response.clone()).catch(() => {});
            return response;
          }
        } catch {}
      }

      return jsonResponse({
        ok: true,
        source: src,
        sourceId: trackId,
        title: src === 'SC' ? 'SoundCloud Track' : 'YouTube Track',
        artist: src === 'SC' ? 'SoundCloud' : 'YouTube Music',
        artworkUrl: src === 'YT' && /^[a-zA-Z0-9_-]{11}$/.test(trackId) ? `https://i.ytimg.com/vi/${trackId}/hqdefault.jpg` : undefined,
      });
    }

    return jsonResponse({ error: 'Not Found' }, 404);
  },
};
