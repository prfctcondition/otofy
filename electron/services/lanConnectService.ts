// Otofy Connect — Built-in Local Wi-Fi (LAN) Bidirectional Control & Transfer Server
// Runs HTTP + zero-dependency RFC 6455 WebSocket on 0.0.0.0:49217 + UDP discovery on :49218

import http from 'http';
import dgram from 'dgram';
import net from 'net';
import os from 'os';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { app } from 'electron';

export const LAN_CONNECT_DEFAULT_PORT = 49217;
export const LAN_CONNECT_DISCOVERY_PORT = 49218;
const WS_MAGIC_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_JSON_BODY_BYTES = 256 * 1024;
const MAX_WS_PAYLOAD_BYTES = 512 * 1024;

export type ConnectPlatform = 'desktop' | 'android' | 'ios' | 'web';

export interface ConnectTrackSummary {
  id: string;
  source: 'YT' | 'SC' | 'LOCAL';
  sourceId?: string;
  title: string;
  artist: string;
  artists?: string[];
  album?: string;
  durationSec: number;
  artworkUrl?: string;
  externalUrl?: string;
}

export interface ConnectPlaybackState {
  track: ConnectTrackSummary | null;
  isPlaying: boolean;
  positionSec: number;
  durationSec: number;
  volume: number;
  isMuted: boolean;
  isShuffle: boolean;
  repeatMode: 'off' | 'all' | 'one';
  queue: ConnectTrackSummary[];
  queueIndex: number;
  updatedAtMs: number;
}

export interface ConnectDeviceInfo {
  deviceId: string;
  name: string;
  platform: ConnectPlatform;
  isLocal: boolean;
  isOnline: boolean;
  isActive: boolean;
  lastSeenMs: number;
  state: ConnectPlaybackState | null;
}

export interface ConnectConfig {
  enabled: boolean;
  port: number;
  serverId: string;
  serverName: string;
  pairingPin: string;
  pairedTokens: Record<string, { deviceId: string; name: string; platform: ConnectPlatform; pairedAtMs: number }>;
}

export interface ConnectStatusSnapshot {
  enabled: boolean;
  running: boolean;
  port: number;
  lanIps: string[];
  connectUrl: string | null;
  pairingPin: string;
  serverId: string;
  serverName: string;
  activeDeviceId: string;
  localDeviceId: string;
  devices: ConnectDeviceInfo[];
  pairedDevicesCount: number;
}

export type ConnectCommandAction =
  | 'play'
  | 'pause'
  | 'toggle'
  | 'next'
  | 'prev'
  | 'seek'
  | 'volume'
  | 'mute'
  | 'shuffle'
  | 'repeat'
  | 'play_track'
  | 'queue_add';

export interface ConnectCommandPayload {
  action: ConnectCommandAction;
  targetDeviceId?: string;
  positionSec?: number;
  volume?: number;
  muted?: boolean;
  enabled?: boolean;
  mode?: 'off' | 'all' | 'one';
  track?: ConnectTrackSummary;
  queue?: ConnectTrackSummary[];
  autoPlay?: boolean;
}

interface WsClient {
  socket: net.Socket;
  deviceId: string;
  name: string;
  platform: ConnectPlatform;
  buffer: Buffer;
  closed: boolean;
  lastPingMs: number;
}

const DEFAULT_PLAYBACK_STATE: ConnectPlaybackState = {
  track: null,
  isPlaying: false,
  positionSec: 0,
  durationSec: 0,
  volume: 0.8,
  isMuted: false,
  isShuffle: false,
  repeatMode: 'off',
  queue: [],
  queueIndex: 0,
  updatedAtMs: 0,
};

function generatePin(): string {
  return String(crypto.randomInt(100000, 1000000));
}

function getLanIpv4Addresses(): string[] {
  const result: string[] = [];
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    const addrs = interfaces[name];
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal && !addr.address.startsWith('169.254.')) {
        result.push(addr.address);
      }
    }
  }
  return result;
}

function sendJson(res: http.ServerResponse, statusCode: number, payload: unknown): void {
  if (res.writableEnded) return;
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, any>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      total += chunk.length;
      if (total > MAX_JSON_BODY_BYTES) {
        settled = true;
        reject(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        const parsed = JSON.parse(raw);
        resolve(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {});
      } catch {
        reject(Object.assign(new Error('Invalid JSON'), { statusCode: 400 }));
      }
    });
    req.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });
}

