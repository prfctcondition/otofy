export type CoverTier = 'thumb' | 'full';

function fastStableHash(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const p1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const p2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${p1}${p2}`;
}

export function isElectronEnv(): boolean {
  return typeof window !== 'undefined' && Boolean(window.electronAPI);
}

/**
 * Converts a remote or cached artwork URL into an `otofy-art://` URL
 * so Electron serves downscaled, RAM+disk cached artwork without re-fetching.
 */
export function toCoverProtocolUrl(rawUrl?: string | null, tier: CoverTier = 'thumb'): string | undefined {
  if (!rawUrl) return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed) return undefined;

  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return trimmed;
  }

  if (trimmed.startsWith('otofy-art://')) {
    try {
      const parsed = new URL(trimmed);
      const parts = parsed.pathname.replace(/^\/+/, '').split('/');
      const hash = parts[1] || parts[0] || '';
      if (hash) {
        return `otofy-art://img/${tier}/${hash}${parsed.search}`;
      }
    } catch {
      return trimmed;
    }
    return trimmed;
  }

  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    if (!isElectronEnv()) return trimmed;
    const hash = fastStableHash(`${tier}:${trimmed}`);
    return `otofy-art://img/${tier}/${hash}?url=${encodeURIComponent(trimmed)}`;
  }

  return trimmed;
}
