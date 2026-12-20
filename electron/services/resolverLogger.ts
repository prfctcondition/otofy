import os from 'os';
import dns from 'dns';

export type ResolverLogLevel = 'INFO' | 'OK' | 'WARN' | 'ERROR';
export type ResolverLogCategory = 'YT' | 'SC' | 'NET' | 'CACHE' | 'AUDIO';

export interface ResolverLogEntry {
  id: number;
  ts: number;
  timeStr: string;
  level: ResolverLogLevel;
  category: ResolverLogCategory;
  reqId?: number;
  track?: string;
  stage: string;
  detail: string;
}

export interface ResolverLogStats {
  total: number;
  okCount: number;
  errorCount: number;
  warnCount: number;
  gv403Count: number;
  lastErrorAt: number | null;
}

const MAX_LOG_ENTRIES = 400;

class ResolverLogger {
  private entries: ResolverLogEntry[] = [];
  private seq = 0;
  private reqSeq = 0;
  private okCount = 0;
  private errorCount = 0;
  private warnCount = 0;
  private gv403Count = 0;
  private lastErrorAt: number | null = null;
  private healthSnapshotProvider: (() => Record<string, unknown>) | null = null;

  public nextRequestId(): number {
    return ++this.reqSeq;
  }

  public setHealthSnapshotProvider(fn: () => Record<string, unknown>): void {
    this.healthSnapshotProvider = fn;
  }

