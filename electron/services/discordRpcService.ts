import net from 'net';
import crypto from 'crypto';

const CLIENT_ID = '1547850981117526046';
const GITHUB_REPO_URL = 'https://github.com/prfctcondition/otofy';
const LISTEN_TOGETHER_JOIN_URL = 'https://prfctcondition.github.io/otofy/join.html';
const DEFAULT_ASSET_KEY = 'logo';

// Discord IPC Opcodes
const OPCODE_HANDSHAKE = 0;
const OPCODE_FRAME = 1;
const OPCODE_CLOSE = 2;
const OPCODE_PING = 3;
const OPCODE_PONG = 4;

// Discord IPC / Gateway enforces strict presence rate limits (~5 SET_ACTIVITY per 20s).
// Keep a trailing throttle so rapid track skipping never triggers silent drops.
const RAPID_CHANGE_DEBOUNCE_MS = 700;
const PAUSE_CLEAR_DEBOUNCE_MS = 1500;
const MIN_DISPATCH_INTERVAL_MS = 4000;
const SEEK_DRIFT_THRESHOLD_SEC = 4;
// If Discord hangs proxying an external cover URL via /external-assets, fall back to built-in 'logo'
const EXTERNAL_ASSET_ACK_TIMEOUT_MS = 4000;
const EXTERNAL_ASSET_COOLDOWN_MS = 30 * 1000;

export interface DiscordActivityPayload {
  title?: string;
  artist?: string;
  source?: 'YT' | 'SC' | string;
  durationSec?: number;
  currentSec?: number;
  isPlaying?: boolean;
  artworkUrl?: string;
  activityType?: number;
  listenTogetherToken?: string;
}

interface DispatchedSnapshot {
  isCleared: boolean;
  signature: string;
  startTimestamp: number;
  endTimestamp: number;
  usedFallbackAsset: boolean;
}

class DiscordRpcService {
  private socket: net.Socket | null = null;
  private isConnected = false;
  private isConnecting = false;
  private isHandshakeComplete = false;
  private handshakeFallbackTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private dispatchTimer: NodeJS.Timeout | null = null;
  private lastActivity: DiscordActivityPayload | null = null;
  private lastDispatched: DispatchedSnapshot | null = null;
  private lastDispatchAtMs = 0;
  private readBuffer: Buffer = Buffer.alloc(0);
  private forceFallbackAssetForSignature: string | null = null;
  private pendingAckNonce: string | null = null;
  private pendingAckTimer: NodeJS.Timeout | null = null;
  private externalAssetsCooldownUntil = 0;

  constructor() {
    this.connect();
  }

  private getCandidatePipePaths(): string[] {
    if (process.platform === 'win32') {
      return Array.from({ length: 10 }, (_, i) => `\\\\.\\pipe\\discord-ipc-${i}`);
    }
    const env = process.env;
    const baseDirs = new Set<string>();
    const runtimeDir = (env.XDG_RUNTIME_DIR || '').replace(/\/$/, '');
    if (runtimeDir) {
      baseDirs.add(runtimeDir);
      baseDirs.add(`${runtimeDir}/app/com.discordapp.Discord`); // Flatpak Discord
      baseDirs.add(`${runtimeDir}/app/dev.vencord.Vesktop`);     // Flatpak Vesktop
      baseDirs.add(`${runtimeDir}/snap.discord`);                // Snap Discord
    }
    const tmpDir = (env.TMPDIR || env.TMP || env.TEMP || '/tmp').replace(/\/$/, '');
    if (tmpDir) baseDirs.add(tmpDir);
    baseDirs.add('/tmp');

    const paths: string[] = [];
    for (const dir of baseDirs) {
      for (let i = 0; i < 4; i++) {
        paths.push(`${dir}/discord-ipc-${i}`);
      }
    }
    return paths;
  }

