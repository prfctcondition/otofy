import { create } from 'zustand';
import type { Track } from '../types';
import { formatDurationSec } from '../db/repository';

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

export interface ConnectCommandPayload {
  action:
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

export function trackToConnectSummary(t: Track | null | undefined): ConnectTrackSummary | null {
  if (!t) return null;
  return {
    id: t.id,
    source: t.source === 'SC' ? 'SC' : t.source === 'LOCAL' ? 'LOCAL' : 'YT',
    sourceId: t.sourceId,
    title: t.title || 'Untitled',
    artist: t.artist || 'Unknown Artist',
    artists: t.artists,
    album: t.album || '',
    durationSec: typeof t.durationSec === 'number' ? Math.round(t.durationSec) : 0,
    artworkUrl: t.artworkUrl || t.thumbnail,
    externalUrl: t.externalUrl,
  };
}

function connectSummaryToTrack(s: ConnectTrackSummary, index = 0): Track {
  return {
    id: s.id,
    number: index + 1,
    title: s.title || 'Untitled',
    artist: s.artist || 'Unknown Artist',
    artists: s.artists,
    album: s.album || '',
    duration: formatDurationSec(s.durationSec || 0),
    durationSec: s.durationSec || 0,
    dateAdded: 'Otofy Connect',
    source: s.source === 'SC' ? 'SC' : s.source === 'LOCAL' ? 'LOCAL' : 'YT',
    sourceLabel: s.source === 'SC' ? 'SoundCloud' : s.source === 'LOCAL' ? 'Local' : 'YouTube Music',
    iconName: 'music',
    gradientFrom: '#142347',
    gradientTo: '#020617',
    isLiked: false,
    artworkUrl: s.artworkUrl,
    thumbnail: s.artworkUrl,
    sourceId: s.sourceId,
    externalUrl: s.externalUrl,
  };
}

interface ConnectStoreState {
  initialized: boolean;
  snapshot: ConnectStatusSnapshot | null;
  initConnect: () => () => void;
  setEnabled: (enabled: boolean) => Promise<void>;
  regeneratePin: () => Promise<void>;
  revokeDevices: () => Promise<void>;
  transferPlayback: (toDeviceId: string) => Promise<boolean>;
  sendCommand: (cmd: ConnectCommandPayload) => Promise<boolean>;
}

export const useConnectStore = create<ConnectStoreState>((set) => ({
  initialized: false,
  snapshot: null,

  initConnect: () => {
    if (typeof window === 'undefined' || !window.electronAPI?.getConnectStatus) {
      return () => {};
    }

    let disposed = false;
    void window.electronAPI.getConnectStatus().then((snap: ConnectStatusSnapshot) => {
      if (!disposed && snap) {
        set({ snapshot: snap, initialized: true });
      }
    });

    let transferredAwayUntil = 0;

    const unsubStatus = window.electronAPI.onConnectStatusChanged?.((snap: ConnectStatusSnapshot) => {
      if (!disposed && snap) {
        set({ snapshot: snap, initialized: true });
        // Enforce single-active-device invariant: if a remote device is active, ensure Desktop is paused
        if (snap.activeDeviceId && snap.activeDeviceId !== snap.localDeviceId) {
          transferredAwayUntil = Date.now() + 2500;
          void import('./playerStore').then(({ usePlayerStore }) => {
            if (usePlayerStore.getState().isPlaying) {
              usePlayerStore.getState().pause();
            }
          });
        }
      }
    });

    const unsubCommand = window.electronAPI.onConnectCommand?.(async (cmd: ConnectCommandPayload) => {
      const { usePlayerStore } = await import('./playerStore');
      const ps = usePlayerStore.getState();

      switch (cmd.action) {
        case 'play':
          void ps.play();
          break;
        case 'pause':
          ps.pause();
          break;
        case 'toggle':
          void ps.togglePlay();
          break;
        case 'next':
          void ps.nextTrack();
          break;
        case 'prev':
          void ps.prevTrack();
          break;
        case 'seek':
          if (typeof cmd.positionSec === 'number' && Number.isFinite(cmd.positionSec)) {
            ps.seek(Math.max(0, cmd.positionSec));
          }
          break;
        case 'volume':
          if (typeof cmd.volume === 'number' && Number.isFinite(cmd.volume)) {
            ps.setVolume(Math.max(0, Math.min(1, cmd.volume)));
          }
          break;
        case 'mute':
          if (typeof cmd.muted === 'boolean' && ps.isMuted !== cmd.muted) {
            ps.toggleMute();
          }
          break;
        case 'shuffle':
          if (typeof cmd.enabled === 'boolean' && ps.isShuffle !== cmd.enabled) {
            ps.toggleShuffle();
          }
          break;
        case 'repeat':
          if (cmd.mode && ps.repeatMode !== cmd.mode) {
            // Cycle up to 3 times to reach requested repeat mode
            for (let i = 0; i < 3; i++) {
              if (usePlayerStore.getState().repeatMode === cmd.mode) break;
              usePlayerStore.getState().cycleRepeat();
            }
          }
          break;
        case 'play_track':
          if (cmd.track) {
            const track = connectSummaryToTrack(cmd.track, 0);
            const queue = Array.isArray(cmd.queue) && cmd.queue.length > 0
              ? cmd.queue.map((q, idx) => connectSummaryToTrack(q, idx))
              : [track];
            await ps.playTrack(track, queue);
            // Abort if active device switched away while this track was buffering
            const latestSnap = useConnectStore.getState().snapshot;
            if (latestSnap && latestSnap.activeDeviceId !== latestSnap.localDeviceId) {
              usePlayerStore.getState().pause();
              break;
            }
            if (typeof cmd.positionSec === 'number' && cmd.positionSec > 1) {
              usePlayerStore.getState().seek(cmd.positionSec);
            }
            if (typeof cmd.volume === 'number' && Number.isFinite(cmd.volume)) {
              usePlayerStore.getState().setVolume(Math.max(0, Math.min(1, cmd.volume)));
            }
            if (cmd.autoPlay === false) {
              usePlayerStore.getState().pause();
            }
          }
          break;
        case 'queue_add':
          if (cmd.track) {
            const t = connectSummaryToTrack(cmd.track, ps.queue.length);
            usePlayerStore.setState((s) => ({ queue: [...s.queue, t] }));
          }
          break;
      }
    });

    // Push desktop state updates smoothly (event-driven + throttled position)
    let lastPushedAt = 0;
    let lastTrackId = '';
    let lastPlaying = false;
    let lastVol = -1;
    let unsubPlayer: (() => void) | undefined;

    void import('./playerStore').then(({ usePlayerStore }) => {
      if (disposed) return;
      const pushSnapshot = (force = false) => {
        const s = usePlayerStore.getState();
        // During handoff cooldown to Phone, kill any late-finishing Desktop buffer instead of reclaiming active
        const curSnap = useConnectStore.getState().snapshot;
        if (
          curSnap &&
          curSnap.activeDeviceId !== curSnap.localDeviceId &&
          s.isPlaying &&
          Date.now() < transferredAwayUntil
        ) {
          s.pause();
          return;
        }
        const tid = s.activeTrack?.id || '';
        const now = Date.now();
        const structural =
          force ||
          tid !== lastTrackId ||
          s.isPlaying !== lastPlaying ||
          Math.abs(s.volume - lastVol) > 0.01;
        if (!structural && now - lastPushedAt < 1000) return;
        lastPushedAt = now;
        lastTrackId = tid;
        lastPlaying = s.isPlaying;
        lastVol = s.volume;

        window.electronAPI?.updateConnectDesktopState?.({
          track: trackToConnectSummary(s.activeTrack),
          isPlaying: s.isPlaying,
          positionSec: s.currentTime || 0,
          durationSec: s.duration || s.activeTrack?.durationSec || 0,
          volume: s.volume,
          isMuted: s.isMuted,
          isShuffle: s.isShuffle,
          repeatMode: s.repeatMode,
          queue: s.queue
            .slice(0, 25)
            .map((t) => trackToConnectSummary(t))
            .filter((t): t is ConnectTrackSummary => t !== null),
          queueIndex: s.queueIndex,
        });
      };

      pushSnapshot(true);
      unsubPlayer = usePlayerStore.subscribe(() => {
        pushSnapshot(false);
      });
    });

    return () => {
      disposed = true;
      unsubStatus?.();
      unsubCommand?.();
      unsubPlayer?.();
    };
  },

  setEnabled: async (enabled) => {
    const snap = await window.electronAPI?.setConnectEnabled?.(enabled);
    if (snap) set({ snapshot: snap });
  },

  regeneratePin: async () => {
    const snap = await window.electronAPI?.regenerateConnectPin?.();
    if (snap) set({ snapshot: snap });
  },

  revokeDevices: async () => {
    const snap = await window.electronAPI?.revokeConnectDevices?.();
    if (snap) set({ snapshot: snap });
  },

  transferPlayback: async (toDeviceId) => {
    if (!window.electronAPI?.transferConnectPlayback) return false;
    return await window.electronAPI.transferConnectPlayback(toDeviceId);
  },

  sendCommand: async (cmd) => {
    if (!window.electronAPI?.sendConnectCommand) return false;
    return await window.electronAPI.sendConnectCommand(cmd);
  },
}));