function encodeWsTextFrame(text: string): Buffer {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81; // FIN + text opcode
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function encodeWsPongFrame(payload: Buffer): Buffer {
  const len = Math.min(payload.length, 125);
  const header = Buffer.alloc(2);
  header[0] = 0x8a; // FIN + pong opcode
  header[1] = len;
  return Buffer.concat([header, payload.subarray(0, len)]);
}

function buildRemoteWebHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
<title>Otofy Connect</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0;-webkit-tap-highlight-color:transparent}
  body{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px;background:#E2E8F0;color:#142347;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
  .card{width:100%;max-width:380px;background:rgba(255,255,255,0.88);border:1.5px solid #fff;border-radius:28px;padding:24px;box-shadow:0 20px 48px -12px rgba(15,23,42,0.16),inset 0 1.5px 2px #fff;backdrop-filter:blur(24px)}
  h1{font-size:20px;font-weight:800;letter-spacing:-0.02em;margin-bottom:4px}
  .sub{font-size:13px;color:#475569;margin-bottom:18px}
  input{width:100%;height:46px;border-radius:14px;border:1px solid rgba(20,35,71,0.14);background:rgba(255,255,255,0.9);padding:0 16px;font-size:18px;font-weight:700;letter-spacing:0.2em;text-align:center;color:#142347;margin-bottom:12px;outline:none}
  .btn{width:100%;height:46px;border:0;border-radius:14px;background:#142347;color:#fff;font-size:14px;font-weight:700;cursor:pointer}
  .art{width:100%;aspect-ratio:1;border-radius:20px;object-fit:cover;background:#CBD5E1;margin-bottom:16px;box-shadow:0 12px 28px rgba(15,23,42,0.16)}
  .title{font-size:18px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .artist{font-size:13px;color:#64748B;margin-top:2px;margin-bottom:18px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .controls{display:flex;align-items:center;justify-content:center;gap:22px;margin-bottom:20px}
  .icon-btn{width:46px;height:46px;border-radius:999px;border:0;background:rgba(20,35,71,0.08);color:#142347;font-size:18px;font-weight:700;cursor:pointer}
  .play-btn{width:62px;height:62px;border-radius:999px;border:0;background:#142347;color:#fff;font-size:22px;cursor:pointer;box-shadow:0 10px 24px rgba(20,35,71,0.3)}
  .row{display:flex;align-items:center;gap:10px;font-size:12px;color:#475569;margin-top:8px}
  input[type=range]{height:6px;padding:0;margin:0;letter-spacing:0;accent-color:#142347;flex:1}
  .err{color:#e11d48;font-size:12px;font-weight:600;margin-bottom:10px;min-height:16px;text-align:center}
  .badge{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;background:rgba(20,35,71,0.07);font-size:11px;font-weight:700;margin-bottom:12px}
  .dot{width:7px;height:7px;border-radius:999px;background:#10b981}
  .hide{display:none}
</style>
</head>
<body>
<div class="card" id="pair-view">
  <h1>Otofy Connect</h1>
  <p class="sub">Enter the 6-digit PIN from Otofy Desktop settings to control playback over Wi-Fi.</p>
  <input id="pin-input" type="tel" maxlength="6" placeholder="000000" />
  <div class="err" id="pair-err"></div>
  <button class="btn" id="pair-btn">Connect</button>
</div>
<div class="card hide" id="remote-view">
  <div class="badge"><span class="dot"></span><span id="host-name">Desktop</span></div>
  <img id="art" class="art" src="" alt="" />
  <div class="title" id="track-title">Nothing playing</div>
  <div class="artist" id="track-artist">Select a track on Otofy</div>
  <div class="row" style="margin-bottom:14px">
    <span id="cur-time">0:00</span>
    <input id="seek-bar" type="range" min="0" max="100" value="0" />
    <span id="dur-time">0:00</span>
  </div>
  <div class="controls">
    <button class="icon-btn" id="prev-btn">⏮</button>
    <button class="play-btn" id="play-btn">▶</button>
    <button class="icon-btn" id="next-btn">⏭</button>
  </div>
  <div class="row"><span>Vol</span><input id="vol-bar" type="range" min="0" max="100" value="80" /></div>
</div>
<script>
(function(){
  var token = localStorage.getItem('otofy_connect_token') || '';
  var deviceId = localStorage.getItem('otofy_connect_did') || ('web-' + Math.random().toString(36).slice(2,10));
  localStorage.setItem('otofy_connect_did', deviceId);
  var ws = null;
  var state = null;
  var seeking = false;
  function fmt(s){s=Math.max(0,Math.floor(s||0));return Math.floor(s/60)+':'+String(s%60).padStart(2,'0');}
  function send(cmd){if(ws&&ws.readyState===1)ws.send(JSON.stringify(cmd));}
  function render(){
    if(!state)return;
    var t=state.track;
    document.getElementById('track-title').textContent=t?t.title:'Nothing playing';
    document.getElementById('track-artist').textContent=t?t.artist:'Select a track on Otofy';
    var art=document.getElementById('art');
    if(t&&t.artworkUrl){art.src=t.artworkUrl;art.style.visibility='visible';}else{art.style.visibility='hidden';}
    document.getElementById('play-btn').textContent=state.isPlaying?'⏸':'▶';
    if(!seeking){
      var d=state.durationSec||0;
      document.getElementById('seek-bar').max=Math.max(1,Math.floor(d));
      document.getElementById('seek-bar').value=Math.floor(state.positionSec||0);
      document.getElementById('cur-time').textContent=fmt(state.positionSec);
      document.getElementById('dur-time').textContent=fmt(d);
    }
    document.getElementById('vol-bar').value=Math.round((state.volume||0)*100);
  }
  function connectWs(){
    var proto=location.protocol==='https:'?'wss:':'ws:';
    var url=proto+'//'+location.host+'/ws?token='+encodeURIComponent(token)+'&deviceId='+encodeURIComponent(deviceId)+'&name='+encodeURIComponent('Phone Browser')+'&platform=web';
    ws=new WebSocket(url);
    ws.onopen=function(){
      document.getElementById('pair-view').classList.add('hide');
      document.getElementById('remote-view').classList.remove('hide');
    };
    ws.onmessage=function(ev){
      try{
        var m=JSON.parse(ev.data);
        if(m.type==='connect:state'){
          var d=(m.devices||[]).find(function(x){return x.isLocal;});
          if(d){document.getElementById('host-name').textContent=d.name;state=d.state;render();}
        }
      }catch(e){}
    };
    ws.onclose=function(ev){
      if(ev.code===4001){localStorage.removeItem('otofy_connect_token');token='';document.getElementById('remote-view').classList.add('hide');document.getElementById('pair-view').classList.remove('hide');return;}
      setTimeout(function(){if(token)connectWs();},2500);
    };
  }
  document.getElementById('pair-btn').onclick=function(){
    var pin=document.getElementById('pin-input').value.trim();
    document.getElementById('pair-err').textContent='';
    fetch('/api/connect/pair',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pin:pin,deviceId:deviceId,deviceName:'Phone Browser',platform:'web'})})
      .then(function(r){return r.json().then(function(d){return {ok:r.ok,d:d};});})
      .then(function(res){
        if(!res.ok||!res.d.ok){document.getElementById('pair-err').textContent=res.d.error||'Invalid PIN';return;}
        token=res.d.token;localStorage.setItem('otofy_connect_token',token);connectWs();
      }).catch(function(){document.getElementById('pair-err').textContent='Connection failed';});
  };
  document.getElementById('play-btn').onclick=function(){send({type:'connect:command',action:'toggle'});};
  document.getElementById('prev-btn').onclick=function(){send({type:'connect:command',action:'prev'});};
  document.getElementById('next-btn').onclick=function(){send({type:'connect:command',action:'next'});};
  var sb=document.getElementById('seek-bar');
  sb.oninput=function(){seeking=true;document.getElementById('cur-time').textContent=fmt(Number(sb.value));};
  sb.onchange=function(){seeking=false;send({type:'connect:command',action:'seek',positionSec:Number(sb.value)});};
  document.getElementById('vol-bar').oninput=function(e){send({type:'connect:command',action:'volume',volume:Number(e.target.value)/100});};
  if(token)connectWs();
})();
</script>
</body>
</html>`;
}

class LanConnectService {
  private server: http.Server | null = null;
  private discoverySocket: dgram.Socket | null = null;
  private config: ConnectConfig | null = null;
  private configPath = '';
  private running = false;
  private actualPort = LAN_CONNECT_DEFAULT_PORT;

  private readonly localDeviceId = 'desktop-local';
  private activeDeviceId = 'desktop-local';
  private activeEpoch = 1;
  private desktopState: ConnectPlaybackState = { ...DEFAULT_PLAYBACK_STATE };
  private wsClients = new Map<string, WsClient>();
  private deviceStates = new Map<string, ConnectPlaybackState>();
  private deviceLastSeen = new Map<string, number>();

  private onLocalCommand: ((cmd: ConnectCommandPayload) => void) | null = null;
  private onStatusChange: ((snapshot: ConnectStatusSnapshot) => void) | null = null;
  private statusBroadcastTimer: ReturnType<typeof setTimeout> | null = null;

  public init(options: {
    onLocalCommand: (cmd: ConnectCommandPayload) => void;
    onStatusChange: (snapshot: ConnectStatusSnapshot) => void;
  }): void {
    this.onLocalCommand = options.onLocalCommand;
    this.onStatusChange = options.onStatusChange;
    this.configPath = path.join(app.getPath('userData'), 'otofy-connect.json');
    this.loadConfig();
    if (this.config?.enabled) {
      void this.start();
    }
  }

  private loadConfig(): void {
    const hostname = os.hostname() || 'Otofy Desktop';
    const fallback: ConnectConfig = {
      enabled: true,
      port: LAN_CONNECT_DEFAULT_PORT,
      serverId: `otofy-${crypto.randomBytes(6).toString('hex')}`,
      serverName: hostname,
      pairingPin: generatePin(),
      pairedTokens: {},
    };

    try {
      if (fs.existsSync(this.configPath)) {
        const raw = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
        this.config = {
          ...fallback,
          ...raw,
          serverName: raw.serverName || hostname,
          pairingPin: typeof raw.pairingPin === 'string' && /^\d{6}$/.test(raw.pairingPin) ? raw.pairingPin : fallback.pairingPin,
          pairedTokens: raw.pairedTokens && typeof raw.pairedTokens === 'object' ? raw.pairedTokens : {},
        };
        return;
      }
    } catch {}

    this.config = fallback;
    this.saveConfig();
  }

  private saveConfig(): void {
    if (!this.config || !this.configPath) return;
    try {
      fs.writeFileSync(this.configPath, JSON.stringify(this.config, null, 2), 'utf8');
    } catch {}
  }

  public getStatusSnapshot(): ConnectStatusSnapshot {
    const ips = getLanIpv4Addresses();
    const cfg = this.config;
    const port = this.actualPort;
    const connectUrl = ips.length > 0 ? `http://${ips[0]}:${port}` : null;

    const devices: ConnectDeviceInfo[] = [
      {
        deviceId: this.localDeviceId,
        name: cfg?.serverName || os.hostname() || 'Otofy Desktop',
        platform: 'desktop',
        isLocal: true,
        isOnline: true,
        isActive: this.activeDeviceId === this.localDeviceId,
        lastSeenMs: Date.now(),
        state: this.desktopState,
      },
    ];

    for (const client of this.wsClients.values()) {
      if (client.closed) continue;
      devices.push({
        deviceId: client.deviceId,
        name: client.name,
        platform: client.platform,
        isLocal: false,
        isOnline: true,
        isActive: this.activeDeviceId === client.deviceId,
        lastSeenMs: this.deviceLastSeen.get(client.deviceId) || Date.now(),
        state: this.deviceStates.get(client.deviceId) || null,
      });
    }

    return {
      enabled: Boolean(cfg?.enabled),
      running: this.running,
      port,
      lanIps: ips,
      connectUrl,
      pairingPin: cfg?.pairingPin || '000000',
      serverId: cfg?.serverId || '',
      serverName: cfg?.serverName || os.hostname() || 'Otofy Desktop',
      activeDeviceId: this.activeDeviceId,
      localDeviceId: this.localDeviceId,
      devices,
      pairedDevicesCount: Object.keys(cfg?.pairedTokens || {}).length,
    };
  }

  private emitStatusAndBroadcast(): void {
    if (this.statusBroadcastTimer) return;
    this.statusBroadcastTimer = setTimeout(() => {
      this.statusBroadcastTimer = null;
      const snap = this.getStatusSnapshot();
      this.onStatusChange?.(snap);
      const payload = JSON.stringify({
        type: 'connect:state',
        activeDeviceId: snap.activeDeviceId,
        activeEpoch: this.activeEpoch,
        devices: snap.devices,
        serverNowMs: Date.now(),
      });
      const frame = encodeWsTextFrame(payload);
      for (const client of this.wsClients.values()) {
        if (!client.closed && client.socket.writable) {
          try {
            client.socket.write(frame);
          } catch {}
        }
      }
    }, 60);
  }

  public async start(): Promise<ConnectStatusSnapshot> {
    if (this.running) return this.getStatusSnapshot();
    const desiredPort = this.config?.port || LAN_CONNECT_DEFAULT_PORT;

    const server = http.createServer((req, res) => {
      void this.handleHttpRequest(req, res);
    });

    server.on('upgrade', (req, socket) => {
      this.handleWsUpgrade(req, socket as net.Socket);
    });

    await new Promise<void>((resolve) => {
      server.once('error', () => {
        server.listen(0, '0.0.0.0', () => resolve());
      });
      server.listen(desiredPort, '0.0.0.0', () => resolve());
    });

    const address = server.address();
    this.actualPort = address && typeof address === 'object' ? address.port : desiredPort;
    this.server = server;
    this.running = true;

    this.startDiscoverySocket();
    this.emitStatusAndBroadcast();
    console.log(`[OtofyConnect] Listening on http://0.0.0.0:${this.actualPort}`);
    return this.getStatusSnapshot();
  }

  public stop(): ConnectStatusSnapshot {
    if (this.statusBroadcastTimer) {
      clearTimeout(this.statusBroadcastTimer);
      this.statusBroadcastTimer = null;
    }
    for (const client of this.wsClients.values()) {
      client.closed = true;
      try {
        client.socket.destroy();
      } catch {}
    }
    this.wsClients.clear();
    this.deviceStates.clear();
    this.activeDeviceId = this.localDeviceId;

    if (this.discoverySocket) {
      try {
        this.discoverySocket.close();
      } catch {}
      this.discoverySocket = null;
    }
    if (this.server) {
      try {
        this.server.close();
      } catch {}
      this.server = null;
    }
    this.running = false;
    const snap = this.getStatusSnapshot();
    this.onStatusChange?.(snap);
    return snap;
  }

  public setEnabled(enabled: boolean): Promise<ConnectStatusSnapshot> | ConnectStatusSnapshot {
    if (!this.config) this.loadConfig();
    if (this.config) {
      this.config.enabled = enabled;
      this.saveConfig();
    }
    if (enabled) return this.start();
    return this.stop();
  }

  public regeneratePin(): ConnectStatusSnapshot {
    if (!this.config) this.loadConfig();
    if (this.config) {
      this.config.pairingPin = generatePin();
      this.saveConfig();
    }
    const snap = this.getStatusSnapshot();
    this.onStatusChange?.(snap);
    return snap;
  }

  public revokePairedDevices(): ConnectStatusSnapshot {
    if (!this.config) this.loadConfig();
    if (this.config) {
      this.config.pairedTokens = {};
      this.config.pairingPin = generatePin();
      this.saveConfig();
    }
    for (const client of this.wsClients.values()) {
      try {
        const closeFrame = Buffer.from([0x88, 0x02, 0x0f, 0xa1]); // close 4001 Unauthorized
        client.socket.write(closeFrame);
        client.socket.destroy();
      } catch {}
    }
    this.wsClients.clear();
    this.activeDeviceId = this.localDeviceId;
    this.emitStatusAndBroadcast();
    return this.getStatusSnapshot();
  }

  public updateDesktopState(partial: Partial<ConnectPlaybackState>): void {
    const prevTrackId = this.desktopState.track?.id || '';
    const prevPlaying = this.desktopState.isPlaying;
    this.desktopState = {
      ...this.desktopState,
      ...partial,
      updatedAtMs: Date.now(),
    };
    // If Desktop starts playing a track while a remote device is active, pause all remote devices and claim active on Desktop
    const nextTrackId = this.desktopState.track?.id || '';
    if (
      this.activeDeviceId !== this.localDeviceId &&
      this.desktopState.isPlaying &&
      (!prevPlaying || nextTrackId !== prevTrackId)
    ) {
      this.activeEpoch++;
      this.pauseAllRemoteClients();
      this.activeDeviceId = this.localDeviceId;
    }
    this.emitStatusAndBroadcast();
  }

  private pauseAllRemoteClients(exceptDeviceId?: string): void {
    const frame = encodeWsTextFrame(
      JSON.stringify({ type: 'connect:command', action: 'pause', epoch: this.activeEpoch })
    );
    for (const client of this.wsClients.values()) {
      if (client.closed || !client.socket.writable) continue;
      if (exceptDeviceId && client.deviceId === exceptDeviceId) continue;
      try {
        client.socket.write(frame);
      } catch {}
    }
  }

  public dispatchCommand(cmd: ConnectCommandPayload): boolean {
    const targetId = cmd.targetDeviceId || this.activeDeviceId;
    if (!targetId || targetId === this.localDeviceId) {
      this.onLocalCommand?.(cmd);
      return true;
    }

    const client = this.wsClients.get(targetId);
    if (!client || client.closed || !client.socket.writable) {
      return false;
    }
    try {
      client.socket.write(
        encodeWsTextFrame(
          JSON.stringify({
            type: 'connect:command',
            ...cmd,
          })
        )
      );
      return true;
    } catch {
      return false;
    }
  }

  public transferPlayback(toDeviceId: string): boolean {
    if (!toDeviceId || toDeviceId === this.activeDeviceId) return true;
    const fromId = this.activeDeviceId;

    const sourceState =
      fromId === this.localDeviceId
        ? this.desktopState
        : this.deviceStates.get(fromId) || this.desktopState;

    const targetIsLocal = toDeviceId === this.localDeviceId;
    const targetClient = targetIsLocal ? null : this.wsClients.get(toDeviceId);
    if (!targetIsLocal && (!targetClient || targetClient.closed)) {
      return false;
    }

    this.activeEpoch++;

    // Pause the previous active device AND every non-target device so two devices can NEVER play simultaneously
    if (toDeviceId !== this.localDeviceId) {
      this.onLocalCommand?.({ action: 'pause' });
    }
    this.pauseAllRemoteClients(targetIsLocal ? undefined : toDeviceId);

    this.activeDeviceId = toDeviceId;

    // Hand off the track + queue + exact position to the new target device
    if (sourceState.track) {
      this.dispatchCommand({
        targetDeviceId: toDeviceId,
        action: 'play_track',
        track: sourceState.track,
        queue: sourceState.queue.length > 0 ? sourceState.queue : [sourceState.track],
        positionSec: Math.max(0, sourceState.positionSec || 0),
        volume: sourceState.volume,
        autoPlay: sourceState.isPlaying,
      });
    }

    this.emitStatusAndBroadcast();
    return true;
  }

  private startDiscoverySocket(): void {
    try {
      const udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      udp.on('message', (msg, rinfo) => {
        const text = msg.toString('utf8').trim();
        if (text === 'OTOFY_DISCOVER') {
          const reply = JSON.stringify({
            type: 'OTOFY_CONNECT_ANNOUNCE',
            serverId: this.config?.serverId || '',
            name: this.config?.serverName || os.hostname() || 'Otofy Desktop',
            port: this.actualPort,
            ips: getLanIpv4Addresses(),
            version: '1.0.0',
          });
          udp.send(Buffer.from(reply, 'utf8'), rinfo.port, rinfo.address);
        }
      });
      udp.on('error', () => {
        try {
          udp.close();
        } catch {}
      });
      udp.bind(LAN_CONNECT_DISCOVERY_PORT);
      this.discoverySocket = udp;
    } catch {}
  }

  private extractBearer(req: http.IncomingMessage, url: URL): string | null {
    const auth = req.headers.authorization;
    if (auth && auth.toLowerCase().startsWith('bearer ')) {
      return auth.slice(7).trim() || null;
    }
    return url.searchParams.get('token')?.trim() || null;
  }

  private isValidToken(token: string | null): boolean {
    if (!token || !this.config) return false;
    return Boolean(this.config.pairedTokens[token]);
  }

  private async handleHttpRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      });
      res.end();
      return;
    }

    const url = new URL(req.url || '/', `http://127.0.0.1:${this.actualPort}`);
    const pathname = url.pathname;

    if (pathname === '/' || pathname === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(buildRemoteWebHtml());
      return;
    }

    if (pathname === '/api/connect/info' && req.method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        service: 'otofy-connect',
        version: '1.0.0',
        serverId: this.config?.serverId || '',
        name: this.config?.serverName || os.hostname() || 'Otofy Desktop',
        port: this.actualPort,
        requiresPin: true,
      });
    }

    if (pathname === '/api/connect/pair' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const pin = String(body.pin || '').trim();
        if (!this.config || pin !== this.config.pairingPin) {
          return sendJson(res, 401, { ok: false, error: 'Invalid pairing PIN' });
        }
        const deviceId = String(body.deviceId || `dev-${crypto.randomBytes(4).toString('hex')}`).slice(0, 64);
        const deviceName = String(body.deviceName || 'Mobile Device').slice(0, 48);
        const rawPlatform = String(body.platform || 'web');
        const platform: ConnectPlatform =
          rawPlatform === 'android' || rawPlatform === 'ios' || rawPlatform === 'desktop' ? rawPlatform : 'web';

        const token = crypto.randomBytes(24).toString('hex');
        this.config.pairedTokens[token] = {
          deviceId,
          name: deviceName,
          platform,
          pairedAtMs: Date.now(),
        };
        this.saveConfig();

        return sendJson(res, 200, {
          ok: true,
          token,
          serverId: this.config.serverId,
          serverName: this.config.serverName,
          deviceId,
        });
      } catch (err: any) {
        return sendJson(res, err?.statusCode || 400, { ok: false, error: err?.message || 'Pairing failed' });
      }
    }

    const token = this.extractBearer(req, url);
    if (!this.isValidToken(token)) {
      return sendJson(res, 401, { ok: false, error: 'Unauthorized' });
    }

    if (pathname === '/api/connect/state' && req.method === 'GET') {
      const snap = this.getStatusSnapshot();
      return sendJson(res, 200, {
        ok: true,
        activeDeviceId: snap.activeDeviceId,
        devices: snap.devices,
        desktopState: this.desktopState,
      });
    }

    if (pathname === '/api/connect/command' && req.method === 'POST') {
      try {
        const body = (await readJsonBody(req)) as ConnectCommandPayload;
        if (!body.action) return sendJson(res, 400, { ok: false, error: 'Missing action' });
        const ok = this.dispatchCommand(body);
        return sendJson(res, ok ? 200 : 404, { ok });
      } catch (err: any) {
        return sendJson(res, err?.statusCode || 400, { ok: false, error: err?.message || 'Command failed' });
      }
    }

    if (pathname === '/api/connect/transfer' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const toDeviceId = String(body.toDeviceId || '').trim();
        const ok = this.transferPlayback(toDeviceId);
        return sendJson(res, ok ? 200 : 404, { ok, activeDeviceId: this.activeDeviceId });
      } catch (err: any) {
        return sendJson(res, err?.statusCode || 400, { ok: false, error: err?.message || 'Transfer failed' });
      }
    }

    return sendJson(res, 404, { ok: false, error: 'Not Found' });
  }

  private handleWsUpgrade(req: http.IncomingMessage, socket: net.Socket): void {
    const url = new URL(req.url || '/', `http://127.0.0.1:${this.actualPort}`);
    const key = req.headers['sec-websocket-key'];
    const token = this.extractBearer(req, url);

    if (!key || !this.isValidToken(token)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    const pairedMeta = token && this.config ? this.config.pairedTokens[token] : null;
    const deviceId = (url.searchParams.get('deviceId') || pairedMeta?.deviceId || crypto.randomUUID()).slice(0, 64);
    const name = (url.searchParams.get('name') || pairedMeta?.name || 'Mobile Device').slice(0, 48);
    const rawPlatform = url.searchParams.get('platform') || pairedMeta?.platform || 'web';
    const platform: ConnectPlatform =
      rawPlatform === 'android' || rawPlatform === 'ios' || rawPlatform === 'desktop' ? rawPlatform : 'web';

    const accept = crypto.createHash('sha1').update(`${key}${WS_MAGIC_GUID}`).digest('base64');
    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '',
        '',
      ].join('\r\n')
    );

    const prev = this.wsClients.get(deviceId);
    if (prev && !prev.closed) {
      prev.closed = true;
      try {
        prev.socket.destroy();
      } catch {}
    }

    const client: WsClient = {
      socket,
      deviceId,
      name,
      platform,
      buffer: Buffer.alloc(0),
      closed: false,
      lastPingMs: Date.now(),
    };
    this.wsClients.set(deviceId, client);
    this.deviceLastSeen.set(deviceId, Date.now());

    // Send initial full state snapshot right away
    const snap = this.getStatusSnapshot();
    try {
      socket.write(
        encodeWsTextFrame(
          JSON.stringify({
            type: 'connect:state',
            activeDeviceId: snap.activeDeviceId,
            devices: snap.devices,
            serverNowMs: Date.now(),
          })
        )
      );
    } catch {}

    this.emitStatusAndBroadcast();

    socket.on('data', (chunk: Buffer) => this.handleWsData(client, chunk));
    socket.on('end', () => this.handleWsClose(client));
    socket.on('close', () => this.handleWsClose(client));
    socket.on('error', () => this.handleWsClose(client));
  }

  private handleWsData(client: WsClient, chunk: Buffer): void {
    if (client.closed) return;
    client.buffer = Buffer.concat([client.buffer, chunk]);

    while (client.buffer.length >= 2) {
      const b0 = client.buffer[0];
      const b1 = client.buffer[1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (client.buffer.length < 4) return;
        payloadLen = client.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (client.buffer.length < 10) return;
        const bigLen = client.buffer.readBigUInt64BE(2);
        if (bigLen > BigInt(MAX_WS_PAYLOAD_BYTES)) {
          this.handleWsClose(client);
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (payloadLen > MAX_WS_PAYLOAD_BYTES) {
        this.handleWsClose(client);
        return;
      }

      const maskLen = masked ? 4 : 0;
      if (client.buffer.length < offset + maskLen + payloadLen) return;

      const maskKey = masked ? client.buffer.subarray(offset, offset + 4) : null;
      offset += maskLen;
      const rawPayload = Buffer.from(client.buffer.subarray(offset, offset + payloadLen));
      client.buffer = client.buffer.subarray(offset + payloadLen);

      if (maskKey) {
        for (let i = 0; i < rawPayload.length; i++) {
          rawPayload[i] ^= maskKey[i & 3];
        }
      }

      if (opcode === 0x08) {
        this.handleWsClose(client);
        return;
      }
      if (opcode === 0x09) {
        try {
          client.socket.write(encodeWsPongFrame(rawPayload));
        } catch {}
        continue;
      }
      if (opcode === 0x01) {
        this.handleWsMessage(client, rawPayload.toString('utf8'));
      }
    }
  }

  private handleWsMessage(client: WsClient, text: string): void {
    let msg: any;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;
    this.deviceLastSeen.set(client.deviceId, Date.now());

    if (msg.type === 'ping') {
      try {
        client.socket.write(encodeWsTextFrame(JSON.stringify({ type: 'pong', serverNowMs: Date.now() })));
      } catch {}
      return;
    }

    if (msg.type === 'connect:report_state' && msg.state && typeof msg.state === 'object') {
      this.deviceStates.set(client.deviceId, {
        ...DEFAULT_PLAYBACK_STATE,
        ...msg.state,
        updatedAtMs: Date.now(),
      });
      this.emitStatusAndBroadcast();
      return;
    }

    if (msg.type === 'connect:command' && typeof msg.action === 'string') {
      this.dispatchCommand({
        targetDeviceId: typeof msg.targetDeviceId === 'string' ? msg.targetDeviceId : this.activeDeviceId,
        action: msg.action as ConnectCommandAction,
        positionSec: typeof msg.positionSec === 'number' ? msg.positionSec : undefined,
        volume: typeof msg.volume === 'number' ? msg.volume : undefined,
        muted: typeof msg.muted === 'boolean' ? msg.muted : undefined,
        enabled: typeof msg.enabled === 'boolean' ? msg.enabled : undefined,
        mode: msg.mode,
        track: msg.track,
        queue: msg.queue,
        autoPlay: msg.autoPlay,
      });
      return;
    }

    if (msg.type === 'connect:transfer' && typeof msg.toDeviceId === 'string') {
      this.transferPlayback(msg.toDeviceId);
      return;
    }

    if (msg.type === 'connect:claim_active') {
      if (this.activeDeviceId !== client.deviceId) {
        this.activeEpoch++;
        this.onLocalCommand?.({ action: 'pause' });
        this.pauseAllRemoteClients(client.deviceId);
        this.activeDeviceId = client.deviceId;
        this.emitStatusAndBroadcast();
      }
    }
  }

  private handleWsClose(client: WsClient): void {
    if (client.closed) return;
    client.closed = true;
    try {
      client.socket.destroy();
    } catch {}
    if (this.wsClients.get(client.deviceId) === client) {
      this.wsClients.delete(client.deviceId);
      this.deviceStates.delete(client.deviceId);
      if (this.activeDeviceId === client.deviceId) {
        this.activeDeviceId = this.localDeviceId;
      }
      this.emitStatusAndBroadcast();
    }
  }
}

export const lanConnectService = new LanConnectService();
export default lanConnectService;