  private connect(pipeIndex = 0): void {
    if (this.isConnected || this.isConnecting) return;
    const candidates = this.getCandidatePipePaths();
    if (pipeIndex >= candidates.length) {
      this.scheduleReconnect(3000);
      return;
    }

    this.isConnecting = true;
    const pipePath = candidates[pipeIndex];

    let socket: net.Socket;
    try {
      socket = net.connect(pipePath);
    } catch {
      this.isConnecting = false;
      if (pipeIndex + 1 < candidates.length) {
        this.connect(pipeIndex + 1);
      } else {
        this.scheduleReconnect(3000);
      }
      return;
    }

    this.socket = socket;
    this.readBuffer = Buffer.alloc(0);

    socket.on('connect', () => {
      this.isConnected = true;
      this.isConnecting = false;
      this.isHandshakeComplete = false;
      this.lastDispatched = null;
      this.sendHandshake();

      // Fallback in case READY frame arrives fragmented or delayed
      if (this.handshakeFallbackTimer) clearTimeout(this.handshakeFallbackTimer);
      this.handshakeFallbackTimer = setTimeout(() => {
        this.handshakeFallbackTimer = null;
        if (this.isConnected && !this.isHandshakeComplete) {
          this.isHandshakeComplete = true;
          this.flushPendingActivity();
        }
      }, 1200);
    });

    socket.on('data', (chunk: Buffer) => {
      this.handleIncomingData(chunk);
    });

    socket.on('error', (err: any) => {
      // If we failed initial pipe probing, try next candidate path
      if (!this.isConnected && pipeIndex + 1 < candidates.length) {
        try {
          socket.removeAllListeners();
          socket.destroy();
        } catch {}
        this.socket = null;
        this.isConnecting = false;
        this.connect(pipeIndex + 1);
      } else {
        this.handleSocketError(err);
      }
    });

    socket.on('close', () => {
      this.handleSocketError();
    });

    socket.on('end', () => {
      this.handleSocketError();
    });
  }

  private handleIncomingData(chunk: Buffer): void {
    try {
      this.readBuffer = Buffer.concat([this.readBuffer, chunk]);
      // Prevent unbounded growth on malformed stream
      if (this.readBuffer.length > 512 * 1024) {
        this.readBuffer = Buffer.alloc(0);
        return;
      }

      while (this.readBuffer.length >= 8) {
        const op = this.readBuffer.readInt32LE(0);
        const len = this.readBuffer.readInt32LE(4);
        if (len < 0 || len > 256 * 1024) {
          this.readBuffer = Buffer.alloc(0);
          return;
        }
        if (this.readBuffer.length < 8 + len) {
          // Wait for remaining bytes of this frame
          return;
        }

        const payloadBuf = this.readBuffer.subarray(8, 8 + len);
        this.readBuffer = this.readBuffer.subarray(8 + len);

        if (op === OPCODE_PING) {
          this.sendPacket(OPCODE_PONG, {});
        } else if (op === OPCODE_CLOSE) {
          console.warn('[DiscordRPC] Received OPCODE_CLOSE from Discord:', payloadBuf.toString('utf8'));
          this.handleSocketError();
          return;
        } else if (op === OPCODE_FRAME) {
          let msg: any = null;
          try {
            msg = JSON.parse(payloadBuf.toString('utf8'));
          } catch {}

          if (msg?.evt === 'READY' || !this.isHandshakeComplete) {
            if (this.handshakeFallbackTimer) {
              clearTimeout(this.handshakeFallbackTimer);
              this.handshakeFallbackTimer = null;
            }
            const wasReady = this.isHandshakeComplete;
            this.isHandshakeComplete = true;
            if (!wasReady) {
              this.flushPendingActivity();
            }
          }

          if (msg?.cmd === 'SET_ACTIVITY' && msg?.nonce && msg.nonce === this.pendingAckNonce) {
            this.clearPendingAck();
          }

          if (msg?.evt === 'ERROR') {
            const code = msg?.data?.code;
            const errMsg = msg?.data?.message || JSON.stringify(msg?.data || {});
            console.warn(`[DiscordRPC] Discord rejected frame (${msg?.cmd || 'unknown'}): code=${code} ${errMsg}`);

            // If Discord rejected a SET_ACTIVITY with an external artwork URL, retry immediately with the built-in 'logo' asset
            if (
              msg?.cmd === 'SET_ACTIVITY' &&
              this.lastDispatched &&
              !this.lastDispatched.isCleared &&
              !this.lastDispatched.usedFallbackAsset &&
              this.lastActivity?.isPlaying
            ) {
              this.clearPendingAck();
              this.forceFallbackAssetForSignature = this.lastDispatched.signature;
              this.externalAssetsCooldownUntil = Date.now() + EXTERNAL_ASSET_COOLDOWN_MS;
              this.lastDispatched = null;
              this.dispatchActivity(this.lastActivity, true);
            }
          }
        }
      }
    } catch {}
  }