  private formatTime(ms: number): string {
    const d = new Date(ms);
    const pad = (n: number, w = 2) => String(n).padStart(w, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
  }

  public log(
    level: ResolverLogLevel,
    category: ResolverLogCategory,
    stage: string,
    detail: string,
    opts?: { reqId?: number; track?: string }
  ): void {
    const now = Date.now();
    const entry: ResolverLogEntry = {
      id: ++this.seq,
      ts: now,
      timeStr: this.formatTime(now),
      level,
      category,
      reqId: opts?.reqId,
      track: opts?.track,
      stage,
      detail,
    };
    this.entries.push(entry);
    if (this.entries.length > MAX_LOG_ENTRIES) {
      this.entries.shift();
    }

    if (level === 'OK') this.okCount++;
    if (level === 'ERROR') {
      this.errorCount++;
      this.lastErrorAt = now;
    }
    if (level === 'WARN') this.warnCount++;
    if (stage === 'GV_403') this.gv403Count++;
  }

  public sanitizeStreamUrlForLog(url: string): string {
    try {
      const u = new URL(url);
      const itag = u.searchParams.get('itag') || '-';
      const client = u.searchParams.get('c') || '-';
      const expire = u.searchParams.get('expire');
      const expRemSec = expire
        ? Math.round((parseInt(expire, 10) * 1000 - Date.now()) / 1000)
        : null;
      return `${u.hostname} itag=${itag} c=${client}${expRemSec !== null ? ` expIn=${expRemSec}s` : ''}`;
    } catch {
      return '<invalid-url>';
    }
  }

  public getEntries(limit = 100): ResolverLogEntry[] {
    if (limit <= 0 || limit >= this.entries.length) {
      return [...this.entries];
    }
    return this.entries.slice(-limit);
  }

  public getStats(): ResolverLogStats {
    return {
      total: this.entries.length,
      okCount: this.okCount,
      errorCount: this.errorCount,
      warnCount: this.warnCount,
      gv403Count: this.gv403Count,
      lastErrorAt: this.lastErrorAt,
    };
  }

  public clear(): void {
    this.entries = [];
    this.okCount = 0;
    this.errorCount = 0;
    this.warnCount = 0;
    this.gv403Count = 0;
    this.lastErrorAt = null;
  }

  private formatLine(e: ResolverLogEntry): string {
    const reqPart = e.reqId !== undefined ? ` [#${e.reqId}]` : '';
    const trackPart = e.track ? ` {${e.track}}` : '';
    return `[${e.timeStr}] [${e.level.padEnd(5)}] [${e.category.padEnd(5)}] [${e.stage}]${reqPart}${trackPart} ${e.detail}`;
  }

  public async formatDiagnosticReport(
    appVersion: string,
    networkEnv?: {
      resolveProxy?: (url: string) => Promise<string>;
      probeFetch?: typeof fetch;
    }
  ): Promise<string> {
    const now = new Date();
    const stats = this.getStats();
    const health = this.healthSnapshotProvider ? this.healthSnapshotProvider() : {};

    // 1. Collect network interfaces (detects VPN / TUN / WireGuard / Wintun / Sing-box / TAP adapters)
    const vpnKeywords = /tun|tap|wg|wireguard|wintun|vpn|nekobox|sing-?box|xray|v2ray|clash|amnezia|tailscale|zerotier|radmin|openvpn|nord|proton|mullvad|cloudflare|warp|outline|adguard/i;
    const adapters: string[] = [];
    const detectedVpnAdapters: string[] = [];
    try {
      const ifaces = os.networkInterfaces();
      for (const [name, addrs] of Object.entries(ifaces)) {
        if (!addrs) continue;
        const nonInternal = addrs.filter((a) => !a.internal);
        if (nonInternal.length === 0) continue;
        const families = nonInternal.map((a) => `${a.family}:${a.cidr || a.address}`).join(', ');
        const isVpn = vpnKeywords.test(name);
        if (isVpn) detectedVpnAdapters.push(name);
        adapters.push(`  - ${name}${isVpn ? ' [VPN/TUN]' : ''}: ${families}`);
      }
    } catch (e: any) {
      adapters.push(`  (failed to enumerate interfaces: ${e?.message || e})`);
    }

    // 2. System DNS servers
    let dnsServers = 'unknown';
    try {
      dnsServers = dns.getServers().join(', ') || '(none)';
    } catch {}

    // 3. Electron Chromium Proxy resolution for key streaming domains
    const proxyLines: string[] = [];
    const proxyTargets = [
      'https://www.youtube.com',
      'https://music.youtube.com',
      'https://rr1---sn-4g5e6nze.googlevideo.com',
      'https://api-v2.soundcloud.com',
      'https://otofy-cloud.otofy.workers.dev',
    ];
    if (networkEnv?.resolveProxy) {
      const proxyResults = await Promise.all(
        proxyTargets.map(async (u) => {
          try {
            const p = await networkEnv.resolveProxy!(u);
            return `  - ${new URL(u).hostname}: ${p || 'DIRECT'}`;
          } catch (e: any) {
            return `  - ${new URL(u).hostname}: ERR (${e?.message || e})`;
          }
        })
      );
      proxyLines.push(...proxyResults);
    }

    // 4. Live 2.5s connectivity probes (detects DPI reset, TLS block, proxy failure, offline)
    const probeLines: string[] = [];
    const probeTargets = [
      { label: 'YouTube (204)', url: 'https://www.youtube.com/generate_204' },
      { label: 'YouTube Music', url: 'https://music.youtube.com/' },
      { label: 'SoundCloud API', url: 'https://soundcloud.com/' },
      { label: 'Otofy Cloud', url: 'https://otofy-cloud.otofy.workers.dev/health' },
    ];
    if (networkEnv?.probeFetch) {
      const probeResults = await Promise.all(
        probeTargets.map(async (t) => {
          const t0 = Date.now();
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 2800);
          try {
            const res = await networkEnv.probeFetch!(t.url, { method: 'HEAD', signal: ctrl.signal });
            res.body?.cancel().catch(() => {});
            return `  - ${t.label.padEnd(16)}: HTTP ${res.status} (${Date.now() - t0}ms)`;
          } catch (e: any) {
            const code = e?.cause?.code || e?.code || e?.name || 'ERR';
            const msg = e?.message || String(e);
            return `  - ${t.label.padEnd(16)}: FAILED (${Date.now() - t0}ms) [${code}] ${msg}`;
          } finally {
            clearTimeout(timer);
          }
        })
      );
      probeLines.push(...probeResults);
    }

    const lines: string[] = [
      '========================================================================',
      '               OTOFY PLAYBACK & RESOLVER DIAGNOSTIC LOG                 ',
      '========================================================================',
      `Exported At   : ${now.toISOString()} (Local: ${now.toLocaleString()})`,
      `Otofy Version : v${appVersion}`,
      `Platform      : ${os.platform()} ${os.release()} (${os.arch()})`,
      `Node/Electron : Node ${process.versions.node} / Electron ${process.versions.electron || 'N/A'}`,
      `Summary Stats : buffered=${stats.total} ok=${stats.okCount} warn=${stats.warnCount} error=${stats.errorCount} gv403=${stats.gv403Count}`,
      `YT Health     : ${JSON.stringify(health)}`,
      '========================================================================',
      '',
      '--- NETWORK & VPN ENVIRONMENT ------------------------------------------',
      `DNS Servers   : ${dnsServers}`,
      `VPN Adapters  : ${detectedVpnAdapters.length > 0 ? detectedVpnAdapters.join(', ') : '(none detected by adapter name)'}`,
      'Active Interfaces:',
      ...(adapters.length > 0 ? adapters : ['  (none)']),
      ...(proxyLines.length > 0 ? ['', 'Chromium Proxy Resolution:', ...proxyLines] : []),
      ...(probeLines.length > 0 ? ['', 'Live Connectivity Probes:', ...probeLines] : []),
      '',
    ];

    const issues = this.entries.filter((e) => e.level === 'ERROR' || e.level === 'WARN').slice(-25);
    if (issues.length > 0) {
      lines.push('--- RECENT WARNINGS & ERRORS (LAST 25) ---------------------------------');
      for (const e of issues) {
        lines.push(this.formatLine(e));
      }
      lines.push('');
    }

    lines.push(`--- FULL CHRONOLOGICAL TIMELINE (${this.entries.length} ENTRIES) -----------------------`);
    if (this.entries.length === 0) {
      lines.push('(No resolver or playback activity recorded yet in this session.)');
    } else {
      for (const e of this.entries) {
        lines.push(this.formatLine(e));
      }
    }
    lines.push('');
    lines.push('=== END OF REPORT ===');
    return lines.join('\n');
  }
}

export const resolverLogger = new ResolverLogger();
export default resolverLogger;
