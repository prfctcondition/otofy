import { ListenRoomDO } from './ListenRoomDO';
import { UserSyncDO } from './UserSyncDO';

export { ListenRoomDO, UserSyncDO };

export interface Env {
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  JOIN_BASE_URL: string;
  LISTEN_ROOM: DurableObjectNamespace<ListenRoomDO>;
  USER_SYNC: DurableObjectNamespace<UserSyncDO>;
}

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Device-Id',
};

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

async function fetchSupabaseUser(env: Env, jwt: string): Promise<{ id: string; email?: string; user_metadata?: any } | null> {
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
        version: '1.2.1',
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
      return jsonResponse({
        id: user.id,
        email: user.email,
        username: user.user_metadata?.username || user.user_metadata?.full_name || user.email?.split('@')[0] || 'User',
        avatarUrl: user.user_metadata?.avatar_url || null,
      });
    }

    if (path === '/v1/auth/discord' && request.method === 'GET') {
      const redirectTo = url.searchParams.get('redirect_to') || `${env.JOIN_BASE_URL.replace(/join\.html$/, 'auth.html')}`;
      const oauthUrl = `${env.SUPABASE_URL}/auth/v1/authorize?provider=discord&redirect_to=${encodeURIComponent(redirectTo)}`;
      return Response.redirect(oauthUrl, 302);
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

    // 4. Listen Together Room Endpoints (/v1/room/:token/info & /v1/room/:token/ws)
    const roomMatch = path.match(/^\/v1\/room\/([^/]+)\/(info|ws)$/);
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
      if (action === 'ws') {
        return roomStub.fetch(request);
      }
    }

    return jsonResponse({ error: 'Not Found' }, 404);
  },
};