  private clearPendingAck(): void {
    this.pendingAckNonce = null;
    if (this.pendingAckTimer) {
      clearTimeout(this.pendingAckTimer);
      this.pendingAckTimer = null;
    }
  }

  private handleSocketError(err?: any): void {
    if (err && err.code !== 'ENOENT' && err.code !== 'ECONNREFUSED') {
      console.warn('[DiscordRPC] Socket disconnected / error:', err?.message || err);
    }

    this.clearPendingAck();
    if (this.handshakeFallbackTimer) {
      clearTimeout(this.handshakeFallbackTimer);
      this.handshakeFallbackTimer = null;
    }

    if (this.socket) {
      try {
        this.socket.removeAllListeners();
        this.socket.destroy();
      } catch {}
      this.socket = null;
    }
    this.readBuffer = Buffer.alloc(0);
    this.isConnected = false;
    this.isConnecting = false;
    this.isHandshakeComplete = false;
    this.lastDispatched = null;

    // Plan automatic reconnection (self-healing backoff)
    this.scheduleReconnect(2500);
  }

  private scheduleReconnect(delayMs = 2500): void {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect(0);
    }, delayMs);
  }

  private sendPacket(opcode: number, payloadObj: any): boolean {
    if (!this.socket || this.socket.destroyed || !this.isConnected) return false;
    try {
      const payloadStr = JSON.stringify(payloadObj);
      const payloadLen = Buffer.byteLength(payloadStr);
      const packet = Buffer.alloc(8 + payloadLen);
      packet.writeInt32LE(opcode, 0);
      packet.writeInt32LE(payloadLen, 4);
      packet.write(payloadStr, 8);

      return this.socket.write(packet, (err) => {
        if (err) {
          console.warn('[DiscordRPC] Write packet failed:', err.message);
          this.handleSocketError(err);
        }
      });
    } catch (err) {
      console.warn('[DiscordRPC] sendPacket failed:', err);
      this.handleSocketError(err);
      return false;
    }
  }

  private sendHandshake(): void {
    this.sendPacket(OPCODE_HANDSHAKE, {
      v: 1,
      client_id: CLIENT_ID,
    });
  }

  private computeSignature(data: DiscordActivityPayload): string {
    const title = (data.title || '').trim();
    const artist = (data.artist || '').trim();
    const artwork = (data.artworkUrl || '').trim();
    const durationSec = Math.max(0, Math.floor(data.durationSec || 0));
    const activityType = typeof data.activityType === 'number' ? data.activityType : 2;
    const ltToken = (data.listenTogetherToken || '').trim();
    return `${title}|${artist}|${artwork}|${durationSec}|${activityType}|${ltToken}`;
  }

  private computeTimestamps(data: DiscordActivityPayload): { startTimestamp: number; endTimestamp: number } {
    const now = Math.floor(Date.now() / 1000);
    const currentSec = Math.max(0, Math.floor(data.currentSec || 0));
    const startTimestamp = Math.max(0, now - currentSec);
    const durationSec = Math.max(0, Math.floor(data.durationSec || 0));
    const endTimestamp = durationSec > 0 ? startTimestamp + durationSec : startTimestamp + 180;
    return { startTimestamp, endTimestamp };
  }

  private isRedundantUpdate(data: DiscordActivityPayload): boolean {
    if (!this.lastDispatched) return false;

    const wantsClear = !data.title || !data.isPlaying;
    if (wantsClear) {
      return this.lastDispatched.isCleared;
    }

    if (this.lastDispatched.isCleared) return false;

    const sig = this.computeSignature(data);
    if (sig !== this.lastDispatched.signature) return false;

    // Periodic 5s syncs while playing normally produce the exact same startTimestamp (±1s jitter).
    // Only re-send SET_ACTIVITY if the user actually seeked (drift >= SEEK_DRIFT_THRESHOLD_SEC).
    const { startTimestamp, endTimestamp } = this.computeTimestamps(data);
    const startDrift = Math.abs(startTimestamp - this.lastDispatched.startTimestamp);
    const endDrift = Math.abs(endTimestamp - this.lastDispatched.endTimestamp);
    return startDrift < SEEK_DRIFT_THRESHOLD_SEC && endDrift < SEEK_DRIFT_THRESHOLD_SEC;
  }

  private scheduleDispatch(baseDelayMs: number): void {
    if (this.dispatchTimer) {
      clearTimeout(this.dispatchTimer);
      this.dispatchTimer = null;
    }

    // Respect Discord's SET_ACTIVITY rate limit by pacing consecutive dispatches
    const elapsedSinceLast = Date.now() - this.lastDispatchAtMs;
    const paceWaitMs = Math.max(0, MIN_DISPATCH_INTERVAL_MS - elapsedSinceLast);
    const delayMs = Math.max(baseDelayMs, paceWaitMs);

    this.dispatchTimer = setTimeout(() => {
      this.dispatchTimer = null;
      this.flushPendingActivity();
    }, delayMs);
  }

  private flushPendingActivity(): void {
    const data = this.lastActivity;
    if (!this.isConnected || !this.socket || this.socket.destroyed) {
      if (!this.isConnecting) this.connect(0);
      return;
    }
    if (!this.isHandshakeComplete) {
      return;
    }

    if (!data || !data.title || !data.isPlaying) {
      if (this.lastDispatched && !this.lastDispatched.isCleared) {
        this.sendClearFrame();
      }
      return;
    }

    if (this.isRedundantUpdate(data)) {
      return;
    }

    this.dispatchActivity(data);
  }

  /**
   * Smart deduplicated & rate-limit-paced presence update.
   * Ignores redundant periodic heartbeats, absorbs rapid track skips, and avoids
   * flickering/clearing on brief pauses or track transitions.
   */
  public updatePresence(data: DiscordActivityPayload): void {
    this.lastActivity = data;

    if (!this.isConnected || !this.socket || this.socket.destroyed) {
      if (!this.isConnecting) this.connect(0);
      return;
    }

    // If nothing has actually changed compared to what Discord already displays,
    // do not reset pending timers or waste Discord IPC rate-limit budget.
    if (!this.dispatchTimer && this.isRedundantUpdate(data)) {
      return;
    }

    const wantsClear = !data.title || !data.isPlaying;
    if (wantsClear) {
      // Delay clear slightly so track switches / brief pauses don't flicker or burn rate limit
      this.scheduleDispatch(PAUSE_CLEAR_DEBOUNCE_MS);
      return;
    }

    this.scheduleDispatch(RAPID_CHANGE_DEBOUNCE_MS);
  }

  private sanitizeArtworkUrl(
    rawArtwork: string,
    signature: string,
    forceFallback = false
  ): { url: string; usedFallback: boolean } {
    if (
      forceFallback ||
      this.forceFallbackAssetForSignature === signature ||
      Date.now() < this.externalAssetsCooldownUntil
    ) {
      return { url: DEFAULT_ASSET_KEY, usedFallback: true };
    }
    const trimmed = rawArtwork.trim();
    if (!trimmed) return { url: DEFAULT_ASSET_KEY, usedFallback: true };

    const httpsUrl = trimmed.replace(/^http:\/\//i, 'https://');
    // Discord enforces a strict 256-character max length on assets.large_image
    if (
      httpsUrl.startsWith('https://') &&
      httpsUrl.length <= 256 &&
      !/\s/.test(httpsUrl)
    ) {
      return { url: httpsUrl, usedFallback: false };
    }
    return { url: DEFAULT_ASSET_KEY, usedFallback: true };
  }

  private dispatchActivity(data: DiscordActivityPayload, forceFallback = false): void {
    const cleanArtist = (data.artist || 'Unknown Artist').trim();
    const rawTitle = data.title || 'Unknown Track';

    const cleanTitle = rawTitle.replace(/^Listening to /i, '').trim() || 'Unknown Track';
    const detailsTrimmed = cleanTitle.length > 128 ? `${cleanTitle.slice(0, 125)}...` : cleanTitle;
    const detailsText = detailsTrimmed.length < 2 ? `${detailsTrimmed} ` : detailsTrimmed;

    const stateTrimmed = cleanArtist.length > 128 ? `${cleanArtist.slice(0, 125)}...` : cleanArtist;
    const stateText = stateTrimmed ? (stateTrimmed.length < 2 ? `${stateTrimmed} ` : stateTrimmed) : '';

    const signature = this.computeSignature(data);
    const { url: largeImageUrl, usedFallback } = this.sanitizeArtworkUrl(
      data.artworkUrl || '',
      signature,
      forceFallback
    );
    const { startTimestamp, endTimestamp } = this.computeTimestamps(data);

    const isListening = (typeof data.activityType === 'number' ? data.activityType : 2) === 2;

    const joinUrl = data.listenTogetherToken
      ? `${LISTEN_TOGETHER_JOIN_URL}?token=${encodeURIComponent(data.listenTogetherToken)}`
      : '';
    const hasValidJoinButton = Boolean(joinUrl && joinUrl.length <= 512);

    const activity: any = {
      type: isListening ? 2 : 0,
      status_display_type: 2, // StatusDisplayType.DETAILS: show "Otofy • <Title>" in member list
      name: 'Otofy',
      details: detailsText,
      ...(stateText ? { state: stateText } : {}),
      timestamps: isListening
        ? { start: startTimestamp, end: endTimestamp }
        : { start: startTimestamp },
      assets: {
        large_image: largeImageUrl,
      },
      buttons: hasValidJoinButton
        ? [
            {
              label: 'Join Listen Together',
              url: joinUrl,
            },
            {
              label: 'Get Otofy',
              url: GITHUB_REPO_URL,
            },
          ]
        : [
            {
              label: 'Listen on Otofy',
              url: GITHUB_REPO_URL,
            },
          ],
    };

    this.clearPendingAck();
    const nonce = crypto.randomUUID();

    const sent = this.sendPacket(OPCODE_FRAME, {
      cmd: 'SET_ACTIVITY',
      args: {
        pid: process.pid,
        activity,
      },
      nonce,
    });

    if (sent) {
      this.lastDispatchAtMs = Date.now();
      this.lastDispatched = {
        isCleared: false,
        signature,
        startTimestamp,
        endTimestamp,
        usedFallbackAsset: usedFallback,
      };

      // Watchdog: if Discord hangs trying to proxy an external image URL via /external-assets,
      // automatically retry with built-in 'logo' and cool down external image attempts for 5 min.
      if (!usedFallback) {
        this.pendingAckNonce = nonce;
        this.pendingAckTimer = setTimeout(() => {
          if (this.pendingAckNonce !== nonce) return;
          console.warn('[DiscordRPC] SET_ACTIVITY with external artwork timed out; falling back to built-in logo');
          this.clearPendingAck();
          this.externalAssetsCooldownUntil = Date.now() + EXTERNAL_ASSET_COOLDOWN_MS;
          this.lastDispatched = null;
          if (this.lastActivity && this.lastActivity.title && this.lastActivity.isPlaying) {
            this.dispatchActivity(this.lastActivity, true);
          }
        }, EXTERNAL_ASSET_ACK_TIMEOUT_MS);
      }
    }
  }

  private sendClearFrame(): void {
    if (!this.isConnected || !this.socket || this.socket.destroyed) return;

    const sent = this.sendPacket(OPCODE_FRAME, {
      cmd: 'SET_ACTIVITY',
      args: {
        pid: process.pid,
        activity: null,
      },
      nonce: crypto.randomUUID(),
    });

    if (sent) {
      this.lastDispatchAtMs = Date.now();
      this.lastDispatched = {
        isCleared: true,
        signature: '',
        startTimestamp: 0,
        endTimestamp: 0,
        usedFallbackAsset: false,
      };
    }
  }

  public clearPresence(): void {
    this.lastActivity = null;
    if (this.dispatchTimer) {
      clearTimeout(this.dispatchTimer);
      this.dispatchTimer = null;
    }

    this.sendClearFrame();
  }

  public destroy(): void {
    this.clearPendingAck();
    if (this.handshakeFallbackTimer) {
      clearTimeout(this.handshakeFallbackTimer);
      this.handshakeFallbackTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.dispatchTimer) {
      clearTimeout(this.dispatchTimer);
      this.dispatchTimer = null;
    }
    this.clearPresence();
    if (this.socket) {
      try {
        this.socket.removeAllListeners();
        this.socket.destroy();
      } catch {}
      this.socket = null;
    }
    this.readBuffer = Buffer.alloc(0);
    this.isConnected = false;
    this.isConnecting = false;
    this.isHandshakeComplete = false;
    this.lastDispatched = null;
  }
}

export const discordRpc = new DiscordRpcService();
export default discordRpc;
