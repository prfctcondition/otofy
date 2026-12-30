import { create } from 'zustand';
import type { Track, SourceType } from '../types';
import audioEngine from '../audio/AudioEngine';
import repo from '../db/repository';
import useToastStore from './toastStore';
import { useSettingsStore } from './settingsStore';
import { useCloudAccountStore } from './cloudAccountStore';
import { listenTogetherService } from '../services/listenTogetherService';
import { useDownloadStore } from './downloadStore';
import { useNetworkStore } from './networkStore';
import { useLibraryStore } from './libraryStore';
import { isVisualSleep, subscribeVisualActivity } from '../utils/windowVisibility';

const logPlaybackEvent = (event: string, detail?: string) => {
  if (typeof window !== 'undefined') {
    window.electronAPI?.logPlaybackEvent?.(event, detail);
  }
};

interface PlayerState {
  activeTrack: Track | null;
  queue: Track[];
  queueIndex: number;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  isMuted: boolean;
  isShuffle: boolean;
  repeatMode: 'off' | 'all' | 'one';
  isSeeking: boolean;
  isBuffering: boolean;
  playbackError: string | null;
  isCrossfading: boolean;
  isAutoplayLoading: boolean;
  isLoadingAutoplay: boolean;
  cachedTracks: Track[];
  playbackHistory: Track[];
  queueSource?: 'playlist' | 'album' | 'artist' | 'radio' | 'single';
  activeQueueContextId: string | null;
}

export interface PlayTrackOptions {
  bypassGuestGuard?: boolean;
  startTimeSec?: number;
  isGuestRetry?: boolean;
}

interface PlayerActions {
  playTrack: (
    track: Track,
    queue?: Track[],
    source?: 'playlist' | 'album' | 'artist' | 'radio' | 'single',
    isBackwardNavigation?: boolean,
    options?: PlayTrackOptions
  ) => Promise<void>;
  replayCurrentTrack: () => Promise<void>;
  setActiveTrackOnly: (track: Track) => void;
  play: () => Promise<void>;
  pause: () => void;
  togglePlay: () => Promise<void>;
  nextTrack: () => Promise<void>;
  prevTrack: () => Promise<void>;
  seek: (time: number) => void;
  setIsSeeking: (seeking: boolean) => void;
  setVolume: (volume: number) => void;
  toggleMute: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  hydratePlaybackModes: () => Promise<void>;
  setActiveQueueContextId: (contextId: string | null) => void;
  setCurrentTime: (time: number) => void;
  setDuration: (duration: number) => void;
  setIsPlaying: (playing: boolean) => void;
  setIsBuffering: (buffering: boolean) => void;
  clearPlaybackError: () => void;
  toggleActiveTrackLike: (isLiked?: boolean) => void;
  jumpToQueueIndex: (index: number, isBackwardNavigation?: boolean) => Promise<void>;
  addToQueue: (tracks: Track | Track[]) => void;
  removeFromQueue: (index: number) => void;
  reorderQueue: (fromIndex: number, toIndex: number) => void;
  clearManualQueue: () => void;
  clearQueue: () => void;
  initAudioListeners: () => () => void;
  appendAutoplayTracks: () => Promise<void>;
  startTrackRadio: (track: Track) => Promise<void>;
  enqueueSongRequest: (
    track: Track,
    options?: { interruptWithCrossfade?: boolean; crossfadeDurationSec?: number }
  ) => Promise<void>;
  removeSongRequestById: (trackId: string) => void;
  playSongRequestNow: (trackId: string, crossfadeDurationSec?: number) => Promise<void>;
  clearPendingSongRequests: () => void;
  getCachedTracks: () => Track[];
}

export const cleanTrackId = (id: string): string => {
  if (!id) return '';
  if (id.startsWith('wave-') || id.startsWith('track-') || id.startsWith('local-') || id.startsWith('sp-')) {
    return '';
  }
  const srMatch = id.match(/^sr-(?:yt|sc)-([^-]+)-/);
  if (srMatch) return srMatch[1];
  if (id.startsWith('sc-') || id.startsWith('dm-sc-') || id.toLowerCase().includes('-sc-')) {
    const scMatch = id.match(/(\d+)$/);
    if (scMatch) return scMatch[1];
  }
  if (/^[a-zA-Z0-9_-]{11}$/.test(id)) {
    return id;
  }
  const ytMatch = id.match(/^(?:yt-|dm-yt-\d+-|artist-yt-[^-]+-\d+-|album-yt-\d+-)([a-zA-Z0-9_-]{11})$/);
  if (ytMatch) return ytMatch[1];

  const ytUrlMatch = id.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
  if (ytUrlMatch) return ytUrlMatch[1];

  return id
    .replace(/^dm-(?:yt-|sc-)?\d+-\d+-/, '')
    .replace(/^dm-(?:yt-|sc-)?\d+-/, '')
    .replace(/^artist-(?:yt|sc)-[^-]+-\d+-/, '')
    .replace(/^album-(?:yt|sc)-\d+-/, '')
    .replace(/^(?:sc-|yt-|dm-)/, '');
};

export const parseDurationToSeconds = (dur: string | number | undefined | null): number => {
  if (typeof dur === 'number' && Number.isFinite(dur) && dur > 0) return dur;
  if (!dur || typeof dur !== 'string') return 0;
  const parts = dur.split(':').map((p) => parseFloat(p));
  if (parts.some((p) => isNaN(p))) return 0;
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  } else if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return 0;
};

export const toPlayableStreamUrl = (url: string): string => {
  if (!url) return '';
  if (url.startsWith('/api/music/') || url.startsWith('blob:') || url.startsWith('data:')) {
    return url;
  }
  // In Electron or file:// protocol, local proxy endpoint does not exist and Electron's
  // main process session already attaches CORS bypass headers to all CDN audio requests.
  if (typeof window !== 'undefined' && (Boolean(window.electronAPI) || window.location.protocol.startsWith('file'))) {
    return url;
  }
  // Any googlevideo CDN url lacks CORS headers; proxying through local streaming proxy
  // ensures standard CORS headers, range requests, and eliminates browser format/source errors.
  if (url.includes('googlevideo.com')) {
    return `/api/music/proxy-stream?url=${encodeURIComponent(url)}`;
  }
  return url;
};

let consecutiveErrorsCount = 0;
let currentPlayRequestId = 0;
let lastErrorHandledRequestId = 0;
let recoveringRequestId = 0;
let currentPrefetchTimer: ReturnType<typeof setTimeout> | null = null;
let currentSecondPrefetchTimer: ReturnType<typeof setTimeout> | null = null;
let hasLoggedCurrentTrackHistory = false;
let currentTrackHistoryId: string | null = null;
let activeTrackPlayDuration = 0;
let lastTimeUpdateTimestamp = 0;
let lastPositionSync = 0;
let lastDiscordSync = 0;
let lastPrevClickTime = 0;
let shufflePlayedIndices: number[] = [];
let plannedNextShuffleIndex: number | null = null;
let resumeIndexAfterSongRequests: number | null = null;

const MAX_CACHED_TRACKS = 50;

const isAbortError = (err: any): boolean => {
  if (!err) return false;
  if (err.name === 'AbortError') return true;
  const msg = String(err.message || '').toLowerCase();
  return (
    msg.includes('aborterror') ||
    msg.includes('interrupted by a new load request') ||
    msg.includes('the play() request was interrupted')
  );
};

const upsertCachedTrack = (cachedTracks: Track[], track: Track, url: string): Track[] => {
  const filtered = cachedTracks.filter((t) => t.id !== track.id);
  filtered.push({ ...track, streamUrl: url });
  if (filtered.length > MAX_CACHED_TRACKS) {
    return filtered.slice(filtered.length - MAX_CACHED_TRACKS);
  }
  return filtered;
};

const getNextShuffleQueueIndex = (queueLen: number, curIdx: number): number => {
  if (queueLen <= 1) return 0;
  let unplayed: number[] = [];
  for (let i = 0; i < queueLen; i++) {
    if (i !== curIdx && !shufflePlayedIndices.includes(i)) {
      unplayed.push(i);
    }
  }

  if (unplayed.length === 0) {
    shufflePlayedIndices = [];
    for (let i = 0; i < queueLen; i++) {
      if (i !== curIdx) {
        unplayed.push(i);
      }
    }
  }

  if (unplayed.length === 0) return 0;
  const randPos = Math.floor(Math.random() / (1 / unplayed.length));
  const chosen = unplayed[randPos];
  shufflePlayedIndices.push(chosen);
  return chosen;
};

const peekNextShuffleQueueIndex = (queueLen: number, curIdx: number): number => {
  if (queueLen <= 1) return 0;
  if (plannedNextShuffleIndex !== null && plannedNextShuffleIndex < queueLen && plannedNextShuffleIndex !== curIdx) {
    return plannedNextShuffleIndex;
  }
  plannedNextShuffleIndex = getNextShuffleQueueIndex(queueLen, curIdx);
  return plannedNextShuffleIndex;
};

const consumeNextShuffleQueueIndex = (queueLen: number, curIdx: number): number => {
  if (plannedNextShuffleIndex !== null && plannedNextShuffleIndex < queueLen && plannedNextShuffleIndex !== curIdx) {
    const next = plannedNextShuffleIndex;
    plannedNextShuffleIndex = null;
    return next;
  }
  plannedNextShuffleIndex = null;
  return getNextShuffleQueueIndex(queueLen, curIdx);
};

let shuffleForwardStack: Track[] = [];

const resetShuffleHistory = (startingIndex?: number) => {
  plannedNextShuffleIndex = null;
  shuffleForwardStack = [];
  shufflePlayedIndices = typeof startingIndex === 'number' && startingIndex >= 0 ? [startingIndex] : [];
};

const adjustShuffleOnInsert = (insertIdx: number) => {
  shufflePlayedIndices = shufflePlayedIndices.map((idx) => (idx >= insertIdx ? idx + 1 : idx));
  if (plannedNextShuffleIndex !== null && plannedNextShuffleIndex >= insertIdx) {
    plannedNextShuffleIndex += 1;
  }
  if (resumeIndexAfterSongRequests !== null && resumeIndexAfterSongRequests >= insertIdx) {
    resumeIndexAfterSongRequests += 1;
  }
};

const adjustShuffleOnRemove = (removedIdx: number) => {
  shufflePlayedIndices = shufflePlayedIndices
    .filter((idx) => idx !== removedIdx)
    .map((idx) => (idx > removedIdx ? idx - 1 : idx));
  if (plannedNextShuffleIndex !== null) {
    if (plannedNextShuffleIndex === removedIdx) {
      plannedNextShuffleIndex = null;
    } else if (plannedNextShuffleIndex > removedIdx) {
      plannedNextShuffleIndex -= 1;
    }
  }
  if (resumeIndexAfterSongRequests !== null && removedIdx < resumeIndexAfterSongRequests) {
    resumeIndexAfterSongRequests -= 1;
  }
};

const resetTrackHistoryState = (newTrackId?: string | null) => {
  hasLoggedCurrentTrackHistory = false;
  currentTrackHistoryId = newTrackId || null;
  activeTrackPlayDuration = 0;
  lastTimeUpdateTimestamp = Date.now();
};

const commitTrackToHistory = async (track: Track | null | undefined) => {
  if (!track || !track.id) return;
  if (hasLoggedCurrentTrackHistory && currentTrackHistoryId === track.id) return;
  hasLoggedCurrentTrackHistory = true;
  currentTrackHistoryId = track.id;
  try {
    await repo.recordTrackHistory(track);
    const libState = useLibraryStore.getState();
    const isHistoryActive = libState.selectedPlaylistId === 'pl-history' || libState.viewingPlaylist?.id === 'pl-history';
    if (isHistoryActive) {
      await libState.refreshHistoryTracks();
    }
  } catch (err) {
    console.warn('[PlayerStore] commitTrackToHistory failed:', err);
  }
};

let obsSpectrumTimer: ReturnType<typeof setInterval> | null = null;
let obsClientsCount = 0;

const startObsSpectrumLoop = () => {
  if (obsSpectrumTimer || obsClientsCount <= 0) return;
  obsSpectrumTimer = setInterval(() => {
    if (typeof window === 'undefined' || !window.electronAPI?.sendObsSpectrum) return;
    const isPlaying = usePlayerStore.getState().isPlaying;
    if (!isPlaying || obsClientsCount <= 0) {
      stopObsSpectrumLoop();
      return;
    }
    const bars = audioEngine.getVisualizerBars(18);
    window.electronAPI.sendObsSpectrum(bars);
  }, 40);
};

const stopObsSpectrumLoop = () => {
  const wasRunning = obsSpectrumTimer !== null;
  if (obsSpectrumTimer) {
    clearInterval(obsSpectrumTimer);
    obsSpectrumTimer = null;
  }
  if (wasRunning && obsClientsCount > 0 && typeof window !== 'undefined' && window.electronAPI?.sendObsSpectrum) {
    window.electronAPI.sendObsSpectrum([2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2]);
  }
};

const syncDiscordPresence = (
  track: Track | null | undefined,
  isPlaying: boolean,
  currentSec: number,
  durationSec: number,
  reason: 'event' | 'periodic' = 'event'
) => {
  if (isPlaying && track) {
    startObsSpectrumLoop();
  } else {
    stopObsSpectrumLoop();
  }

  const ltSnap = listenTogetherService.getSnapshot();
  const ltEnabled = useSettingsStore.getState().listenTogetherViaDiscord !== false;
  const cloudUser = useCloudAccountStore.getState().user;

  if (isPlaying && track && ltEnabled && ltSnap.role !== 'guest') {
    const badge: 'creator' | 'crimson' | undefined =
      cloudUser?.badge === 'creator' || cloudUser?.badge === 'crimson'
        ? cloudUser.badge
        : undefined;
    listenTogetherService.ensureHosting(
      cloudUser?.username || '',
      cloudUser?.avatarUrl || undefined,
      badge
    );
    if (reason === 'event') {
      listenTogetherService.notifyHostEvent(track, true, currentSec, usePlayerStore.getState().queue);
    }
  } else if (ltSnap.role === 'host' && reason === 'event') {
    listenTogetherService.notifyHostEvent(track || null, false, currentSec, usePlayerStore.getState().queue);
  }

  if (typeof window !== 'undefined' && window.electronAPI?.updateDiscordPresence) {
    if (!track || !isPlaying) {
      window.electronAPI.updateDiscordPresence({
        isPlaying: false,
        title: track?.title || '',
        artist: track?.artist || '',
        artworkUrl: track?.artworkUrl || track?.thumbnail || '',
        durationSec: durationSec || track?.durationSec || 0,
        currentSec: currentSec || 0,
        requestedBy: track?.requestedBy || '',
      }).catch(() => {});
    } else {
      const dur =
        (Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0) ||
        track.durationSec ||
        (track.duration ? parseDurationToSeconds(track.duration) : 0) ||
        (usePlayerStore.getState().duration > 0 ? usePlayerStore.getState().duration : 0) ||
        0;

      const activeLtToken =
        ltEnabled && ltSnap.role !== 'guest'
          ? listenTogetherService.getSessionToken()
          : ltSnap.role === 'guest' && ltSnap.activeRoomToken
          ? ltSnap.activeRoomToken
          : undefined;

      window.electronAPI.updateDiscordPresence({
        title: track.title,
        artist: track.artist,
        source: track.source,
        sourceId: track.sourceId || cleanTrackId(track.id) || undefined,
        durationSec: dur,
        currentSec,
        isPlaying: true,
        artworkUrl: track.artworkUrl || track.thumbnail,
        requestedBy: track.requestedBy || '',
        activityType: useSettingsStore.getState().discordPresenceMode === 'listening' ? 2 : 0,
        listenTogetherToken: activeLtToken,
      }).catch(() => {});
    }
  }
};

let srSnapshotTimer: ReturnType<typeof setTimeout> | null = null;
let srEnqueueChain: Promise<void> = Promise.resolve();

const pushSongRequestSnapshotNow = () => {
  if (typeof window === 'undefined' || !window.electronAPI?.syncSongRequestQueueSnapshot) return;
  const st = usePlayerStore.getState();
  const active = st.activeTrack;
  const nowPlaying = active
    ? {
        id: active.id,
        sourceId: active.sourceId || cleanTrackId(active.id) || undefined,
        title: active.title,
        artist: active.artist,
        durationSec: active.durationSec || parseDurationToSeconds(active.duration) || st.duration || 0,
        isPlaying: st.isPlaying,
        isSongRequest: Boolean(active.isSongRequest),
        requestedBy: active.requestedBy,
        artworkUrl: active.artworkUrl || active.thumbnail || undefined,
        srRewardId: active.srRewardId,
        srRedemptionId: active.srRedemptionId,
      }
    : null;

  const startIdx = st.queueIndex >= 0 ? st.queueIndex + 1 : 0;
  const allUpcoming = st.queue.slice(startIdx);
  const pendingRequests = allUpcoming
    .filter((t) => Boolean(t?.isSongRequest))
    .map((t, idx) => ({
      id: t.id,
      sourceId: t.sourceId || cleanTrackId(t.id) || undefined,
      title: t.title,
      artist: t.artist,
      durationSec: t.durationSec || parseDurationToSeconds(t.duration) || 0,
      requestedBy: t.requestedBy || 'Viewer',
      position: idx + 1,
      artworkUrl: t.artworkUrl || t.thumbnail || undefined,
      srRewardId: t.srRewardId,
      srRedemptionId: t.srRedemptionId,
    }));

  const upcomingTracks = allUpcoming.slice(0, 60).map((t, idx) => ({
    id: t.id,
    sourceId: t.sourceId || cleanTrackId(t.id) || undefined,
    title: t.title,
    artist: t.artist,
    durationSec: t.durationSec || parseDurationToSeconds(t.duration) || 0,
    artworkUrl: t.artworkUrl || t.thumbnail || undefined,
    isSongRequest: Boolean(t.isSongRequest),
    ...(t.isSongRequest ? { requestedBy: t.requestedBy || 'Viewer' } : {}),
    srRewardId: t.srRewardId,
    srRedemptionId: t.srRedemptionId,
    position: idx + 1,
  }));

  window.electronAPI.syncSongRequestQueueSnapshot({
    nowPlaying,
    pendingRequests,
    upcomingTracks,
    totalUpcoming: allUpcoming.length,
  });
};

const scheduleSongRequestSnapshotSync = (immediate = false) => {
  if (srSnapshotTimer) {
    clearTimeout(srSnapshotTimer);
    srSnapshotTimer = null;
  }
  if (immediate) {
    pushSongRequestSnapshotNow();
    return;
  }
  srSnapshotTimer = setTimeout(() => {
    srSnapshotTimer = null;
    pushSongRequestSnapshotNow();
  }, 150);
};

let loadWatchdogTimer: ReturnType<typeof setTimeout> | null = null;
let loadWatchdogKey: string | null = null;
let lastMediaNavAt = 0;

const clearLoadWatchdog = () => {
  if (loadWatchdogTimer) {
    clearTimeout(loadWatchdogTimer);
    loadWatchdogTimer = null;
  }
  loadWatchdogKey = null;
};

const invalidatePoisonedStream = (track: Track | null | undefined) => {
  if (!track) return;
  delete track.streamUrl;
  const rawId = track.sourceId || track.id;
  const targetId = cleanTrackId(rawId);
  if (targetId && typeof window !== 'undefined' && window.electronAPI?.invalidateStreamCache) {
    window.electronAPI.invalidateStreamCache(targetId, track.source).catch(() => {});
  }
  usePlayerStore.setState((s) => ({
    cachedTracks: s.cachedTracks.map((t) =>
      t.id === track.id ? { ...t, streamUrl: undefined } : t
    ),
    queue: s.queue.map((t) =>
      t.id === track.id ? { ...t, streamUrl: undefined } : t
    ),
  }));
};

const syncTaskbarState = (override?: {
  track?: Track | null;
  isPlaying?: boolean;
  isBuffering?: boolean;
  isLiked?: boolean;
}) => {
  if (typeof window === 'undefined' || !window.electronAPI?.updateTaskbarState) return;
  const state = usePlayerStore.getState();
  const track = override?.track !== undefined ? override.track : state.activeTrack;
  const isPlaying = override?.isPlaying !== undefined ? override.isPlaying : state.isPlaying;
  const isBuffering = override?.isBuffering !== undefined ? override.isBuffering : state.isBuffering;
  const isLiked =
    override?.isLiked !== undefined
      ? override.isLiked
      : Boolean(track?.isLiked);

  const titleText =
    track?.title
      ? track.artist
        ? `${track.artist} - ${track.title}`
        : track.title
      : 'Otofy';
  if (typeof document !== 'undefined') {
    document.title = titleText;
  }

  window.electronAPI.updateTaskbarState({
    hasTrack: Boolean(track),
    isPlaying: Boolean(track && isPlaying),
    isBuffering: Boolean(track && isBuffering),
    isLiked,
    title: track?.title,
    artist: track?.artist,
  });
};

const getPlaybackFailureCopy = () => {
  const lang = useSettingsStore.getState().language || 'en';
  if (lang === 'ru') {
    return {
      title: 'Не удалось воспроизвести трек',
      message: 'Источник временно недоступен или поток прервался. Нажмите «Повторить» или выберите другой трек.',
      retryLabel: 'Повторить',
    };
  }
  return {
    title: 'Could Not Load Track',
    message: 'Stream unavailable or interrupted. Check your connection and try again.',
    retryLabel: 'Retry',
  };
};

const notifyBotChallengeOrRepeatedErrors = (onRetry?: () => void) => {
  const { title, message, retryLabel } = getPlaybackFailureCopy();
  useToastStore.getState().addToast({
    type: 'warning',
    title,
    message,
    duration: 8000,
    ...(onRetry
      ? {
          action: {
            label: retryLabel,
            onClick: onRetry,
          },
        }
      : {}),
  });
};

const resolveStreamUrl = async (
  track: Track,
  excludeIds: string[] = [],
  forceRefresh = false,
  isPrefetch = false
): Promise<{
  url: string;
  error?: string;
  errorCode?: string;
  resolvedVideoId?: string;
  isAlternative?: boolean;
}> => {
  // 0. Check if track is downloaded locally on disk
  if (!excludeIds.length && !forceRefresh) {
    const dlState = useDownloadStore.getState().downloads[track.id];
    if (dlState?.status === 'completed' && dlState.filePath) {
      return { url: `atom://local/${encodeURIComponent(dlState.filePath)}` };
    }
    if (window.electronAPI?.checkDownloadStatus) {
      try {
        const statusMap = await window.electronAPI.checkDownloadStatus([track]);
        if (statusMap && statusMap[track.id]?.downloaded && statusMap[track.id]?.filePath) {
          return { url: `atom://local/${encodeURIComponent(statusMap[track.id].filePath!)}` };
        }
      } catch {}
    }
  }

  // 0.1 Check offline mode
  const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
  if (!isOnline) {
    useToastStore.getState().warning(
      'Offline Mode',
      'You are offline. Only downloaded or cached tracks are available.'
    );
    return { url: '', error: 'You are offline. Only downloaded or cached tracks are available.' };
  }

  // Force refresh clears stale cached streamUrl on the track object
  if (forceRefresh) {
    delete track.streamUrl;
  }

  // If track already has a direct stream URL and no exclusions/forceRefresh requested, check expiration
  if (track.streamUrl && !excludeIds.length && !forceRefresh) {
    if (track.streamUrl.includes('googlevideo.com')) {
      const match = track.streamUrl.match(/[?&]expire=(\d+)/);
      if (match && Date.now() < parseInt(match[1], 10) * 1000 - 120000) {
        return { url: toPlayableStreamUrl(track.streamUrl) };
      }
      delete track.streamUrl;
    } else if (track.streamUrl.startsWith('atom:') || track.streamUrl.startsWith('blob:')) {
      return { url: track.streamUrl };
    }
  }

  const rawId = (track.sourceId && !track.sourceId.startsWith('wave-') && !track.sourceId.startsWith('track-') && !track.sourceId.startsWith('local-') && !track.sourceId.startsWith('sp-'))
    ? track.sourceId
    : (track.id && !track.id.startsWith('wave-') && !track.id.startsWith('track-') && !track.id.startsWith('local-') && !track.id.startsWith('sp-') ? track.id : '');
  let targetId = cleanTrackId(rawId);
  let effectiveSource = track.source;

  // Lazy on-demand matching for instant-imported Spotify tracks (`sp-...` without sourceId yet)
  if (!targetId && track.id.startsWith('sp-') && window.electronAPI?.importAndMatchSpotify) {
    try {
      const matched = await window.electronAPI.importAndMatchSpotify({
        tracks: [
          {
            title: track.title,
            artist: track.artist,
            artists: track.artists,
            durationMs: (track.durationSec || 0) * 1000,
            durationSec: track.durationSec || 0,
          },
        ],
        playlistTitle: track.album || 'Spotify',
      });
      const hit = matched?.tracks?.[0];
      if (hit?.sourceId) {
        targetId = cleanTrackId(hit.sourceId) || hit.sourceId;
        effectiveSource = hit.source || 'YT';
        track.sourceId = targetId;
        track.source = effectiveSource;
        track.sourceLabel = hit.sourceLabel || (effectiveSource === 'SC' ? 'SoundCloud' : 'YouTube Music');
        if (hit.externalUrl) track.externalUrl = hit.externalUrl;
        void repo.putTrack({ ...track }).catch(() => {});
        usePlayerStore.setState((s) => ({
          activeTrack:
            s.activeTrack?.id === track.id
              ? { ...s.activeTrack, sourceId: targetId, source: effectiveSource }
              : s.activeTrack,
          queue: s.queue.map((q) =>
            q.id === track.id ? { ...q, sourceId: targetId, source: effectiveSource } : q
          ),
        }));
      }
    } catch {}
  }

  if (!targetId && track.id.startsWith('sp-')) {
    return { url: '', error: 'Could not find a playable stream for this Spotify track.' };
  }
  let lastError = '';
  let lastErrorCode: string | undefined;

  // 1. Try Electron IPC resolver
  if (window.electronAPI && targetId) {
    try {
      const info = await window.electronAPI.resolveStream(
        targetId,
        effectiveSource,
        track.title,
        track.artist,
        excludeIds,
        track.durationSec,
        forceRefresh,
        isPrefetch
      );
      if (info && info.url) {
        // Verify stream identity for direct 11-char YouTube videoIds
        const isDirectYtId =
          track.source !== 'SC' && /^[a-zA-Z0-9_-]{11}$/.test(targetId);
        if (
          isDirectYtId &&
          !info.isAlternative &&
          info.resolvedVideoId &&
          info.resolvedVideoId !== targetId
        ) {
          console.warn(
            `[Player] Discarding mismatched stream for "${track.title}": expected ${targetId}, got ${info.resolvedVideoId}`
          );
          invalidatePoisonedStream(track);
          return { url: '', error: 'Stream videoId mismatch' };
        }
        return {
          url: toPlayableStreamUrl(info.url),
          resolvedVideoId: info.resolvedVideoId,
          isAlternative: info.isAlternative,
        };
      }
    } catch (err: any) {
      const msg = err?.message || '';
      if (err?.name === 'AbortError' || msg.includes('Stream resolve aborted')) {
        return { url: '', error: msg, errorCode: 'ABORTED' };
      }
      console.warn('[Player] Stream resolve via Electron IPC failed:', err);
      lastError = msg;
      if (err?.code) {
        lastErrorCode = err.code;
      } else if (msg.includes('YOUTUBE_PLAYABILITY_UNAVAILABLE')) {
        lastErrorCode = 'YOUTUBE_PLAYABILITY_UNAVAILABLE';
      } else if (msg.includes('YOUTUBE_BOT_CHALLENGE')) {
        lastErrorCode = 'YOUTUBE_BOT_CHALLENGE';
      }
    }
  }

  // 2. Try Vite dev server music resolver (only in standalone browser dev mode)
  if (!window.electronAPI) {
    try {
      const res = await fetch(
        `/api/music/resolve?id=${encodeURIComponent(targetId)}&source=${encodeURIComponent(track.source)}&title=${encodeURIComponent(track.title || '')}&artist=${encodeURIComponent(track.artist || '')}`
      );
      if (res.ok) {
        const info = await res.json();
        if (info && info.url) return { url: toPlayableStreamUrl(info.url) };
      } else {
        const errData = await res.json().catch(() => null);
        if (errData?.error) lastError = errData.error;
      }
    } catch (err: any) {
      lastError = err?.message || '';
    }
  }

  // 3. For SoundCloud tracks only, direct client-side fallback (no cross-source fallback for YouTube)
  if (track.source === 'SC') {
    try {
      const clientId = 'V7f0p2q7JD4voO1Esqg6bwwtNYcYAtLC';
      const scId = targetId;

      if (scId) {
        const trackRes = await fetch(`https://api-v2.soundcloud.com/tracks/${scId}?client_id=${clientId}`);
        if (trackRes.ok) {
          const trackData = await trackRes.json();
          const trans = trackData?.media?.transcodings?.find((t: any) => t.format?.protocol === 'progressive') ||
                        trackData?.media?.transcodings?.[0];
          if (trans && trans.url) {
            const streamRes = await fetch(`${trans.url}?client_id=${clientId}`);
            if (streamRes.ok) {
              const streamData = await streamRes.json();
              if (streamData?.url) return { url: toPlayableStreamUrl(streamData.url) };
            }
          }
        }
      }
    } catch (e: any) {
      console.warn('[Player] Direct SoundCloud stream resolve failed:', e);
      if (!lastError) lastError = e?.message || '';
    }
  }

  return { url: '', error: lastError, errorCode: lastErrorCode };
};

const recoverAndPlayTrack = async (
  failedTrack: Track,
  requestId: number,
  set: any,
  allowAlternative = false
): Promise<'recovered' | 'aborted' | 'failed'> => {
  if (requestId !== currentPlayRequestId) return 'aborted';
  if (recoveringRequestId === requestId) return 'aborted';
  recoveringRequestId = requestId;
  invalidatePoisonedStream(failedTrack);

  const trackCanonical = getTrackCanonicalKey(failedTrack);
  const isStillActiveTrack = () =>
    requestId === currentPlayRequestId &&
    getTrackCanonicalKey(usePlayerStore.getState().activeTrack) === trackCanonical;

  console.warn(`[Player] Primary stream failed for "${failedTrack.title}". Invalidating cache and retrying with forceRefresh...`);
  set({ isBuffering: true, playbackError: null });

  try {
    const rawId = failedTrack.sourceId || failedTrack.id;
    const targetId = cleanTrackId(rawId);

    // Step 1: 1 retry of the EXACT same videoId with forceRefresh: true (bypassing stream cache)
    const freshRes = await resolveStreamUrl(failedTrack, [], true);
    if (!isStillActiveTrack()) return 'aborted';

    if (freshRes.url) {
      try {
        await audioEngine.loadTrack(freshRes.url, trackCanonical);
        if (!isStillActiveTrack()) return 'aborted';
        await audioEngine.play();
        if (!isStillActiveTrack()) return 'aborted';
        failedTrack.streamUrl = freshRes.url;
        set((s: any) => ({
          isPlaying: true,
          isBuffering: false,
          playbackError: null,
          duration: audioEngine.duration || failedTrack.durationSec || s.duration || 0,
          cachedTracks: upsertCachedTrack(s.cachedTracks, failedTrack, freshRes.url),
        }));
        return 'recovered';
      } catch (playErr: any) {
        if (!isStillActiveTrack()) {
          return 'aborted';
        }
        console.warn('[Player] forceRefresh play failed:', playErr);
      }
    }

    // Step 2: ONLY try an alternative upload if the video itself was explicitly reported unavailable
    // by YouTube (or for SoundCloud). NEVER substitute another upload on transient VPN/network timeouts!
    const shouldTryAlt =
      failedTrack.source === 'SC' ||
      allowAlternative ||
      freshRes.errorCode === 'YOUTUBE_PLAYABILITY_UNAVAILABLE';

    if (shouldTryAlt) {
      const altRes = await resolveStreamUrl(failedTrack, targetId ? [targetId] : [], true);
      if (!isStillActiveTrack()) return 'aborted';

      if (altRes.url) {
        try {
          await audioEngine.loadTrack(altRes.url, trackCanonical);
          if (!isStillActiveTrack()) return 'aborted';
          await audioEngine.play();
          if (!isStillActiveTrack()) return 'aborted';
          failedTrack.streamUrl = altRes.url;
          set((s: any) => ({
            isPlaying: true,
            isBuffering: false,
            playbackError: null,
            duration: audioEngine.duration || failedTrack.durationSec || s.duration || 0,
            cachedTracks: upsertCachedTrack(s.cachedTracks, failedTrack, altRes.url),
          }));
          useToastStore.getState().success(
            'Stream Restored',
            `Connected to alternative official source for "${failedTrack.title}".`
          );
          return 'recovered';
        } catch (altPlayErr: any) {
          if (!isStillActiveTrack()) {
            return 'aborted';
          }
          console.warn('[Player] Alternative source play failed:', altPlayErr);
        }
      }
    }
  } catch (err: any) {
    if (!isStillActiveTrack()) {
      return 'aborted';
    }
    console.warn('[Player] Stream recovery error:', err);
  } finally {
    if (recoveringRequestId === requestId) {
      recoveringRequestId = 0;
    }
  }

  return !isStillActiveTrack() ? 'aborted' : 'failed';
};

const STORAGE_KEY_VOLUME = 'otofy_saved_volume';
const STORAGE_KEY_LAST_TRACK = 'otofy_last_active_track';
const STORAGE_KEY_LAST_QUEUE = 'otofy_last_queue';
const STORAGE_KEY_LAST_QUEUE_INDEX = 'otofy_last_queue_index';
const STORAGE_KEY_LAST_QUEUE_SOURCE = 'otofy_last_queue_source';
const STORAGE_KEY_SHUFFLE = 'otofy_shuffle_enabled';
const STORAGE_KEY_REPEAT = 'otofy_repeat_mode';
const DB_KEY_SHUFFLE = 'player_shuffle_enabled';
const DB_KEY_REPEAT = 'player_repeat_mode';
const MAX_PERSISTED_QUEUE_TRACKS = 150;

let userChangedShuffleThisSession = false;
let userChangedRepeatThisSession = false;

export const getInitialSavedShuffle = (): boolean => {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      return localStorage.getItem(STORAGE_KEY_SHUFFLE) === 'true';
    } catch {}
  }
  return false;
};

export const getInitialSavedRepeatMode = (): 'off' | 'all' | 'one' => {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_REPEAT);
      if (raw === 'off' || raw === 'all' || raw === 'one') {
        return raw;
      }
    } catch {}
  }
  return 'off';
};

const persistSavedShuffle = (enabled: boolean) => {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      localStorage.setItem(STORAGE_KEY_SHUFFLE, String(enabled));
    } catch {}
  }
  void repo.setSetting(DB_KEY_SHUFFLE, String(enabled)).catch(() => {});
};

const persistSavedRepeatMode = (mode: 'off' | 'all' | 'one') => {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      localStorage.setItem(STORAGE_KEY_REPEAT, mode);
    } catch {}
  }
  void repo.setSetting(DB_KEY_REPEAT, mode).catch(() => {});
};

export const getInitialSavedVolume = (): number => {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_VOLUME);
      if (saved !== null) {
        const val = parseFloat(saved);
        if (Number.isFinite(val) && val >= 0 && val <= 1) {
          return val;
        }
      }
    } catch {}
  }
  return 0.5; // Safe default (50%), strictly not 1.0
};

const sanitizeTrackForStorage = (t: Track): Track => {
  if (!t || !t.streamUrl || t.streamUrl.startsWith('atom:') || t.streamUrl.startsWith('blob:')) {
    return t;
  }
  const copy = { ...t };
  delete copy.streamUrl;
  return copy;
};

export const getInitialLastActiveTrack = (): Track | null => {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_LAST_TRACK);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && parsed.id && parsed.title) {
          return sanitizeTrackForStorage(parsed as Track);
        }
      }
    } catch {}
  }
  return null;
};

export const getInitialLastQueue = (): Track[] => {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_LAST_QUEUE);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.map((t: Track) => sanitizeTrackForStorage(t));
        }
      }
    } catch {}
  }
  return [];
};

export const getInitialLastQueueIndex = (): number => {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_LAST_QUEUE_INDEX);
      if (raw !== null) {
        const parsed = parseInt(raw, 10);
        if (Number.isFinite(parsed) && parsed >= 0) {
          return parsed;
        }
      }
    } catch {}
  }
  return 0;
};

export const getInitialLastQueueSource = (): 'playlist' | 'album' | 'artist' | 'radio' | 'single' | undefined => {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_LAST_QUEUE_SOURCE);
      if (raw && ['playlist', 'album', 'artist', 'radio', 'single'].includes(raw)) {
        return raw as any;
      }
    } catch {}
  }
  return undefined;
};

const persistLastActiveTrack = (track: Track | null) => {
  if (!track || typeof window === 'undefined' || !window.localStorage) return;
  try {
    localStorage.setItem(STORAGE_KEY_LAST_TRACK, JSON.stringify(sanitizeTrackForStorage(track)));
  } catch {}
};

const persistLastQueue = (queue: Track[], queueIndex: number, queueSource?: string) => {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    // Cap persisted queue size around queueIndex so localStorage never hits the 5MB QuotaExceededError
    let sliced = queue;
    let adjustedIndex = queueIndex;
    if (queue.length > MAX_PERSISTED_QUEUE_TRACKS) {
      const safeIdx = Math.max(0, Math.min(queue.length - 1, queueIndex));
      const half = Math.floor(MAX_PERSISTED_QUEUE_TRACKS / 2);
      let start = Math.max(0, safeIdx - half);
      let end = start + MAX_PERSISTED_QUEUE_TRACKS;
      if (end > queue.length) {
        end = queue.length;
        start = Math.max(0, end - MAX_PERSISTED_QUEUE_TRACKS);
      }
      sliced = queue.slice(start, end);
      adjustedIndex = safeIdx - start;
    }
    const cleanQueue = sliced.map((t) => sanitizeTrackForStorage(t));
    localStorage.setItem(STORAGE_KEY_LAST_QUEUE, JSON.stringify(cleanQueue));
    localStorage.setItem(STORAGE_KEY_LAST_QUEUE_INDEX, String(adjustedIndex));
    if (queueSource) {
      localStorage.setItem(STORAGE_KEY_LAST_QUEUE_SOURCE, queueSource);
    }
  } catch {}
};

const persistSavedVolume = (volume: number) => {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    localStorage.setItem(STORAGE_KEY_VOLUME, String(volume));
  } catch {}
};

const initialSavedTrack = getInitialLastActiveTrack();
const initialSavedVolume = getInitialSavedVolume();
const initialSavedQueue = getInitialLastQueue();
const initialSavedQueueIndex = getInitialLastQueueIndex();
const initialSavedQueueSource = getInitialLastQueueSource();
const initialSavedShuffle = getInitialSavedShuffle();
const initialSavedRepeatMode = getInitialSavedRepeatMode();

const resolvedInitialQueue = initialSavedQueue.length > 0 ? initialSavedQueue : (initialSavedTrack ? [initialSavedTrack] : []);
let resolvedInitialIndex = -1;
if (resolvedInitialQueue.length > 0) {
  if (initialSavedTrack) {
    const idx = resolvedInitialQueue.findIndex((t) => t.id === initialSavedTrack.id);
    resolvedInitialIndex = idx >= 0 ? idx : (initialSavedQueueIndex < resolvedInitialQueue.length ? initialSavedQueueIndex : 0);
  } else {
    resolvedInitialIndex = initialSavedQueueIndex < resolvedInitialQueue.length ? initialSavedQueueIndex : 0;
  }
}

const resolvedActiveTrack = initialSavedTrack || (resolvedInitialIndex >= 0 && resolvedInitialIndex < resolvedInitialQueue.length ? resolvedInitialQueue[resolvedInitialIndex] : null);

const initialTrackDuration = resolvedActiveTrack
  ? resolvedActiveTrack.durationSec || parseDurationToSeconds(resolvedActiveTrack.duration) || 0
  : 0;

// Guest Listen Together recovery state (prevents leave-modal spam & infinite spinners on VPN hiccups)
const GUEST_RETRY_DELAYS_MS = [2000, 4000, 8000, 12000, 12000, 12000];
let guestLoadingCanonicalId: string | null = null;
let guestLoadedCanonicalId: string | null = null;
let guestRetryTimer: ReturnType<typeof setTimeout> | null = null;
let guestRetryCanonicalId: string | null = null;
let guestRetryAttempts = 0;
let guestSwitchDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let lastGuestHardSeekMs = 0;
const GUEST_HARD_SEEK_COOLDOWN_MS = 5000;
const GUEST_TRACK_SWITCH_DEBOUNCE_MS = 220;

function getTrackCanonicalKey(track: Track | null | undefined): string {
  if (!track) return '';
  return `${track.source === 'SC' ? 'SC' : 'YT'}:${track.sourceId || track.id}`;
}

function clearGuestSwitchDebounce(): void {
  if (guestSwitchDebounceTimer) {
    clearTimeout(guestSwitchDebounceTimer);
    guestSwitchDebounceTimer = null;
  }
}

function clearGuestRetryTimer(): void {
  if (guestRetryTimer) {
    clearTimeout(guestRetryTimer);
    guestRetryTimer = null;
  }
  guestRetryCanonicalId = null;
}

function resetGuestRecoveryState(): void {
  clearGuestSwitchDebounce();
  clearGuestRetryTimer();
  guestLoadingCanonicalId = null;
  guestLoadedCanonicalId = null;
  guestRetryAttempts = 0;
  listenTogetherService.setGuestStreamStatus('idle', 0);
}

function scheduleGuestStreamRetry(track: Track | null, immediate = false): void {
  if (!listenTogetherService.isGuestMode()) return;
  const latest = listenTogetherService.getGuestAnchor();
  const targetTrack = latest?.track || track;
  if (!targetTrack) {
    resetGuestRecoveryState();
    return;
  }

  const canonicalId = getTrackCanonicalKey(targetTrack);

  // If the host switched tracks while this track was failing, jump straight to the new track
  if (latest && latest.canonicalId && latest.canonicalId !== canonicalId) {
    resetGuestRecoveryState();
    applyGuestAnchorSync(latest, listenTogetherService.getGuestLiveTargetPositionSec(), 'update');
    return;
  }

  // If host paused the room, stop retrying in the background until host resumes
  if (latest && !latest.isPlaying) {
    clearGuestRetryTimer();
    guestLoadingCanonicalId = null;
    guestLoadedCanonicalId = null;
    listenTogetherService.setGuestStreamStatus('error', guestRetryAttempts);
    usePlayerStore.setState({ isPlaying: false, isBuffering: false });
    return;
  }

  if (guestRetryCanonicalId !== canonicalId) {
    clearGuestRetryTimer();
    guestRetryAttempts = 0;
  }

  guestLoadingCanonicalId = null;
  guestLoadedCanonicalId = null;

  if (!immediate && guestRetryAttempts >= GUEST_RETRY_DELAYS_MS.length) {
    clearGuestRetryTimer();
    listenTogetherService.setGuestStreamStatus('error', guestRetryAttempts);
    usePlayerStore.setState({ isPlaying: false, isBuffering: false });
    return;
  }

  const delayMs = immediate ? 0 : GUEST_RETRY_DELAYS_MS[guestRetryAttempts];
  guestRetryAttempts = immediate ? Math.max(1, guestRetryAttempts) : guestRetryAttempts + 1;
  guestRetryCanonicalId = canonicalId;

  clearGuestRetryTimer();
  guestRetryCanonicalId = canonicalId;
  listenTogetherService.setGuestStreamStatus('retrying', guestRetryAttempts);
  usePlayerStore.setState({ isPlaying: false, isBuffering: false, playbackError: null });

  guestRetryTimer = setTimeout(() => {
    guestRetryTimer = null;
    if (!listenTogetherService.isGuestMode()) {
      resetGuestRecoveryState();
      return;
    }
    const anchor = listenTogetherService.getGuestAnchor();
    if (!anchor?.track || !anchor.isPlaying) {
      if (anchor && !anchor.isPlaying) {
        listenTogetherService.setGuestStreamStatus('idle', 0);
      }
      return;
    }
    if (anchor.canonicalId !== canonicalId) {
      guestRetryAttempts = 0;
      applyGuestAnchorSync(anchor, listenTogetherService.getGuestLiveTargetPositionSec(), 'update');
      return;
    }
    loadGuestTrack(anchor, true);
  }, delayMs);
}

export const usePlayerStore = create<PlayerState & PlayerActions>()((set, get) => ({
  activeTrack: resolvedActiveTrack,
  queue: resolvedInitialQueue,
  queueIndex: resolvedInitialIndex,
  queueSource: initialSavedQueueSource,
  activeQueueContextId: null,
  isPlaying: false,
  currentTime: 0,
  duration: initialTrackDuration,
  volume: initialSavedVolume,
  isMuted: initialSavedVolume === 0,
  isShuffle: initialSavedShuffle,
  repeatMode: initialSavedRepeatMode,
  isSeeking: false,
  isBuffering: false,
  playbackError: null,
  isCrossfading: false,
  isAutoplayLoading: false,
  isLoadingAutoplay: false,
  cachedTracks: [],
  playbackHistory: [],
  getCachedTracks: () => get().cachedTracks,

  setIsSeeking: (seeking: boolean) => set({ isSeeking: seeking }),

  clearPlaybackError: () => set({ playbackError: null }),

  toggleActiveTrackLike: (isLiked?: boolean) => {
    const { activeTrack } = get();
    if (activeTrack) {
      const nextState = isLiked !== undefined ? isLiked : !activeTrack.isLiked;
      const updatedTrack = { ...activeTrack, isLiked: nextState };
      set({ activeTrack: updatedTrack });
      syncTaskbarState({ track: updatedTrack, isLiked: nextState });
    }
  },

  setActiveTrackOnly: (track: Track) => {
    const fallbackDur = track.durationSec || parseDurationToSeconds(track.duration) || 0;
    persistLastActiveTrack(track);
    persistLastQueue(get().queue, get().queueIndex, get().queueSource);
    set({
      activeTrack: track,
      duration: fallbackDur,
      currentTime: 0,
      playbackError: null,
    });
    syncTaskbarState({ track, isLiked: Boolean(track.isLiked) });
  },

  replayCurrentTrack: async () => {
    const { activeTrack } = get();
    if (!activeTrack) return;

    consecutiveErrorsCount = 0;
    resetTrackHistoryState(null);
    lastDiscordSync = 0;
    lastPositionSync = 0;
    set({ currentTime: 0, isPlaying: true, isBuffering: true, playbackError: null });

    await get().playTrack(activeTrack);
  },

  playTrack: async (track, queue, queueSource, isBackwardNavigation = false, options) => {
    if (!options?.bypassGuestGuard && listenTogetherService.isGuestMode()) {
      const confirmed = await useCloudAccountStore.getState().confirmLeaveForOwnTrack(track?.title);
      if (!confirmed) return;
    }

    const isGuestSyncPlay = Boolean(options?.bypassGuestGuard && listenTogetherService.isGuestMode());
    const trackCanonical = getTrackCanonicalKey(track);
    if (isGuestSyncPlay) {
      guestLoadedCanonicalId = null;
      listenTogetherService.setGuestStreamStatus(options?.isGuestRetry ? 'retrying' : 'loading', guestRetryAttempts);
    }

    const requestId = ++currentPlayRequestId;
    lastErrorHandledRequestId = 0;
    clearLoadWatchdog();
    if (currentPrefetchTimer) {
      clearTimeout(currentPrefetchTimer);
      currentPrefetchTimer = null;
    }
    if (currentSecondPrefetchTimer) {
      clearTimeout(currentSecondPrefetchTimer);
      currentSecondPrefetchTimer = null;
    }

    // Stop and unload any previous track immediately so slow/heavy streams (e.g. 30-min mixes)
    // can never keep playing or emit late durationchange/timeupdate events into the new track.
    const prevActive = get().activeTrack;
    const isSwitchingTrack = !prevActive || getTrackCanonicalKey(prevActive) !== trackCanonical;
    try {
      if (isSwitchingTrack) {
        audioEngine.stopAndClearActiveTrack();
      } else {
        audioEngine.pause();
      }
    } catch {}

    if (get().isCrossfading) {
      set({ isCrossfading: false });
    }

    persistLastActiveTrack(track);

    const state = get();
    if (!isBackwardNavigation && state.activeTrack && state.activeTrack.id !== track.id) {
      const nextHistory = [...state.playbackHistory, state.activeTrack];
      if (nextHistory.length > 100) nextHistory.shift();
      set({ playbackHistory: nextHistory });
    }
    const newQueue = queue || state.queue;
    const resolvedSource = queueSource || (queue ? 'playlist' : state.queueSource || 'single');
    let resolvedIndex = 0;
    if (queue) {
      const idx = queue.findIndex((t) => t.id === track.id);
      resolvedIndex = idx >= 0 ? idx : 0;
      resetShuffleHistory(resolvedIndex);
      if (!track.isSongRequest) {
        resumeIndexAfterSongRequests = null;
      }
      set({ queue: newQueue, queueIndex: resolvedIndex, queueSource: resolvedSource });
    } else {
      const idx = state.queue.findIndex((t) => t.id === track.id);
      if (idx >= 0) {
        resolvedIndex = idx;
        set({ queueIndex: idx, queueSource: resolvedSource });
      }
      if (!track.isSongRequest) {
        resumeIndexAfterSongRequests = null;
      }
    }
    persistLastQueue(newQueue, resolvedIndex, resolvedSource);

    // Always clear stale or expired remote URLs and reset fallback flags on explicit user track click
    delete (track as any)._fallbackTried;
    if (track.source !== 'LOCAL' && track.streamUrl) {
      if (track.streamUrl.includes('googlevideo.com')) {
        const match = track.streamUrl.match(/[?&]expire=(\d+)/);
        if (!match || Date.now() > parseInt(match[1], 10) * 1000 - 120000) {
          delete track.streamUrl;
        }
      }
    }

    const initialDur = track.durationSec || parseDurationToSeconds(track.duration) || 0;
    audioEngine.setIntentPlaying(true);
    set({
      activeTrack: track,
      isBuffering: true,
      playbackError: null,
      currentTime: 0,
      duration: initialDur,
    });
    syncTaskbarState({ track, isPlaying: Boolean(get().isPlaying), isBuffering: true });

    let watchdogSuperseded = false;
    const isStillCurrentPlay = () =>
      !watchdogSuperseded &&
      requestId === currentPlayRequestId &&
      getTrackCanonicalKey(get().activeTrack) === trackCanonical;

    const handleFailureWithCircuitBreaker = async (allowAlternative = false) => {
      clearLoadWatchdog();
      if (requestId !== currentPlayRequestId) return;
      if (lastErrorHandledRequestId === requestId) return;
      lastErrorHandledRequestId = requestId;
      watchdogSuperseded = true;

      invalidatePoisonedStream(track);
      const outcome = await recoverAndPlayTrack(track, requestId, set, allowAlternative);
      if (outcome === 'aborted' || requestId !== currentPlayRequestId) return;

      if (outcome === 'recovered') {
        if (listenTogetherService.isGuestMode()) {
          guestLoadedCanonicalId = getTrackCanonicalKey(track);
          guestRetryAttempts = 0;
          clearGuestRetryTimer();
          listenTogetherService.setGuestStreamStatus('idle', 0);
        }
        finalizePlayStart();
        return;
      }

      // In Listen Together guest mode, NEVER auto-skip to nextTrack (which triggers Leave modal / desyncs room).
      // Retry the host's current track seamlessly with exponential backoff instead.
      if (listenTogetherService.isGuestMode()) {
        scheduleGuestStreamRetry(track);
        return;
      }

      consecutiveErrorsCount++;
      const currentQueue = get().queue;
      if (consecutiveErrorsCount < 3 && currentQueue.length > 1) {
        console.warn(`[Player] Track "${track.title}" unavailable (${consecutiveErrorsCount}/3), advancing to next track...`);
        await get().nextTrack();
        return;
      }

      const { message: netMsg } = getPlaybackFailureCopy();
      consecutiveErrorsCount = 0;
      notifyBotChallengeOrRepeatedErrors(() => {
        get().replayCurrentTrack();
      });
      audioEngine.setIntentPlaying(false);
      set({
        isPlaying: false,
        isBuffering: false,
        playbackError: netMsg,
      });
      syncTaskbarState({ track, isPlaying: false, isBuffering: false });
    };

    const finalizePlayStart = () => {
      if (requestId !== currentPlayRequestId) return;

      // Reset listening history tracking for new track
      resetTrackHistoryState(track.id);
      lastPositionSync = 0;

      // Immediately record track to history on playback start
      commitTrackToHistory(track);

      // Update media session metadata, handlers & Windows SMTC/Taskbar
      audioEngine.setMediaSessionMetadata({
        title: track.title,
        artist: track.artist,
        album: track.album || 'Otofy',
        artworkUrl: track.artworkUrl,
      });
      audioEngine.setMediaSessionHandlers({
        onPlay: () => get().play(),
        onPause: () => get().pause(),
        onNext: () => get().nextTrack(),
        onPrev: () => get().prevTrack(),
        onSeek: (time) => get().seek(time),
      });
      audioEngine.setPlaybackState('playing');
      syncTaskbarState({ track, isPlaying: true, isBuffering: false });
      logPlaybackEvent('play', `track="${track.title}" source=${track.source || 'YT'}`);

      const finalDur = track.durationSec || parseDurationToSeconds(track.duration) || get().duration || 0;
      syncDiscordPresence(track, true, 0, finalDur);
    };

    // Watchdog prevents infinite loading/buffering (aligned with backend 18s hedged resolve budget)
    loadWatchdogKey = `play-${requestId}`;
    loadWatchdogTimer = setTimeout(() => {
      if (requestId !== currentPlayRequestId || loadWatchdogKey !== `play-${requestId}`) return;
      console.warn(`[Player] Load/buffer watchdog expired (20s) for "${track.title}"`);
      handleFailureWithCircuitBreaker(false);
    }, 20000);

    try {
      const resolved = await resolveStreamUrl(track);
      if (!isStillCurrentPlay()) {
        clearLoadWatchdog();
        return;
      }

      if (resolved.url) {
        const url = resolved.url;
        await audioEngine.loadTrack(url, trackCanonical);
        if (!isStillCurrentPlay()) {
          clearLoadWatchdog();
          return;
        }

        if (options?.startTimeSec !== undefined && options.startTimeSec > 0.5) {
          audioEngine.seekWhenReady(options.startTimeSec, (applied) => {
            if (requestId === currentPlayRequestId) {
              set({ currentTime: applied });
              lastPositionSync = applied;
            }
          });
        }

        await audioEngine.play();
        if (!isStillCurrentPlay()) {
          clearLoadWatchdog();
          return;
        }

        if (listenTogetherService.isGuestMode()) {
          guestLoadedCanonicalId = trackCanonical;
          guestRetryAttempts = 0;
          clearGuestRetryTimer();
          listenTogetherService.setGuestStreamStatus('idle', 0);
        }

        set((s) => {
          const audioDur = Number.isFinite(audioEngine.duration) && audioEngine.duration > 0 ? audioEngine.duration : 0;
          const finalDuration = audioDur || track.durationSec || parseDurationToSeconds(track.duration) || s.duration || 0;
          return {
            isPlaying: true,
            isBuffering: false,
            playbackError: null,
            duration: finalDuration,
            cachedTracks: upsertCachedTrack(s.cachedTracks, track, url),
          };
        });

        // Background Prefetch upcoming tracks for instant 0ms switching:
        // - Normal playback: +1 track at 1000ms, +2 track at 2500ms (non-shuffle)
        // - Listen Together guest: +1 track at 3000ms ONLY after stable playback (lightweight JSON resolve, no audio bytes)
        const prefetchTrackAt = (candidate: Track | undefined) => {
          if (!candidate || candidate.streamUrl) return;
          resolveStreamUrl(candidate, [], false, true)
            .then(({ url: nextUrl }) => {
              if (nextUrl && requestId === currentPlayRequestId) {
                candidate.streamUrl = nextUrl;
              }
            })
            .catch(() => {});
        };

        if (!listenTogetherService.isGuestMode()) {
          currentPrefetchTimer = setTimeout(() => {
            if (requestId !== currentPlayRequestId) return;
            const { queue: currentQueue, queueIndex: curIdx, isShuffle: shuffle } = get();
            if (currentQueue.length > 1) {
              let nextIdx: number;
              if (curIdx + 1 < currentQueue.length && currentQueue[curIdx + 1]?.isSongRequest) {
                nextIdx = curIdx + 1;
              } else if (get().activeTrack?.isSongRequest) {
                const resumeIdx =
                  resumeIndexAfterSongRequests !== null ? resumeIndexAfterSongRequests : curIdx + 1;
                nextIdx = resumeIdx >= 0 && resumeIdx < currentQueue.length ? resumeIdx : 0;
              } else if (shuffle) {
                nextIdx = peekNextShuffleQueueIndex(currentQueue.length, curIdx);
              } else {
                nextIdx = curIdx + 1;
                if (nextIdx >= currentQueue.length) nextIdx = 0;
              }
              prefetchTrackAt(currentQueue[nextIdx]);

              // Prefetch +2 track when playing sequentially so 2 rapid skips in a row are both 0ms
              if (!shuffle && currentQueue.length > 2) {
                const nextNextIdx = (nextIdx + 1) % currentQueue.length;
                if (nextNextIdx !== curIdx && nextNextIdx !== nextIdx) {
                  currentSecondPrefetchTimer = setTimeout(() => {
                    if (requestId !== currentPlayRequestId) return;
                    const latestSt = get();
                    if (!latestSt.isPlaying || latestSt.isBuffering) return;
                    prefetchTrackAt(latestSt.queue[nextNextIdx]);
                  }, 1500);
                }
              }
            }
          }, 1000);
        } else {
          currentPrefetchTimer = setTimeout(() => {
            if (requestId !== currentPlayRequestId) return;
            if (!listenTogetherService.isGuestMode()) return;
            const latestSt = get();
            if (!latestSt.isPlaying || latestSt.isBuffering) return;
            const { queue: currentQueue, queueIndex: curIdx } = latestSt;
            if (currentQueue.length > 1) {
              const nextIdx = curIdx + 1 < currentQueue.length ? curIdx + 1 : 0;
              if (nextIdx !== curIdx) {
                prefetchTrackAt(currentQueue[nextIdx]);
              }
            }
          }, 3000);
        }

        finalizePlayStart();
      } else {
        if (resolved.errorCode === 'ABORTED') {
          clearLoadWatchdog();
          return;
        }
        await handleFailureWithCircuitBreaker(
          resolved.errorCode === 'YOUTUBE_PLAYABILITY_UNAVAILABLE'
        );
      }
    } catch (err: any) {
      if (!isStillCurrentPlay()) {
        clearLoadWatchdog();
        return;
      }
      console.error('[Player] Playback failed:', err);
      await handleFailureWithCircuitBreaker(false);
    }
  },

  play: async () => {
    const { isPlaying, isBuffering, activeTrack, queue, queueSource } = get();
    if (!activeTrack) return;
    if (isPlaying && !isBuffering) return;

    try {
      if (audioEngine.element.src && !audioEngine.element.error && audioEngine.element.readyState >= 2) {
        audioEngine.setIntentPlaying(true);
        await audioEngine.play();
        set({ isPlaying: true, isBuffering: false, playbackError: null });
        audioEngine.setPlaybackState('playing');
        syncTaskbarState({ track: activeTrack, isPlaying: true, isBuffering: false });
        logPlaybackEvent('play', `resume track="${activeTrack.title}" source=${activeTrack.source || 'YT'}`);
        const finalDur = activeTrack.durationSec || parseDurationToSeconds(activeTrack.duration) || get().duration || 0;
        syncDiscordPresence(activeTrack, true, get().currentTime, finalDur);
      } else {
        consecutiveErrorsCount = 0;
        await get().playTrack(activeTrack, queue.length > 0 ? queue : undefined, queueSource);
      }
    } catch (err: any) {
      if (isAbortError(err)) return;
      try {
        consecutiveErrorsCount = 0;
        await get().playTrack(activeTrack, queue.length > 0 ? queue : undefined, queueSource);
      } catch (retryErr: any) {
        if (isAbortError(retryErr)) return;
        set({ isPlaying: false, isBuffering: false });
        audioEngine.setPlaybackState('paused');
        syncTaskbarState({ track: activeTrack, isPlaying: false });
        useToastStore.getState().error(
          'Playback Error',
          retryErr?.message || 'Browser blocked autoplay or stream is unavailable.'
        );
      }
    }
  },

  pause: () => {
    const { isPlaying, isBuffering, isCrossfading, activeTrack } = get();
    if (!isPlaying && !isBuffering && !isCrossfading) return;

    clearLoadWatchdog();
    if (!isPlaying && (isBuffering || isCrossfading)) {
      currentPlayRequestId++;
    }

    try {
      audioEngine.pause();
      set({ isPlaying: false, isBuffering: false, isCrossfading: false });
      audioEngine.setPlaybackState('paused');
      syncTaskbarState({ track: activeTrack, isPlaying: false });
      if (activeTrack) {
        const finalDur = activeTrack.durationSec || parseDurationToSeconds(activeTrack.duration) || get().duration || 0;
        syncDiscordPresence(activeTrack, false, get().currentTime, finalDur);
      }
    } catch (err: any) {
      console.warn('[Player] Pause error:', err);
    }
  },

  togglePlay: async () => {
    const { isPlaying, isBuffering, isCrossfading, activeTrack } = get();
    if (!activeTrack) return;

    if (isPlaying || isBuffering || isCrossfading) {
      get().pause();
    } else {
      await get().play();
    }
  },

  appendAutoplayTracks: async () => {
    const { activeTrack, queue, isAutoplayLoading } = get();
    if (!activeTrack || isAutoplayLoading) return;
    if (!useSettingsStore.getState().autoplay) return;

    set({ isAutoplayLoading: true, isLoadingAutoplay: true });
    try {
      const source = activeTrack.source === 'SC' ? 'SC' : 'YT';
      const rawId = activeTrack.sourceId || activeTrack.id;
      const cleanId = cleanTrackId(rawId);
      let fetchedTracks: Track[] = [];

      // 1. Electron IPC call for native related / radio tracks
      if (window.electronAPI?.getRelatedTracks) {
        try {
          fetchedTracks = await window.electronAPI.getRelatedTracks(
            cleanId,
            source,
            activeTrack.artist,
            activeTrack.title
          );
        } catch (ipcErr) {
          console.warn('[Player] IPC getRelatedTracks failed:', ipcErr);
        }
      }

      // 2. Dev server fallback
      if (fetchedTracks.length === 0) {
        try {
          const res = await fetch(
            `/api/music/related-tracks?id=${encodeURIComponent(cleanId)}&source=${encodeURIComponent(source)}&artist=${encodeURIComponent(activeTrack.artist || '')}&title=${encodeURIComponent(activeTrack.title || '')}`
          );
          if (res.ok) {
            fetchedTracks = await res.json();
          }
        } catch (fetchErr) {
          console.warn('[Player] Dev server related-tracks failed:', fetchErr);
        }
      }

      // 3. Secondary fallback via genre tracks
      if (fetchedTracks.length === 0 && window.electronAPI?.getGenreTracks) {
        try {
          const query = activeTrack.artist || activeTrack.title;
          fetchedTracks = (await window.electronAPI.getGenreTracks(`${query} radio`)) as any;
        } catch {}
      }

      if (fetchedTracks && fetchedTracks.length > 0) {
        const currentQueue = get().queue;
        const existingIds = new Set<string>();
        const existingKeys = new Set<string>();

        // Build set of existing IDs and title-artist keys
        for (const t of currentQueue) {
          existingIds.add(t.id);
          if (t.sourceId) existingIds.add(t.sourceId);
          existingIds.add(cleanTrackId(t.id));
          existingKeys.add(`${t.title.toLowerCase().trim()} - ${t.artist.toLowerCase().trim()}`);
        }
        if (activeTrack) {
          existingIds.add(activeTrack.id);
          if (activeTrack.sourceId) existingIds.add(activeTrack.sourceId);
          existingIds.add(cleanTrackId(activeTrack.id));
          existingKeys.add(`${activeTrack.title.toLowerCase().trim()} - ${activeTrack.artist.toLowerCase().trim()}`);
        }

        const uniqueNewTracks: Track[] = [];
        for (const t of fetchedTracks) {
          const cid = cleanTrackId(t.id);
          const key = `${t.title.toLowerCase().trim()} - ${t.artist.toLowerCase().trim()}`;
          if (!existingIds.has(t.id) && !existingIds.has(cid) && !existingKeys.has(key)) {
            existingIds.add(t.id);
            existingIds.add(cid);
            existingKeys.add(key);
            uniqueNewTracks.push({
              ...t,
              id: t.source === 'SC' && !t.id.startsWith('sc-') ? `sc-${t.id}` : t.id,
            });
            if (uniqueNewTracks.length >= 20) break;
          }
        }

        if (uniqueNewTracks.length > 0) {
          const nextQueue = [...currentQueue, ...uniqueNewTracks];
          persistLastQueue(nextQueue, get().queueIndex, get().queueSource);
          set({ queue: nextQueue });
        }
      }
    } catch (err) {
      console.warn('[Player] Autoplay fetch failed:', err);
    } finally {
      set({ isAutoplayLoading: false, isLoadingAutoplay: false, isBuffering: false });
    }
  },

  startTrackRadio: async (track: Track) => {
    // 1. Reset queue to just this track, set active track, and play immediately
    set({
      queue: [track],
      queueIndex: 0,
      activeTrack: track,
    });
    await get().playTrack(track, [track]);

    useToastStore.getState().info(
      'Starting Radio',
      `Tuning into radio for "${track.title}"...`
    );

    try {
      const cleanId = cleanTrackId(track.sourceId || track.id);
      const source = (track.source || 'YT') as 'YT' | 'SC';
      let fetchedTracks: any[] = [];

      if (window.electronAPI?.getRelatedTracks) {
        try {
          fetchedTracks = await window.electronAPI.getRelatedTracks(
            cleanId,
            source,
            track.artist,
            track.title
          );
        } catch (ipcErr) {
          console.warn('[Player] IPC getRelatedTracks failed:', ipcErr);
        }
      }

      if (fetchedTracks.length === 0) {
        try {
          const res = await fetch(
            `/api/music/related-tracks?id=${encodeURIComponent(cleanId)}&source=${encodeURIComponent(source)}&artist=${encodeURIComponent(track.artist || '')}&title=${encodeURIComponent(track.title || '')}`
          );
          if (res.ok) {
            fetchedTracks = await res.json();
          }
        } catch (fetchErr) {
          console.warn('[Player] Dev server related-tracks failed:', fetchErr);
        }
      }

      if (fetchedTracks.length === 0 && window.electronAPI?.getGenreTracks) {
        try {
          const query = track.artist || track.title;
          fetchedTracks = (await window.electronAPI.getGenreTracks(`${query} radio`)) as any;
        } catch {}
      }

      if (fetchedTracks && fetchedTracks.length > 0) {
        const radioTracks: Track[] = fetchedTracks.map((t: any, idx: number) => ({
          id: t.id || `radio-${idx}-${Date.now()}`,
          number: idx + 2,
          title: t.title,
          artist: t.artist,
          album: t.album || 'Radio Mix',
          duration: t.duration || '3:30',
          durationSec: t.durationSec || 210,
          dateAdded: new Date().toISOString(),
          source: (t.source || 'YT') as SourceType,
          sourceLabel: t.sourceLabel || (t.source === 'SC' ? 'SoundCloud' : 'YouTube Music'),
          sourceId: t.sourceId || t.id,
          artworkUrl: t.artworkUrl,
          iconName: 'radio',
          gradientFrom: '#8B5CF6',
          gradientTo: '#EC4899',
          isLiked: false,
        }));

        for (const rt of radioTracks) {
          await repo.putTrack(rt).catch(() => {});
        }

        const newQueue = [track, ...radioTracks];
        persistLastQueue(newQueue, 0, 'radio');
        set({ queue: newQueue });

        useToastStore.getState().success(
          'Radio Connected',
          `Added ${radioTracks.length} related tracks to the queue.`
        );
      }
    } catch (err) {
      console.warn('[Player] startTrackRadio error:', err);
    }
  },

  nextTrack: async () => {
    const { queue, queueIndex, queueSource, isShuffle, repeatMode, activeTrack, playbackHistory } = get();
    if (queue.length === 0) return;

    if (activeTrack) {
      const nextHistory = [...playbackHistory, activeTrack];
      if (nextHistory.length > 100) nextHistory.shift();
      set({ playbackHistory: nextHistory });
    }

    // Remove finished viewer Song Request or manually queued ("Next in queue") track from queue[] so it never pollutes the playlist or Shuffle/Repeat All
    const isPriorityQueued = (t?: Track | null) => Boolean(t?.isSongRequest || t?.isManualQueue);
    const wasPriorityQueued = isPriorityQueued(activeTrack) || isPriorityQueued(queue[queueIndex]);
    let workingQueue = queue;
    let anchorIdx = queueIndex;
    if (wasPriorityQueued) {
      const pqIdx =
        isPriorityQueued(queue[queueIndex]) && (!activeTrack || queue[queueIndex].id === activeTrack.id)
          ? queueIndex
          : isPriorityQueued(activeTrack)
          ? queue.findIndex((t) => t.id === activeTrack!.id && isPriorityQueued(t))
          : isPriorityQueued(queue[queueIndex])
          ? queueIndex
          : -1;
      if (pqIdx >= 0) {
        workingQueue = queue.filter((_, idx) => idx !== pqIdx);
        adjustShuffleOnRemove(pqIdx);
        anchorIdx = pqIdx - 1;
        persistLastQueue(workingQueue, anchorIdx, queueSource);
        set({ queue: workingQueue, queueIndex: anchorIdx });
        scheduleSongRequestSnapshotSync(true);
      }
    }

    if (workingQueue.length === 0) {
      resumeIndexAfterSongRequests = null;
      if (repeatMode === 'off' && useSettingsStore.getState().autoplay) {
        await get().appendAutoplayTracks();
        const updatedQueue = get().queue;
        if (updatedQueue.length > 0) {
          await get().jumpToQueueIndex(0);
          return;
        }
      }
      persistLastQueue([], -1, queueSource);
      set({ queue: [], queueIndex: -1, activeTrack: null, isPlaying: false, currentTime: 0 });
      audioEngine.pause();
      syncTaskbarState({ track: null, isPlaying: false, isLiked: false });
      syncDiscordPresence(null, false, 0, 0);
      scheduleSongRequestSnapshotSync(true);
      return;
    }

    // Priority FIFO: always play consecutive Song Requests & manually queued tracks immediately next regardless of Shuffle/Repeat
    if (anchorIdx + 1 < workingQueue.length && isPriorityQueued(workingQueue[anchorIdx + 1])) {
      if (!wasPriorityQueued && resumeIndexAfterSongRequests === null) {
        let nextPlaylistIdx = anchorIdx + 1;
        while (nextPlaylistIdx < workingQueue.length && isPriorityQueued(workingQueue[nextPlaylistIdx])) {
          nextPlaylistIdx++;
        }
        resumeIndexAfterSongRequests = nextPlaylistIdx;
      }
      await get().jumpToQueueIndex(anchorIdx + 1);
      return;
    }

    // When advancing off a priority-queued track back to the user's playlist,
    // resume linearly at the preserved playlist index (never randomize on transition even if isShuffle === true).
    if (wasPriorityQueued) {
      const targetResumeIdx =
        resumeIndexAfterSongRequests !== null ? resumeIndexAfterSongRequests : anchorIdx + 1;
      resumeIndexAfterSongRequests = null;
      plannedNextShuffleIndex = null;

      if (targetResumeIdx >= 0 && targetResumeIdx < workingQueue.length) {
        if (isShuffle && !shufflePlayedIndices.includes(targetResumeIdx)) {
          shufflePlayedIndices.push(targetResumeIdx);
        }
        await get().jumpToQueueIndex(targetResumeIdx);
        return;
      }

      if (repeatMode === 'one') {
        const resumeIdx = Math.max(0, Math.min(anchorIdx, workingQueue.length - 1));
        await get().jumpToQueueIndex(resumeIdx);
        return;
      }

      const hasUnplayedShuffledTracks = isShuffle && shufflePlayedIndices.length < workingQueue.length;
      if (repeatMode === 'all' || hasUnplayedShuffledTracks) {
        if (isShuffle && !shufflePlayedIndices.includes(0)) {
          shufflePlayedIndices.push(0);
        }
        await get().jumpToQueueIndex(0);
        return;
      }

      if (repeatMode === 'off' && useSettingsStore.getState().autoplay) {
        await get().appendAutoplayTracks();
        const updatedQueue = get().queue;
        if (updatedQueue.length > workingQueue.length) {
          const nextIdx = workingQueue.length;
          if (isShuffle && !shufflePlayedIndices.includes(nextIdx)) {
            shufflePlayedIndices.push(nextIdx);
          }
          await get().jumpToQueueIndex(nextIdx);
          return;
        }
        const stopIdx = Math.max(0, Math.min(anchorIdx, updatedQueue.length - 1));
        persistLastQueue(updatedQueue, stopIdx, queueSource);
        set({ queueIndex: stopIdx, isPlaying: false, currentTime: 0 });
        audioEngine.pause();
        scheduleSongRequestSnapshotSync(true);
        return;
      }

      const stopIdx = Math.max(0, Math.min(anchorIdx, workingQueue.length - 1));
      persistLastQueue(workingQueue, stopIdx, queueSource);
      set({ queueIndex: stopIdx, isPlaying: false, currentTime: 0 });
      audioEngine.pause();
      scheduleSongRequestSnapshotSync(true);
      return;
    }

    // If user stepped back in Shuffle mode via prevTrack, step forward through the exact same tracks first
    if (isShuffle && !wasPriorityQueued && shuffleForwardStack.length > 0) {
      const forwardTrack = shuffleForwardStack.pop()!;
      const fIdx = workingQueue.findIndex((t) => t.id === forwardTrack.id);
      if (fIdx !== -1) {
        await get().jumpToQueueIndex(fIdx);
      } else {
        await get().playTrack(forwardTrack, undefined, undefined, true);
      }
      return;
    }

    const isAtEnd = isShuffle
      ? shufflePlayedIndices.length >= workingQueue.length
      : anchorIdx >= workingQueue.length - 1;
    if (isAtEnd) {
      if (repeatMode === 'one' && !wasPriorityQueued) {
        await get().replayCurrentTrack();
        return;
      }
      if (repeatMode === 'one' && wasPriorityQueued) {
        const resumeIdx = Math.max(0, Math.min(anchorIdx, workingQueue.length - 1));
        await get().jumpToQueueIndex(resumeIdx);
        return;
      }

      if (repeatMode === 'off' && useSettingsStore.getState().autoplay) {
        await get().appendAutoplayTracks();
        const updatedQueue = get().queue;
        if (updatedQueue.length > workingQueue.length) {
          const nextIdx = isShuffle
            ? consumeNextShuffleQueueIndex(updatedQueue.length, anchorIdx)
            : anchorIdx + 1;
          await get().jumpToQueueIndex(nextIdx);
          return;
        }
        // If autoplay could not load any tracks, stop cleanly at end of playlist
        const stopIdx = Math.max(0, Math.min(anchorIdx, updatedQueue.length - 1));
        persistLastQueue(updatedQueue, stopIdx, queueSource);
        set({ queueIndex: stopIdx, isPlaying: false, currentTime: 0 });
        audioEngine.pause();
        scheduleSongRequestSnapshotSync(true);
        return;
      }

      if (repeatMode === 'all') {
        const nextIdx = isShuffle ? consumeNextShuffleQueueIndex(workingQueue.length, anchorIdx) : 0;
        await get().jumpToQueueIndex(nextIdx);
        return;
      }

      // repeatMode === 'off' or playlist ended: stop playback cleanly at the end!
      const stopIdx = Math.max(0, Math.min(anchorIdx, workingQueue.length - 1));
      persistLastQueue(workingQueue, stopIdx, queueSource);
      set({ queueIndex: stopIdx, isPlaying: false, currentTime: 0 });
      audioEngine.pause();
      scheduleSongRequestSnapshotSync(true);
      return;
    }

    let nextIdx: number;
    if (isShuffle) {
      nextIdx = consumeNextShuffleQueueIndex(workingQueue.length, anchorIdx);
    } else {
      nextIdx = anchorIdx + 1;
    }
    await get().jumpToQueueIndex(nextIdx);
  },

  prevTrack: async () => {
    const { queue, queueIndex, currentTime, playbackHistory, isShuffle, repeatMode } = get();
    if (queue.length === 0) return;

    const now = Date.now();
    const liveTime = Number.isFinite(audioEngine.currentTime) ? audioEngine.currentTime : currentTime;

    // Standard player behavior (Spotify/Apple Music):
    // If at least 3s have played and not double-clicked within 1.5s: restart current track from beginning.
    // If under 3s have played: skip straight back to the previous track.
    if (liveTime >= 3 && now - lastPrevClickTime > 1500) {
      audioEngine.seek(0);
      set({ currentTime: 0 });
      lastPositionSync = 0;
      syncDiscordPresence(get().activeTrack, get().isPlaying, 0, get().duration, 'event');
      lastPrevClickTime = now;
      return;
    }

    lastPrevClickTime = 0;

    // In Shuffle mode (or at index 0 with history): return through playback history
    if ((isShuffle || queueIndex <= 0) && playbackHistory.length > 0) {
      const currentActive = get().activeTrack;
      if (isShuffle && currentActive) {
        shuffleForwardStack.push(currentActive);
        if (shuffleForwardStack.length > 50) shuffleForwardStack.shift();
      }
      const nextHistory = [...playbackHistory];
      const previousTrack = nextHistory.pop()!;
      set({ playbackHistory: nextHistory });

      const qIdx = queue.findIndex((t) => t.id === previousTrack.id);
      if (qIdx !== -1) {
        await get().jumpToQueueIndex(qIdx, true);
      } else {
        await get().playTrack(previousTrack, undefined, undefined, true);
      }
      return;
    }

    // In normal (linear) mode: move backward in queue if not at the start
    if (queueIndex > 0) {
      await get().jumpToQueueIndex(queueIndex - 1, true);
      return;
    }

    // At the beginning of the queue (queueIndex === 0):
    // Only wrap around to end of queue if repeatMode === 'all'
    if (repeatMode === 'all' && queue.length > 1) {
      await get().jumpToQueueIndex(queue.length - 1, true);
      return;
    }

    // Otherwise, restart the current track from 0:00
    audioEngine.seek(0);
    set({ currentTime: 0 });
    lastPositionSync = 0;
    syncDiscordPresence(get().activeTrack, get().isPlaying, 0, get().duration, 'event');
  },

  seek: (time: number) => {
    if (!Number.isFinite(time) || time < 0) return;
    audioEngine.seek(time);
    set({ currentTime: time });
    lastPositionSync = time;
    audioEngine.updateMediaSessionPosition(time, get().duration, get().isPlaying);
    syncDiscordPresence(get().activeTrack, get().isPlaying, time, get().duration);
  },

  setVolume: (volume: number) => {
    const clamped = Math.max(0, Math.min(1, volume));
    audioEngine.setMuted(false);
    audioEngine.setVolume(clamped);
    persistSavedVolume(clamped);
    set({ volume: clamped, isMuted: clamped === 0 });
  },

  toggleMute: () => {
    const { isMuted, volume } = get();
    if (isMuted) {
      const targetVol = volume > 0.05 ? volume : 0.5;
      audioEngine.setMuted(false);
      audioEngine.setVolume(targetVol);
      persistSavedVolume(targetVol);
      set({ isMuted: false, volume: targetVol });
    } else {
      audioEngine.setMuted(true);
      set({ isMuted: true });
    }
  },

  toggleShuffle: () => {
    userChangedShuffleThisSession = true;
    const next = !get().isShuffle;
    if (next) {
      resetShuffleHistory(get().queueIndex);
    }
    persistSavedShuffle(next);
    set({ isShuffle: next });
  },

  cycleRepeat: () => {
    userChangedRepeatThisSession = true;
    const modes: Array<'off' | 'all' | 'one'> = ['off', 'all', 'one'];
    const next = modes[(modes.indexOf(get().repeatMode) + 1) % modes.length];
    persistSavedRepeatMode(next);
    set({ repeatMode: next });
  },

  hydratePlaybackModes: async () => {
    try {
      const [dbShuffle, dbRepeat] = await Promise.all([
        repo.getSetting(DB_KEY_SHUFFLE),
        repo.getSetting(DB_KEY_REPEAT),
      ]);
      const patch: Partial<PlayerState> = {};
      if (!userChangedShuffleThisSession && (dbShuffle === 'true' || dbShuffle === 'false')) {
        const nextShuffle = dbShuffle === 'true';
        if (nextShuffle !== get().isShuffle) {
          patch.isShuffle = nextShuffle;
        }
        try {
          localStorage.setItem(STORAGE_KEY_SHUFFLE, dbShuffle);
        } catch {}
      }
      if (!userChangedRepeatThisSession && (dbRepeat === 'off' || dbRepeat === 'all' || dbRepeat === 'one')) {
        if (dbRepeat !== get().repeatMode) {
          patch.repeatMode = dbRepeat;
        }
        try {
          localStorage.setItem(STORAGE_KEY_REPEAT, dbRepeat);
        } catch {}
      }
      if (Object.keys(patch).length > 0) {
        set(patch);
      }
    } catch {}
  },

  setActiveQueueContextId: (contextId: string | null) => set({ activeQueueContextId: contextId }),

  setCurrentTime: (time: number) => set({ currentTime: time }),
  setDuration: (duration: number) => set({ duration: duration }),
  setIsPlaying: (playing: boolean) => set({ isPlaying: playing }),
  setIsBuffering: (buffering: boolean) => set({ isBuffering: buffering }),

  jumpToQueueIndex: async (index: number, isBackwardNavigation = false) => {
    const { queue, queueSource } = get();
    if (index >= 0 && index < queue.length) {
      if (listenTogetherService.isGuestMode()) {
        const confirmed = await useCloudAccountStore.getState().confirmLeaveForOwnTrack(queue[index]?.title);
        if (!confirmed) return;
      }
      persistLastQueue(queue, index, queueSource);
      await get().playTrack(queue[index], undefined, undefined, isBackwardNavigation);
    }
  },

  removeFromQueue: (index: number) => {
    set((s) => {
      const nextQ = s.queue.filter((_, idx) => idx !== index);
      adjustShuffleOnRemove(index);
      const nextIdx =
        index < s.queueIndex
          ? s.queueIndex - 1
          : index === s.queueIndex
          ? Math.min(s.queueIndex, nextQ.length - 1)
          : s.queueIndex;
      persistLastQueue(nextQ, nextIdx, s.queueSource);
      return { queue: nextQ, queueIndex: nextIdx };
    });
    scheduleSongRequestSnapshotSync(true);
    if (listenTogetherService.isHostMode()) {
      const st = get();
      listenTogetherService.notifyHostEvent(
        st.activeTrack,
        st.isPlaying,
        audioEngine.currentTime || st.currentTime || 0,
        st.queue
      );
    }
  },

  addToQueue: (input: Track | Track[]) => {
    const list = (Array.isArray(input) ? input : [input]).filter(Boolean);
    if (list.length === 0) return;

    if (listenTogetherService.isGuestMode()) {
      useToastStore.getState().info('Listen Together', 'Host controls the queue');
      return;
    }

    const st = get();
    if (!st.activeTrack && st.queue.length === 0) {
      void st.playTrack(list[0], list, 'playlist');
      return;
    }

    // Spotify-style "Next in queue": insert right after the currently playing track
    // (and after any already-queued priority tracks) so it plays literally next!
    const queuedItems: Track[] = list.map((t) => ({ ...t, isManualQueue: true }));
    const nextIndex = st.queueIndex >= 0 ? st.queueIndex : 0;
    let insertAt = Math.min(nextIndex + 1, st.queue.length);
    while (
      insertAt < st.queue.length &&
      (st.queue[insertAt]?.isSongRequest || st.queue[insertAt]?.isManualQueue)
    ) {
      insertAt++;
    }
    const nextQueue = [
      ...st.queue.slice(0, insertAt),
      ...queuedItems,
      ...st.queue.slice(insertAt),
    ];
    plannedNextShuffleIndex = null;
    persistLastQueue(nextQueue, nextIndex, st.queueSource);
    set({ queue: nextQueue, queueIndex: nextIndex });

    if (listenTogetherService.getSnapshot().role === 'host' && st.activeTrack) {
      listenTogetherService.notifyHostEvent(
        st.activeTrack,
        st.isPlaying,
        st.currentTime,
        nextQueue
      );
    }
    scheduleSongRequestSnapshotSync(true);
  },

  clearManualQueue: () => {
    if (listenTogetherService.isGuestMode()) return;
    const st = get();
    const curIdx = st.queueIndex;
    const nextQueue = st.queue.filter(
      (t, idx) => idx <= curIdx || !t.isManualQueue
    );
    if (nextQueue.length === st.queue.length) return;
    plannedNextShuffleIndex = null;
    persistLastQueue(nextQueue, curIdx, st.queueSource);
    set({ queue: nextQueue });
    if (listenTogetherService.isHostMode() && st.activeTrack) {
      listenTogetherService.notifyHostEvent(
        st.activeTrack,
        st.isPlaying,
        audioEngine.currentTime || st.currentTime || 0,
        nextQueue
      );
    }
    scheduleSongRequestSnapshotSync(true);
  },

  reorderQueue: (fromIndex: number, toIndex: number) => {
    if (listenTogetherService.isGuestMode()) return;
    set((s) => {
      if (
        fromIndex === toIndex ||
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= s.queue.length ||
        toIndex >= s.queue.length
      ) {
        return s;
      }
      const nextQ = [...s.queue];
      const [moved] = nextQ.splice(fromIndex, 1);
      if (!moved) return s;
      nextQ.splice(toIndex, 0, moved);

      let nextIdx = s.queueIndex;
      if (s.queueIndex === fromIndex) {
        nextIdx = toIndex;
      } else if (fromIndex < s.queueIndex && toIndex >= s.queueIndex) {
        nextIdx = s.queueIndex - 1;
      } else if (fromIndex > s.queueIndex && toIndex <= s.queueIndex) {
        nextIdx = s.queueIndex + 1;
      }

      plannedNextShuffleIndex = null;
      persistLastQueue(nextQ, nextIdx, s.queueSource);
      return { queue: nextQ, queueIndex: nextIdx };
    });
    scheduleSongRequestSnapshotSync(true);
    if (listenTogetherService.isHostMode()) {
      const st = get();
      listenTogetherService.notifyHostEvent(
        st.activeTrack,
        st.isPlaying,
        audioEngine.currentTime || st.currentTime || 0,
        st.queue
      );
    }
  },

  clearQueue: () => {
    clearLoadWatchdog();
    resumeIndexAfterSongRequests = null;
    resetShuffleHistory();
    persistLastQueue([], -1);
    set({ queue: [], queueIndex: -1, activeTrack: null, isPlaying: false, isBuffering: false });
    audioEngine.pause();
    syncTaskbarState({ track: null, isPlaying: false, isLiked: false });
    syncDiscordPresence(null, false, 0, 0);
    scheduleSongRequestSnapshotSync(true);
  },

  enqueueSongRequest: (track, options) => {
    const run = async () => {
      const srTrack: Track = { ...track, isSongRequest: true };
      const { queue, queueIndex, activeTrack, isPlaying, queueSource } = get();
      const shouldInterrupt =
        options?.interruptWithCrossfade !== false &&
        isPlaying &&
        Boolean(activeTrack) &&
        !activeTrack?.isSongRequest;

      const byLabel = srTrack.requestedBy ? `@${srTrack.requestedBy}` : 'Viewer';
      useToastStore.getState().info(
        `Song Request · ${byLabel}`,
        `${srTrack.artist} — ${srTrack.title}`
      );

      if (shouldInterrupt && activeTrack) {
        const requestId = ++currentPlayRequestId;
        lastErrorHandledRequestId = 0;
        clearLoadWatchdog();
        if (currentPrefetchTimer) {
          clearTimeout(currentPrefetchTimer);
          currentPrefetchTimer = null;
        }

        const baseIdx = queueIndex >= 0 && queueIndex < queue.length ? queueIndex : 0;
        const insertIdx = queue.length > 0 ? baseIdx + 1 : 0;
        if (queue.length > 0 && resumeIndexAfterSongRequests === null) {
          let nextPlaylistIdx = insertIdx;
          while (nextPlaylistIdx < queue.length && queue[nextPlaylistIdx]?.isSongRequest) {
            nextPlaylistIdx++;
          }
          resumeIndexAfterSongRequests = nextPlaylistIdx;
        }
        const nextQueue = [...queue];
        nextQueue.splice(insertIdx, 0, srTrack);
        adjustShuffleOnInsert(insertIdx);
        persistLastQueue(nextQueue, queueIndex, queueSource);
        set({ queue: nextQueue, isCrossfading: true });

        const crossfadeSec = Math.max(0.5, Math.min(12, options?.crossfadeDurationSec ?? 3));

        try {
          const { url } = await resolveStreamUrl(srTrack);
          if (requestId !== currentPlayRequestId) {
            set({ isCrossfading: false });
            return;
          }
          if (!url) {
            set({ isCrossfading: false });
            const latestIdx = get().queue.findIndex((t) => t.id === srTrack.id);
            await get().jumpToQueueIndex(latestIdx >= 0 ? latestIdx : insertIdx);
            return;
          }

          const prevTrack = get().activeTrack;
          logPlaybackEvent(
            'crossfade',
            `sr-interrupt from="${prevTrack?.title || ''}" to="${srTrack.title}" dur=${crossfadeSec}s`
          );
          await audioEngine.crossfadeTo(url, crossfadeSec, getTrackCanonicalKey(srTrack));
          if (requestId !== currentPlayRequestId) {
            set({ isCrossfading: false });
            return;
          }

          if (prevTrack) {
            commitTrackToHistory(prevTrack);
            const nextHistory = [...get().playbackHistory, prevTrack];
            if (nextHistory.length > 100) nextHistory.shift();
            set({ playbackHistory: nextHistory });
          }

          persistLastActiveTrack(srTrack);
          const latestQueue = get().queue;
          const resolvedIdx = latestQueue.findIndex((t) => t.id === srTrack.id);
          const finalIdx = resolvedIdx >= 0 ? resolvedIdx : insertIdx;
          persistLastQueue(latestQueue, finalIdx, get().queueSource);

          const audioDur =
            Number.isFinite(audioEngine.duration) && audioEngine.duration > 0
              ? audioEngine.duration
              : 0;
          const validDur =
            audioDur || srTrack.durationSec || parseDurationToSeconds(srTrack.duration) || 0;

          set((s) => ({
            activeTrack: srTrack,
            queueIndex: finalIdx,
            currentTime: 0,
            duration: validDur,
            isPlaying: true,
            isBuffering: false,
            playbackError: null,
            cachedTracks: upsertCachedTrack(s.cachedTracks, srTrack, url),
          }));

          resetTrackHistoryState(srTrack.id);
          commitTrackToHistory(srTrack);
          lastPositionSync = 0;
          lastDiscordSync = 0;

          audioEngine.setMediaSessionMetadata({
            title: srTrack.title,
            artist: srTrack.artist,
            album: srTrack.album || 'Otofy',
            artworkUrl: srTrack.artworkUrl,
          });
          audioEngine.setMediaSessionHandlers({
            onPlay: () => get().play(),
            onPause: () => get().pause(),
            onNext: () => get().nextTrack(),
            onPrev: () => get().prevTrack(),
            onSeek: (time) => get().seek(time),
          });
          audioEngine.setPlaybackState('playing');
          syncTaskbarState({ track: srTrack, isPlaying: true, isBuffering: false });
          syncDiscordPresence(srTrack, true, 0, validDur);
          scheduleSongRequestSnapshotSync(true);

          setTimeout(() => {
            if (requestId === currentPlayRequestId && get().isCrossfading) {
              set({ isCrossfading: false });
            }
          }, Math.round(crossfadeSec * 1000));
        } catch (err) {
          console.warn('[Player] SR crossfade interrupt failed, falling back:', err);
          invalidatePoisonedStream(srTrack);
          set({ isCrossfading: false });
          if (requestId === currentPlayRequestId) {
            const latestIdx = get().queue.findIndex((t) => t.id === srTrack.id);
            await get().jumpToQueueIndex(latestIdx >= 0 ? latestIdx : insertIdx);
          }
        }
        return;
      }

      if (!isPlaying || !activeTrack) {
        if (queue.length === 0) {
          resumeIndexAfterSongRequests = null;
          await get().playTrack(srTrack, [srTrack], queueSource || 'single');
          scheduleSongRequestSnapshotSync(true);
          return;
        }
        const baseIdx = queueIndex >= 0 && queueIndex < queue.length ? queueIndex : queue.length - 1;
        const insertIdx = baseIdx + 1;
        if (resumeIndexAfterSongRequests === null) {
          let nextPlaylistIdx = insertIdx;
          while (nextPlaylistIdx < queue.length && queue[nextPlaylistIdx]?.isSongRequest) {
            nextPlaylistIdx++;
          }
          resumeIndexAfterSongRequests = nextPlaylistIdx;
        }
        const nextQueue = [...queue];
        nextQueue.splice(insertIdx, 0, srTrack);
        adjustShuffleOnInsert(insertIdx);
        persistLastQueue(nextQueue, insertIdx, queueSource || 'single');
        set({ queue: nextQueue, queueIndex: insertIdx, queueSource: queueSource || 'single' });
        await get().playTrack(srTrack);
        scheduleSongRequestSnapshotSync(true);
        return;
      }

      // Case C: another viewer's Song Request is active (or crossfade interrupt disabled) -> FIFO SR slot
      let insertIdx = Math.max(0, queueIndex + 1);
      while (insertIdx < queue.length && queue[insertIdx]?.isSongRequest) {
        insertIdx++;
      }
      if (resumeIndexAfterSongRequests === null && queue.length > 0) {
        let nextPlaylistIdx = insertIdx;
        while (nextPlaylistIdx < queue.length && queue[nextPlaylistIdx]?.isSongRequest) {
          nextPlaylistIdx++;
        }
        resumeIndexAfterSongRequests = nextPlaylistIdx;
      }
      const nextQueue = [...queue];
      nextQueue.splice(insertIdx, 0, srTrack);
      adjustShuffleOnInsert(insertIdx);
      persistLastQueue(nextQueue, queueIndex, queueSource);
      set({ queue: nextQueue });
      scheduleSongRequestSnapshotSync(true);
    };

    const nextTask = srEnqueueChain.then(run, run);
    srEnqueueChain = nextTask.catch(() => {});
    return nextTask;
  },

  removeSongRequestById: (trackId: string) => {
    const { queue, queueIndex, activeTrack, queueSource } = get();
    let targetIdx = queue.findIndex((t, idx) => idx > queueIndex && t.id === trackId);
    if (targetIdx < 0) {
      targetIdx = queue.findIndex((t) => t.id === trackId);
    }
    if (targetIdx < 0) return;
    if (targetIdx === queueIndex && activeTrack?.id === trackId) {
      void get().nextTrack();
      return;
    }
    const nextQueue = queue.filter((_, idx) => idx !== targetIdx);
    adjustShuffleOnRemove(targetIdx);
    const nextIdx =
      targetIdx < queueIndex
        ? queueIndex - 1
        : Math.min(queueIndex, nextQueue.length - 1);
    persistLastQueue(nextQueue, nextIdx, queueSource);
    set({ queue: nextQueue, queueIndex: nextIdx });
    scheduleSongRequestSnapshotSync(true);
  },

  clearPendingSongRequests: () => {
    const { queue, queueIndex, activeTrack, queueSource } = get();
    let nextIdx = queueIndex;
    const nextQueue = [...queue];
    for (let i = nextQueue.length - 1; i >= 0; i--) {
      const item = nextQueue[i];
      const isCurrentActive = i === nextIdx && activeTrack?.id === item?.id;
      if (item?.isSongRequest && !isCurrentActive) {
        nextQueue.splice(i, 1);
        adjustShuffleOnRemove(i);
        if (i < nextIdx) {
          nextIdx -= 1;
        }
      }
    }
    if (nextQueue.length === 0) {
      nextIdx = -1;
    } else if (nextIdx >= nextQueue.length) {
      nextIdx = nextQueue.length - 1;
    }
    persistLastQueue(nextQueue, nextIdx, queueSource);
    set({ queue: nextQueue, queueIndex: nextIdx });
    scheduleSongRequestSnapshotSync(true);
  },

  playSongRequestNow: (trackId: string, crossfadeDurationSec = 3) => {
    const run = async () => {
      const { queue, queueIndex, activeTrack, isPlaying, queueSource, isShuffle } = get();
      let targetIdx = queue.findIndex((t, idx) => idx > queueIndex && t.id === trackId);
      if (targetIdx < 0) {
        targetIdx = queue.findIndex((t) => t.id === trackId);
      }
      if (targetIdx < 0) return;

      const targetTrack = queue[targetIdx];
      if (targetIdx === queueIndex && activeTrack?.id === targetTrack.id) {
        if (!isPlaying) {
          await get().play();
        }
        return;
      }

      const workingQueue = [...queue];
      let anchorIdx = queueIndex;

      workingQueue.splice(targetIdx, 1);
      adjustShuffleOnRemove(targetIdx);
      if (targetIdx < anchorIdx) {
        anchorIdx -= 1;
      }

      if (activeTrack?.isSongRequest) {
        const activeSrIdx = workingQueue.findIndex(
          (t) => t.id === activeTrack.id && t.isSongRequest
        );
        if (activeSrIdx >= 0) {
          workingQueue.splice(activeSrIdx, 1);
          adjustShuffleOnRemove(activeSrIdx);
          anchorIdx = activeSrIdx - 1;
        }
      }

      const insertIdx =
        workingQueue.length > 0 ? Math.max(0, Math.min(anchorIdx + 1, workingQueue.length)) : 0;

      if (targetTrack.isSongRequest) {
        if (!activeTrack?.isSongRequest && resumeIndexAfterSongRequests === null && workingQueue.length > 0) {
          let nextPlaylistIdx = Math.max(0, anchorIdx + 1);
          while (nextPlaylistIdx < workingQueue.length && workingQueue[nextPlaylistIdx]?.isSongRequest) {
            nextPlaylistIdx++;
          }
          resumeIndexAfterSongRequests = nextPlaylistIdx;
        }
      } else {
        resumeIndexAfterSongRequests = null;
        plannedNextShuffleIndex = null;
      }

      workingQueue.splice(insertIdx, 0, targetTrack);
      adjustShuffleOnInsert(insertIdx);

      if (isPlaying && activeTrack) {
        const requestId = ++currentPlayRequestId;
        lastErrorHandledRequestId = 0;
        clearLoadWatchdog();
        if (currentPrefetchTimer) {
          clearTimeout(currentPrefetchTimer);
          currentPrefetchTimer = null;
        }

        const holdIdx = workingQueue.length > 1 ? Math.max(0, Math.min(anchorIdx, workingQueue.length - 1)) : insertIdx;
        persistLastQueue(workingQueue, holdIdx, queueSource);
        set({ queue: workingQueue, queueIndex: holdIdx, isCrossfading: true });

        const crossfadeSec = Math.max(0.5, Math.min(12, crossfadeDurationSec || 3));
        try {
          const { url } = await resolveStreamUrl(targetTrack);
          if (requestId !== currentPlayRequestId) {
            set({ isCrossfading: false });
            return;
          }
          if (!url) {
            set({ isCrossfading: false });
            const latestIdx = get().queue.findIndex((t) => t.id === targetTrack.id);
            await get().jumpToQueueIndex(latestIdx >= 0 ? latestIdx : insertIdx);
            return;
          }

          const prevTrack = get().activeTrack;
          logPlaybackEvent(
            'crossfade',
            `sr-play-now from="${prevTrack?.title || ''}" to="${targetTrack.title}" dur=${crossfadeSec}s`
          );
          await audioEngine.crossfadeTo(url, crossfadeSec, getTrackCanonicalKey(targetTrack));
          if (requestId !== currentPlayRequestId) {
            set({ isCrossfading: false });
            return;
          }

          if (prevTrack) {
            commitTrackToHistory(prevTrack);
            const nextHistory = [...get().playbackHistory, prevTrack];
            if (nextHistory.length > 100) nextHistory.shift();
            set({ playbackHistory: nextHistory });
          }

          persistLastActiveTrack(targetTrack);
          const latestQueue = get().queue;
          const resolvedIdx = latestQueue.findIndex((t) => t.id === targetTrack.id);
          const finalIdx = resolvedIdx >= 0 ? resolvedIdx : insertIdx;
          persistLastQueue(latestQueue, finalIdx, get().queueSource);

          const audioDur =
            Number.isFinite(audioEngine.duration) && audioEngine.duration > 0
              ? audioEngine.duration
              : 0;
          const validDur =
            audioDur || targetTrack.durationSec || parseDurationToSeconds(targetTrack.duration) || 0;

          set((s) => ({
            activeTrack: targetTrack,
            queueIndex: finalIdx,
            currentTime: 0,
            duration: validDur,
            isPlaying: true,
            isBuffering: false,
            playbackError: null,
            cachedTracks: upsertCachedTrack(s.cachedTracks, targetTrack, url),
          }));

          resetTrackHistoryState(targetTrack.id);
          commitTrackToHistory(targetTrack);
          lastPositionSync = 0;
          lastDiscordSync = 0;

          audioEngine.setMediaSessionMetadata({
            title: targetTrack.title,
            artist: targetTrack.artist,
            album: targetTrack.album || 'Otofy',
            artworkUrl: targetTrack.artworkUrl,
          });
          audioEngine.setMediaSessionHandlers({
            onPlay: () => get().play(),
            onPause: () => get().pause(),
            onNext: () => get().nextTrack(),
            onPrev: () => get().prevTrack(),
            onSeek: (time) => get().seek(time),
          });
          audioEngine.setPlaybackState('playing');
          syncTaskbarState({ track: targetTrack, isPlaying: true, isBuffering: false });
          syncDiscordPresence(targetTrack, true, 0, validDur);
          if (isShuffle && !targetTrack.isSongRequest) {
            plannedNextShuffleIndex = null;
            if (!shufflePlayedIndices.includes(finalIdx)) {
              shufflePlayedIndices.push(finalIdx);
            }
          }
          scheduleSongRequestSnapshotSync(true);

          setTimeout(() => {
            if (requestId === currentPlayRequestId && get().isCrossfading) {
              set({ isCrossfading: false });
            }
          }, Math.round(crossfadeSec * 1000));
        } catch (err) {
          console.warn('[Player] SR play-now crossfade failed, falling back:', err);
          invalidatePoisonedStream(targetTrack);
          set({ isCrossfading: false });
          if (requestId === currentPlayRequestId) {
            const latestIdx = get().queue.findIndex((t) => t.id === targetTrack.id);
            await get().jumpToQueueIndex(latestIdx >= 0 ? latestIdx : insertIdx);
          }
        }
        return;
      }

      persistLastQueue(workingQueue, insertIdx, queueSource);
      set({ queue: workingQueue });
      await get().jumpToQueueIndex(insertIdx);
      scheduleSongRequestSnapshotSync(true);
    };

    const nextTask = srEnqueueChain.then(run, run);
    srEnqueueChain = nextTask.catch(() => {});
    return nextTask;
  },

  initAudioListeners: () => {
    audioEngine.setMediaSessionHandlers({
      onPlay: () => get().play(),
      onPause: () => get().pause(),
      onNext: () => get().nextTrack(),
      onPrev: () => get().prevTrack(),
      onSeek: (time) => get().seek(time),
    });

    const onTimeUpdate = (e: Event) => {
      const target = e.target as HTMLAudioElement;
      if (target !== audioEngine.activeAudioElement) return;

      const current = target.currentTime;
      if (!Number.isFinite(current)) return;
      if (target.seeking || get().isSeeking) return;

      // Real audio playback progress confirmed -> clear buffering watchdog & reset circuit breaker
      if (!target.paused && target.readyState >= 2 && current > 0.25) {
        clearLoadWatchdog();
        if (consecutiveErrorsCount > 0) {
          consecutiveErrorsCount = 0;
        }
        if (get().isBuffering) {
          set({ isBuffering: false });
          syncTaskbarState({ isBuffering: false });
        }
      }

      const sleep = isVisualSleep();
      const rawDur = target.duration;
      let dur = get().duration;
      if (Number.isFinite(rawDur) && rawDur > 0) {
        dur = rawDur;
        const curActive = get().activeTrack;
        if (
          curActive &&
          (!curActive.durationSec || curActive.durationSec <= 0 || curActive.duration === '0:00')
        ) {
          const rounded = Math.round(rawDur);
          const hrs = Math.floor(rounded / 3600);
          const mins = Math.floor((rounded % 3600) / 60);
          const secs = rounded % 60;
          const formatted = hrs > 0
            ? `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
            : `${mins}:${String(secs).padStart(2, '0')}`;
          const healedTrack = { ...curActive, durationSec: rounded, duration: formatted };
          set((s) => ({
            activeTrack: s.activeTrack?.id === curActive.id ? healedTrack : s.activeTrack,
            queue: s.queue.map((qt) =>
              qt.id === curActive.id ? { ...qt, durationSec: rounded, duration: formatted } : qt
            ),
          }));
          void useLibraryStore.getState().patchTrackDuration(curActive.id, rounded);
        }
        if (!sleep) {
          if (get().duration !== rawDur) {
            set({ currentTime: current, duration: rawDur });
          } else {
            set({ currentTime: current });
          }
        }
      } else {
        const active = get().activeTrack;
        const fallback = active?.durationSec || parseDurationToSeconds(active?.duration) || dur || 0;
        if (fallback > 0 && dur !== fallback) {
          dur = fallback;
          if (!sleep) {
            set({ currentTime: current, duration: fallback });
          }
        } else if (!sleep) {
          set({ currentTime: current });
        }
      }

      const active = get().activeTrack;

      if (!sleep) {
        // Sync SMTC position throttled (~1s interval)
        if (Math.abs(current - lastPositionSync) >= 1) {
          lastPositionSync = current;
          audioEngine.updateMediaSessionPosition(current, dur, get().isPlaying);
        }

        // Sync Discord Presence throttled (~5s interval)
        if (Math.abs(current - lastDiscordSync) >= 5 && get().isPlaying) {
          lastDiscordSync = current;
          syncDiscordPresence(active, true, current, dur, 'periodic');
        }
      }

      // Crossfade Trigger Logic
      const settings = useSettingsStore.getState();
      const crossfadeEnabled = settings.crossfadeEnabled;
      const crossfadeDuration = settings.crossfadeDuration || 3;
      const timeRemaining = dur - current;
      const { isCrossfading, queue, queueIndex, isShuffle, repeatMode, isAutoplayLoading } = get();

      const hasUpcomingSongRequest =
        queueIndex + 1 < queue.length && Boolean(queue[queueIndex + 1]?.isSongRequest);
      const activeIsSongRequest = Boolean(active?.isSongRequest);
      const srResumeIdx = activeIsSongRequest
        ? resumeIndexAfterSongRequests !== null
          ? resumeIndexAfterSongRequests
          : queueIndex + 1
        : null;

      // Proactive Autoplay Prefetch when approaching the end of queue
      const isQueueNearlyFinished = activeIsSongRequest
        ? !hasUpcomingSongRequest &&
          srResumeIdx !== null &&
          srResumeIdx >= queue.length &&
          (!isShuffle || shufflePlayedIndices.length >= queue.length)
        : isShuffle
        ? shufflePlayedIndices.length >= queue.length
        : queueIndex >= queue.length - 1;

      if (
        settings.autoplay &&
        repeatMode === 'off' &&
        isQueueNearlyFinished &&
        dur > 20 &&
        timeRemaining <= crossfadeDuration + 12 &&
        !isAutoplayLoading
      ) {
        get().appendAutoplayTracks();
      }

      if (
        crossfadeEnabled &&
        !listenTogetherService.isGuestMode() &&
        (repeatMode !== 'one' || hasUpcomingSongRequest || activeIsSongRequest) &&
        dur > crossfadeDuration + crossfadeDuration &&
        timeRemaining <= crossfadeDuration &&
        timeRemaining > 0 &&
        !isCrossfading &&
        queue.length > 0
      ) {
        let nextIdx: number | null = null;
        if (hasUpcomingSongRequest) {
          nextIdx = queueIndex + 1;
        } else if (activeIsSongRequest) {
          const resumeIdx = srResumeIdx !== null ? srResumeIdx : queueIndex + 1;
          if (resumeIdx >= 0 && resumeIdx < queue.length) {
            nextIdx = resumeIdx;
          } else if (
            (repeatMode === 'all' || (isShuffle && shufflePlayedIndices.length < queue.length)) &&
            queue.length > 1
          ) {
            nextIdx = 0;
          } else if (repeatMode === 'off' && settings.autoplay && queueIndex + 1 < queue.length) {
            nextIdx = queueIndex + 1;
          }
        } else if (isShuffle) {
          nextIdx = peekNextShuffleQueueIndex(queue.length, queueIndex);
        } else if (queueIndex < queue.length - 1) {
          nextIdx = queueIndex + 1;
        } else if (repeatMode === 'all') {
          nextIdx = 0;
        } else if (repeatMode === 'off' && settings.autoplay) {
          if (queueIndex + 1 < queue.length) {
            nextIdx = queueIndex + 1;
          }
        }

        if (nextIdx !== null && nextIdx !== queueIndex && nextIdx < queue.length) {
          const nextTrack = queue[nextIdx];
          if (nextTrack) {
            const crossfadeReqId = currentPlayRequestId;
            set({ isCrossfading: true });
            resolveStreamUrl(nextTrack)
              .then(async ({ url }) => {
                if (crossfadeReqId !== currentPlayRequestId) {
                  set({ isCrossfading: false });
                  return;
                }
                if (url) {
                  const prevTrack = get().activeTrack;
                  logPlaybackEvent('crossfade', `from="${prevTrack?.title || ''}" to="${nextTrack.title}" dur=${crossfadeDuration}s`);
                  await audioEngine.crossfadeTo(url, crossfadeDuration, getTrackCanonicalKey(nextTrack));
                  if (crossfadeReqId !== currentPlayRequestId) {
                    set({ isCrossfading: false });
                    return;
                  }
                  if (prevTrack) {
                    commitTrackToHistory(prevTrack);
                    const curHistory = get().playbackHistory;
                    const nextHistory = [...curHistory, prevTrack];
                    if (nextHistory.length > 100) nextHistory.shift();
                    set({ playbackHistory: nextHistory });
                  }

                  let updatedQueue = get().queue;
                  let updatedNextIdx = updatedQueue.findIndex((t) => t.id === nextTrack.id);
                  if (updatedNextIdx < 0) {
                    updatedNextIdx = nextIdx as number;
                  }

                  if (prevTrack?.isSongRequest) {
                    const prevSrIdx = updatedQueue.findIndex(
                      (t) => t.id === prevTrack.id && t.isSongRequest
                    );
                    if (prevSrIdx >= 0) {
                      updatedQueue = updatedQueue.filter((_, idx) => idx !== prevSrIdx);
                      adjustShuffleOnRemove(prevSrIdx);
                      if (updatedNextIdx > prevSrIdx) {
                        updatedNextIdx -= 1;
                      }
                    }
                  }

                  updatedNextIdx = Math.max(0, Math.min(updatedNextIdx, updatedQueue.length - 1));
                  if (!nextTrack.isSongRequest) {
                    resumeIndexAfterSongRequests = null;
                  } else if (!prevTrack?.isSongRequest && resumeIndexAfterSongRequests === null) {
                    let nextPlaylistIdx = updatedNextIdx + 1;
                    while (
                      nextPlaylistIdx < updatedQueue.length &&
                      updatedQueue[nextPlaylistIdx]?.isSongRequest
                    ) {
                      nextPlaylistIdx++;
                    }
                    resumeIndexAfterSongRequests = nextPlaylistIdx;
                  }
                  persistLastActiveTrack(nextTrack);
                  persistLastQueue(updatedQueue, updatedNextIdx, get().queueSource);

                  const validNextDur = nextTrack.durationSec || parseDurationToSeconds(nextTrack.duration) || 0;
                  set((s) => ({
                    queue: updatedQueue,
                    activeTrack: nextTrack,
                    queueIndex: updatedNextIdx,
                    currentTime: 0,
                    duration: validNextDur,
                    isPlaying: true,
                    isBuffering: false,
                    cachedTracks: upsertCachedTrack(s.cachedTracks, nextTrack, url),
                  }));
                  scheduleSongRequestSnapshotSync(true);

                  if (isShuffle && !nextTrack.isSongRequest) {
                    plannedNextShuffleIndex = null;
                    if (!shufflePlayedIndices.includes(updatedNextIdx)) {
                      shufflePlayedIndices.push(updatedNextIdx);
                    }
                  }
                  // Reset history tracking for new track
                  resetTrackHistoryState(nextTrack.id);
                  commitTrackToHistory(nextTrack);
                  lastPositionSync = 0;
                  lastDiscordSync = 0;

                  // Update Media Session metadata & Windows Taskbar state
                  audioEngine.setMediaSessionMetadata({
                    title: nextTrack.title,
                    artist: nextTrack.artist,
                    album: nextTrack.album || 'Otofy',
                    artworkUrl: nextTrack.artworkUrl,
                  });
                  audioEngine.setPlaybackState('playing');
                  syncTaskbarState({ track: nextTrack, isPlaying: true });

                  // Sync Discord Presence for next track immediately
                  syncDiscordPresence(nextTrack, true, 0, validNextDur);

                  setTimeout(() => {
                    if (crossfadeReqId === currentPlayRequestId && get().isCrossfading) {
                      set({ isCrossfading: false });
                    }
                  }, crossfadeDuration * 1000);
                } else {
                  invalidatePoisonedStream(nextTrack);
                  set({ isCrossfading: false });
                  if (crossfadeReqId === currentPlayRequestId) {
                    if (get().activeTrack?.isSongRequest) {
                      await get().nextTrack();
                    } else {
                      await get().jumpToQueueIndex(nextIdx as number);
                    }
                  }
                }
              })
              .catch(async (err) => {
                console.warn('[Player] Crossfade failed, falling back to standard track switch:', err);
                logPlaybackEvent('crossfade', `fallback track="${nextTrack.title}" reason=${err?.message || 'unknown'}`);
                invalidatePoisonedStream(nextTrack);
                set({ isCrossfading: false });
                if (crossfadeReqId === currentPlayRequestId) {
                  if (get().activeTrack?.isSongRequest) {
                    await get().nextTrack();
                  } else {
                    await get().jumpToQueueIndex(nextIdx as number);
                  }
                }
              });
          }
        }
      }
    };

    const onDurationChange = (e: Event) => {
      const target = e.target as HTMLAudioElement;
      if (target === audioEngine.activeAudioElement) {
        const active = get().activeTrack;
        const activeKey = getTrackCanonicalKey(active);
        if (
          audioEngine.isElementUnloading(target) ||
          !audioEngine.hasActiveSource ||
          (activeKey && audioEngine.activeTrackKey && !audioEngine.isAudioForTrack(target, activeKey))
        ) {
          return;
        }
        const rawDur = target.duration;
        if (Number.isFinite(rawDur) && rawDur > 0) {
          set({ duration: rawDur });
        } else {
          const fallback = active?.durationSec || parseDurationToSeconds(active?.duration) || get().duration || 0;
          if (fallback > 0) {
            set({ duration: fallback });
          }
        }
      }
    };

    const onSeeked = (e: Event) => {
      const target = e.target as HTMLAudioElement;
      if (target === audioEngine.activeAudioElement) {
        if (Number.isFinite(target.currentTime)) {
          set({ currentTime: target.currentTime });
          lastDiscordSync = target.currentTime;
          syncDiscordPresence(get().activeTrack, get().isPlaying, target.currentTime, get().duration);
          audioEngine.updateMediaSessionPosition(target.currentTime, get().duration, get().isPlaying);
        }
      }
    };

    const onEnded = async (e: Event) => {
      const target = e.target as HTMLAudioElement;
      if (target !== audioEngine.activeAudioElement) return;

      const { repeatMode, isCrossfading } = get();
      if (isCrossfading) return; // Handled by crossfade transition

      const active = get().activeTrack;
      logPlaybackEvent('ended', `track="${active?.title || ''}" repeat=${repeatMode}`);
      if (active) {
        commitTrackToHistory(active);
      }

      if (listenTogetherService.isGuestMode()) {
        // In Listen Together guest mode, wait for the host to advance to the next track
        set({ isPlaying: false });
        return;
      }

      const nextInQueue = get().queue[get().queueIndex + 1];
      if (repeatMode === 'one' && !active?.isSongRequest && !nextInQueue?.isSongRequest) {
        await get().replayCurrentTrack();
      } else {
        await get().nextTrack();
      }
    };

    const onPlay = (e: Event) => {
      const target = e.target as HTMLAudioElement;
      if (target === audioEngine.activeAudioElement) {
        set({ isPlaying: true, isBuffering: false });
        audioEngine.setPlaybackState('playing');
        syncTaskbarState({ isPlaying: true });
        lastDiscordSync = target.currentTime;
        syncDiscordPresence(get().activeTrack, true, target.currentTime, get().duration);
        const active = get().activeTrack;
        if (active) {
          commitTrackToHistory(active);
        }
      }
    };

    const onPause = (e: Event) => {
      const target = e.target as HTMLAudioElement;
      if (target === audioEngine.activeAudioElement) {
        clearLoadWatchdog();
        set({ isPlaying: false });
        audioEngine.setPlaybackState('paused');
        syncTaskbarState({ isPlaying: false });
        syncDiscordPresence(get().activeTrack, false, target.currentTime, get().duration);
      }
    };

    const handleMediaOrFatalError = async (target: HTMLAudioElement) => {
      if (target !== audioEngine.activeAudioElement) return;
      if (audioEngine.isElementUnloading(target)) return;

      clearLoadWatchdog();
      const reqId = currentPlayRequestId;
      if (lastErrorHandledRequestId === reqId) return;
      lastErrorHandledRequestId = reqId;

      const currentTrack = get().activeTrack;
      const mediaErr = target.error;
      let srcHost = '-';
      try {
        if (target.currentSrc || target.src) {
          srcHost = new URL(target.currentSrc || target.src).hostname;
        }
      } catch {}
      logPlaybackEvent(
        'media-error',
        `track="${currentTrack?.title || ''}" code=${mediaErr?.code ?? 'none'} msg="${mediaErr?.message || ''}" readyState=${target.readyState} netState=${target.networkState} host=${srcHost}`
      );
      if (currentTrack) {
        invalidatePoisonedStream(currentTrack);
        delete (currentTrack as any)._fallbackTried;
        const outcome = await recoverAndPlayTrack(currentTrack, reqId, set);
        if (outcome === 'recovered') {
          if (listenTogetherService.isGuestMode()) {
            guestLoadedCanonicalId = getTrackCanonicalKey(currentTrack);
            guestRetryAttempts = 0;
            clearGuestRetryTimer();
            listenTogetherService.setGuestStreamStatus('idle', 0);
          }
          return;
        }
        if (outcome === 'aborted' || reqId !== currentPlayRequestId) return;
      }

      if (reqId !== currentPlayRequestId) return;

      // In Listen Together guest mode, NEVER auto-skip to nextTrack on stream error.
      if (listenTogetherService.isGuestMode()) {
        scheduleGuestStreamRetry(currentTrack);
        return;
      }

      consecutiveErrorsCount++;
      const currentQueue = get().queue;
      if (consecutiveErrorsCount < 3 && currentQueue.length > 1) {
        console.warn(`[Player] Audio error on "${currentTrack?.title}" (${consecutiveErrorsCount}/3), advancing to next track...`);
        await get().nextTrack();
        return;
      }

      const { message: netMsg } = getPlaybackFailureCopy();
      consecutiveErrorsCount = 0;
      notifyBotChallengeOrRepeatedErrors(() => {
        get().replayCurrentTrack();
      });
      set({
        isPlaying: false,
        isBuffering: false,
        playbackError: netMsg,
      });
      syncTaskbarState({ track: currentTrack, isPlaying: false });
    };

    const onWaiting = (e: Event) => {
      const target = e.target as HTMLAudioElement;
      if (target === audioEngine.activeAudioElement) {
        set({ isBuffering: true });
        syncTaskbarState({ isBuffering: true });
        listenTogetherService.notifyHostBuffering(true, target.currentTime);
        const stalledReqId = currentPlayRequestId;
        const stalledTrack = get().activeTrack;
        if (stalledTrack && !loadWatchdogTimer && get().isPlaying && !get().isCrossfading) {
          const watchKey = `wait-${stalledReqId}-${Date.now()}`;
          loadWatchdogKey = watchKey;
          loadWatchdogTimer = setTimeout(() => {
            if (
              stalledReqId !== currentPlayRequestId ||
              loadWatchdogKey !== watchKey ||
              !get().isBuffering ||
              !get().isPlaying
            ) {
              return;
            }
            console.warn(`[Player] Buffering watchdog expired (12s) for "${stalledTrack.title}"`);
            logPlaybackEvent('stalled', `buffering-watchdog-12s track="${stalledTrack.title}"`);
            handleMediaOrFatalError(audioEngine.activeAudioElement);
          }, 12000);
        }
      }
    };

    const onCanPlay = (e: Event) => {
      const target = e.target as HTMLAudioElement;
      if (target === audioEngine.activeAudioElement) {
        const active = get().activeTrack;
        const activeKey = getTrackCanonicalKey(active);
        if (activeKey && audioEngine.activeTrackKey && !audioEngine.isAudioForTrack(target, activeKey)) {
          return;
        }
        set({ isBuffering: false });
        syncTaskbarState({ isBuffering: false });
        listenTogetherService.notifyHostBuffering(false, target.currentTime);
        if (listenTogetherService.isGuestMode()) {
          if (active && audioEngine.isAudioForTrack(target, activeKey)) {
            guestLoadedCanonicalId = activeKey;
            guestRetryAttempts = 0;
            clearGuestRetryTimer();
            listenTogetherService.setGuestStreamStatus('idle', 0);
          }
        }
        if (!target.paused && target.readyState >= 3) {
          clearLoadWatchdog();
        }
      }
    };

    const onError = async (e: Event) => {
      await handleMediaOrFatalError(e.target as HTMLAudioElement);
    };

    audioEngine.setOnFatalMediaError((audioEl) => {
      handleMediaOrFatalError(audioEl);
    });

    audioEngine.addEventListener('timeupdate', onTimeUpdate);
    audioEngine.addEventListener('durationchange', onDurationChange);
    audioEngine.addEventListener('seeked', onSeeked);
    audioEngine.addEventListener('ended', onEnded);
    audioEngine.addEventListener('play', onPlay);
    audioEngine.addEventListener('pause', onPause);
    audioEngine.addEventListener('waiting', onWaiting);
    audioEngine.addEventListener('canplay', onCanPlay);
    audioEngine.addEventListener('error', onError);

    // Register Electron auth session update listener
    let removeAuthSessionListener: (() => void) | undefined;
    if (window.electronAPI?.onAuthSessionUpdated) {
      removeAuthSessionListener = window.electronAPI.onAuthSessionUpdated((data) => {
        consecutiveErrorsCount = 0;
        set((s) => ({
          cachedTracks: s.cachedTracks.map((t) => {
            const copy = { ...t };
            delete copy.streamUrl;
            return copy;
          }),
          queue: s.queue.map((t) => {
            const copy = { ...t };
            delete copy.streamUrl;
            return copy;
          }),
        }));
        if (data.connected && data.platform === 'youtube') {
          useToastStore.getState().success(
            'Google Session Connected',
            'YouTube session is active. Rate limits lifted!'
          );
        }
      });
    }

    // Register Electron media key, player command, taskbar action, and OBS client listeners
    let removeMediaKeyListener: (() => void) | undefined;
    let removePlayerCommandListener: (() => void) | undefined;
    let removeTaskbarActionListener: (() => void) | undefined;
    let removeObsClientsListener: (() => void) | undefined;
    let removeSrEnqueueListener: (() => void) | undefined;
    let removeSrControlListener: (() => void) | undefined;
    let removeSrSnapshotSub: (() => void) | undefined;

    const triggerDebouncedNav = (dir: 'next' | 'prev') => {
      const now = Date.now();
      if (now - lastMediaNavAt < 220) return;
      lastMediaNavAt = now;
      if (dir === 'next') {
        get().nextTrack();
      } else {
        get().prevTrack();
      }
    };

    if (window.electronAPI) {
      if (window.electronAPI.getObsOverlayStatus) {
        window.electronAPI.getObsOverlayStatus().then((status) => {
          obsClientsCount = status?.clientsCount ?? 0;
          if (obsClientsCount > 0 && get().isPlaying && get().activeTrack) {
            startObsSpectrumLoop();
          }
        }).catch(() => {});
      }
      if (window.electronAPI.onObsClientsChanged) {
        removeObsClientsListener = window.electronAPI.onObsClientsChanged((count: number) => {
          obsClientsCount = count;
          if (count > 0 && get().isPlaying && get().activeTrack) {
            startObsSpectrumLoop();
          } else {
            stopObsSpectrumLoop();
          }
        });
      }
      if (window.electronAPI.onSongRequestEnqueue) {
        removeSrEnqueueListener = window.electronAPI.onSongRequestEnqueue((payload) => {
          if (!payload?.track) return;
          void get().enqueueSongRequest(payload.track, {
            interruptWithCrossfade: payload.interruptWithCrossfade,
            crossfadeDurationSec: payload.crossfadeDurationSec,
          });
        });
      }
      if (window.electronAPI.onSongRequestControl) {
        removeSrControlListener = window.electronAPI.onSongRequestControl((payload) => {
          const action = typeof payload === 'string' ? payload : payload?.action;
          switch (action) {
            case 'skip':
              void get().nextTrack();
              break;
            case 'pause':
              get().pause();
              break;
            case 'resume':
              void get().play();
              break;
            case 'remove':
              if (typeof payload !== 'string' && payload?.trackId) {
                get().removeSongRequestById(payload.trackId);
              }
              break;
            case 'play-now':
              if (typeof payload !== 'string' && payload?.trackId) {
                void get().playSongRequestNow(payload.trackId, payload.crossfadeDurationSec);
              }
              break;
            case 'clear':
              get().clearPendingSongRequests();
              break;
          }
        });
      }
      if (window.electronAPI.syncSongRequestQueueSnapshot) {
        let prevActive = get().activeTrack;
        let prevPlaying = get().isPlaying;
        let prevQueue = get().queue;
        let prevIdx = get().queueIndex;
        removeSrSnapshotSub = usePlayerStore.subscribe((state) => {
          if (
            state.activeTrack !== prevActive ||
            state.isPlaying !== prevPlaying ||
            state.queue !== prevQueue ||
            state.queueIndex !== prevIdx
          ) {
            prevActive = state.activeTrack;
            prevPlaying = state.isPlaying;
            prevQueue = state.queue;
            prevIdx = state.queueIndex;
            scheduleSongRequestSnapshotSync(false);
          }
        });
        scheduleSongRequestSnapshotSync(true);
      }
      if (window.electronAPI.onMediaKey) {
        removeMediaKeyListener = window.electronAPI.onMediaKey((key: string) => {
          if (listenTogetherService.isGuestMode()) return;
          switch (key) {
            case 'MediaPlayPause':
            case 'play-pause':
              get().togglePlay();
              break;
            case 'MediaNextTrack':
            case 'next':
              triggerDebouncedNav('next');
              break;
            case 'MediaPreviousTrack':
            case 'prev':
              triggerDebouncedNav('prev');
              break;
          }
        });
      }
      if (window.electronAPI.onPlayerCommand) {
        removePlayerCommandListener = window.electronAPI.onPlayerCommand((cmd) => {
          if (listenTogetherService.isGuestMode()) return;
          switch (cmd) {
            case 'toggle-play':
              get().togglePlay();
              break;
            case 'next':
              triggerDebouncedNav('next');
              break;
            case 'prev':
              triggerDebouncedNav('prev');
              break;
          }
        });
      }
      if (window.electronAPI.onTaskbarAction) {
        removeTaskbarActionListener = window.electronAPI.onTaskbarAction((action) => {
          if (action !== 'toggle-like' && listenTogetherService.isGuestMode()) return;
          switch (action) {
            case 'play-pause':
              void get().togglePlay();
              break;
            case 'next':
              void get().nextTrack();
              break;
            case 'prev':
              void get().prevTrack();
              break;
            case 'toggle-like': {
              const active = get().activeTrack;
              if (active) {
                void useLibraryStore
                  .getState()
                  .toggleLike(active.id, active)
                  .then(() => {
                    const latest = get().activeTrack;
                    if (latest && latest.id === active.id) {
                      syncTaskbarState({ track: latest, isLiked: Boolean(latest.isLiked) });
                    }
                  });
              }
              break;
            }
          }
        });
      }
    }

    syncTaskbarState();

    // Instant single resync of store currentTime & duration when returning from Visual Sleep
    const removeVisualActivityListener = subscribeVisualActivity((active) => {
      if (!active) return;
      const ct = audioEngine.currentTime || 0;
      const dur = audioEngine.duration || get().duration;
      const curState = get();
      if (Math.abs(curState.currentTime - ct) > 0.05 || (dur > 0 && curState.duration !== dur)) {
        set({
          currentTime: ct,
          ...(dur > 0 && curState.duration !== dur ? { duration: dur } : {}),
        });
      }
    });

    // Lightweight mid-playback & stuck-buffering watchdog (reads AudioEngine property directly every 4s)
    let lastSampledTime = -1;
    let lastAdvanceAt = Date.now();
    let bufferingSince: number | null = null;
    let stallEscalationCount = 0;
    let isWatchdogRecovering = false;

    const midPlaybackWatchdogInterval = setInterval(() => {
      const st = get();
      const now = Date.now();

      // Catch permanently stranded buffering spinner (e.g. hung recovery / crossfade transition with no active loadWatchdog)
      if (st.isBuffering && !st.playbackError) {
        if (bufferingSince === null) {
          bufferingSince = now;
        } else if (now - bufferingSince >= 22000 && !loadWatchdogTimer && recoveringRequestId === 0 && !isWatchdogRecovering) {
          bufferingSince = now;
          isWatchdogRecovering = true;
          lastErrorHandledRequestId = 0;
          logPlaybackEvent(
            'watchdog-triggered',
            `stuck-buffering track="${st.activeTrack?.title || ''}" ct=${(audioEngine.currentTime || 0).toFixed(2)}`
          );
          void handleMediaOrFatalError(audioEngine.activeAudioElement).finally(() => {
            isWatchdogRecovering = false;
          });
          return;
        }
      } else {
        bufferingSince = null;
      }

      if (
        !st.isPlaying ||
        st.isBuffering ||
        st.isCrossfading ||
        st.isSeeking ||
        isWatchdogRecovering ||
        audioEngine.paused ||
        audioEngine.isElementUnloading(audioEngine.activeAudioElement)
      ) {
        lastSampledTime = audioEngine.currentTime;
        lastAdvanceAt = now;
        stallEscalationCount = 0;
        return;
      }

      const ct = audioEngine.currentTime;
      if (!Number.isFinite(ct)) {
        lastAdvanceAt = now;
        return;
      }

      if (Math.abs(ct - lastSampledTime) > 0.05) {
        lastSampledTime = ct;
        lastAdvanceAt = now;
        stallEscalationCount = 0;
        return;
      }

      if (now - lastAdvanceAt < 10000) return;

      const dur = audioEngine.duration || st.duration || 0;
      const active = st.activeTrack;
      logPlaybackEvent(
        'watchdog-triggered',
        `track="${active?.title || ''}" ct=${ct.toFixed(2)} dur=${dur.toFixed(2)} step=${stallEscalationCount}`
      );

      if (dur > 0 && dur - ct <= 1.0) {
        lastAdvanceAt = now;
        stallEscalationCount = 0;
        const nextInQueue = st.queue[st.queueIndex + 1];
        void (st.repeatMode === 'one' && !st.activeTrack?.isSongRequest && !nextInQueue?.isSongRequest
          ? get().replayCurrentTrack()
          : get().nextTrack());
        return;
      }

      if (stallEscalationCount === 0) {
        stallEscalationCount = 1;
        lastAdvanceAt = now;
        void audioEngine.resumeContextIfPlaying();
        return;
      }

      isWatchdogRecovering = true;
      stallEscalationCount = 0;
      lastAdvanceAt = now;
      void handleMediaOrFatalError(audioEngine.activeAudioElement).finally(() => {
        isWatchdogRecovering = false;
      });
    }, 4000);

    return () => {
      clearInterval(midPlaybackWatchdogInterval);
      removeVisualActivityListener();
      clearLoadWatchdog();
      audioEngine.setOnFatalMediaError(null);
      audioEngine.removeEventListener('timeupdate', onTimeUpdate);
      audioEngine.removeEventListener('durationchange', onDurationChange);
      audioEngine.removeEventListener('seeked', onSeeked);
      audioEngine.removeEventListener('ended', onEnded);
      audioEngine.removeEventListener('play', onPlay);
      audioEngine.removeEventListener('pause', onPause);
      audioEngine.removeEventListener('waiting', onWaiting);
      audioEngine.removeEventListener('canplay', onCanPlay);
      audioEngine.removeEventListener('error', onError);
      removeMediaKeyListener?.();
      removePlayerCommandListener?.();
      removeTaskbarActionListener?.();
      removeObsClientsListener?.();
      removeSrEnqueueListener?.();
      removeSrControlListener?.();
      removeSrSnapshotSub?.();
      if (srSnapshotTimer) {
        clearTimeout(srSnapshotTimer);
        srSnapshotTimer = null;
      }
      removeAuthSessionListener?.();
      stopObsSpectrumLoop();
    };
  },
}));

// Cold-start preparation: if last active track was restored, setup Media Session and pre-load stream in AudioEngine
if (typeof window !== 'undefined' && initialSavedTrack) {
  setTimeout(async () => {
    try {
      // 1. Setup Media Session metadata in paused state for Windows SMTC
      audioEngine.setMediaSessionMetadata({
        title: initialSavedTrack.title,
        artist: initialSavedTrack.artist,
        album: initialSavedTrack.album || 'Otofy',
        artworkUrl: initialSavedTrack.artworkUrl,
      });
      audioEngine.setMediaSessionHandlers({
        onPlay: () => usePlayerStore.getState().play(),
        onPause: () => usePlayerStore.getState().pause(),
        onNext: () => usePlayerStore.getState().nextTrack(),
        onPrev: () => usePlayerStore.getState().prevTrack(),
        onSeek: (time) => usePlayerStore.getState().seek(time),
      });
      audioEngine.setPlaybackState('paused');
      audioEngine.setVolume(initialSavedVolume);
      syncTaskbarState({ track: initialSavedTrack, isPlaying: false });

      // 2. Pre-resolve stream URL in background so clicking Play is instantaneous
      const bootReqId = currentPlayRequestId;
      const { url } = await resolveStreamUrl(initialSavedTrack, [], false, true);
      if (url && bootReqId === currentPlayRequestId && !usePlayerStore.getState().isPlaying) {
        await audioEngine.loadTrack(url, getTrackCanonicalKey(initialSavedTrack));
      }
    } catch (err) {
      console.warn('[PlayerStore] Cold start preparation failed:', err);
    }
  }, 100);
}

// Wire Listen Together host provider & guest drift-corrected playback handler
listenTogetherService.setHostStateProvider(() => {
  const st = usePlayerStore.getState();
  return {
    track: st.activeTrack,
    isPlaying: st.isPlaying,
    positionSec: audioEngine.currentTime || st.currentTime || 0,
    queue: st.queue,
  };
});

function loadGuestTrack(
  anchor: import('../services/listenTogetherService').GuestPlaybackAnchor,
  isRetry = false
): void {
  const { track, queue, canonicalId } = anchor;
  if (!track) return;
  if (guestLoadingCanonicalId === canonicalId) return;

  const st = usePlayerStore.getState();
  clearGuestRetryTimer();
  guestLoadingCanonicalId = canonicalId;
  guestLoadedCanonicalId = null;
  audioEngine.setPlaybackRate(1);

  const liveStartSec = Math.max(0, listenTogetherService.getGuestLiveTargetPositionSec());
  const durHint = track.durationSec || 0;
  const clampedStart = durHint > 1 ? Math.min(liveStartSec, Math.max(0, durHint - 0.25)) : liveStartSec;

  const playPromise = st.playTrack(
    track,
    queue.length > 0 ? queue : [track],
    undefined,
    false,
    { bypassGuestGuard: true, startTimeSec: clampedStart, isGuestRetry: isRetry }
  );

  void playPromise
    .then(() => {
      if (guestLoadingCanonicalId === canonicalId) {
        guestLoadingCanonicalId = null;
      }
      // Re-check latest authoritative anchor after buffering/resolving finishes
      const latest = listenTogetherService.getGuestAnchor();
      if (!latest || !listenTogetherService.isGuestMode()) return;

      if (latest.canonicalId !== canonicalId) {
        // Host skipped again while we were loading — catch up immediately
        guestRetryAttempts = 0;
        applyGuestAnchorSync(latest, listenTogetherService.getGuestLiveTargetPositionSec(), 'update');
        return;
      }

      // Only seek/sync if audio actually loaded (otherwise handleFailure/retry loop owns recovery)
      const freshSt = usePlayerStore.getState();
      if (guestLoadedCanonicalId !== canonicalId || !audioEngine.hasActiveSource) {
        return;
      }

      const freshTarget = listenTogetherService.getGuestLiveTargetPositionSec();
      const dur = freshSt.duration || latest.track?.durationSec || 0;
      const clampedTarget = dur > 1 ? Math.min(Math.max(0, freshTarget), Math.max(0, dur - 0.25)) : Math.max(0, freshTarget);
      const localPos = Number.isFinite(audioEngine.currentTime) ? audioEngine.currentTime : freshSt.currentTime || 0;

      if (Math.abs(localPos - clampedTarget) > 0.5) {
        lastGuestHardSeekMs = Date.now();
        audioEngine.seekWhenReady(clampedTarget, (applied) => {
          usePlayerStore.setState({ currentTime: applied });
          lastPositionSync = applied;
        });
      }
      if (!latest.isPlaying && freshSt.isPlaying) {
        freshSt.pause();
      } else if (latest.isPlaying && !freshSt.isPlaying && audioEngine.canSeek) {
        void audioEngine.play().catch(() => {});
      }
    })
    .catch(() => {
      if (guestLoadingCanonicalId === canonicalId) {
        guestLoadingCanonicalId = null;
      }
      if (listenTogetherService.isGuestMode()) {
        scheduleGuestStreamRetry(track);
      }
    });
}

function applyGuestAnchorSync(
  anchor: import('../services/listenTogetherService').GuestPlaybackAnchor,
  livePositionSec: number,
  reason: import('../services/listenTogetherService').GuestSyncReason
): void {
  const st = usePlayerStore.getState();
  const { track, isPlaying, canonicalId } = anchor;

  if (!track) {
    resetGuestRecoveryState();
    audioEngine.setPlaybackRate(1);
    if (st.isPlaying) st.pause();
    return;
  }

  const currentCanonical = getTrackCanonicalKey(st.activeTrack);
  const incomingDur = track.durationSec || parseDurationToSeconds(track.duration) || 0;

  // Track changed: NEVER inherit st.duration from the previous track (e.g. a 30-min mix),
  // immediately clear any previous audio deck, reset retry backoff, and load the new track cleanly.
  if (currentCanonical !== canonicalId) {
    const clampedIncoming =
      incomingDur > 1
        ? Math.min(Math.max(0, livePositionSec), Math.max(0, incomingDur - 0.25))
        : Math.max(0, livePositionSec);

    if (guestLoadingCanonicalId === canonicalId) {
      // Keep UI timer aligned while loading
      usePlayerStore.setState({ currentTime: clampedIncoming, duration: incomingDur });
      return;
    }
    guestRetryAttempts = 0;
    clearGuestSwitchDebounce();
    clearGuestRetryTimer();
    guestLoadedCanonicalId = null;
    guestLoadingCanonicalId = null;
    currentPlayRequestId++;
    clearLoadWatchdog();
    audioEngine.setPlaybackRate(1);
    audioEngine.stopAndClearActiveTrack();

    if (!isPlaying) {
      // Discard previous audio completely and show new track metadata at host position
      usePlayerStore.setState({
        activeTrack: track,
        queue: anchor.queue.length > 0 ? anchor.queue : [track],
        currentTime: clampedIncoming,
        duration: incomingDur,
        isPlaying: false,
        isBuffering: false,
        playbackError: null,
      });
      listenTogetherService.setGuestStreamStatus('idle', 0);
      return;
    }

    // Show the new track in UI immediately, then debounce actual YouTube stream resolve by 220ms
    // so rapid host skipping (e.g. 5 skips in 1 second) only resolves the final destination track.
    usePlayerStore.setState({
      activeTrack: track,
      queue: anchor.queue.length > 0 ? anchor.queue : [track],
      currentTime: clampedIncoming,
      duration: incomingDur,
      isPlaying: false,
      isBuffering: true,
      playbackError: null,
    });
    listenTogetherService.setGuestStreamStatus('loading', 0);
    guestSwitchDebounceTimer = setTimeout(() => {
      guestSwitchDebounceTimer = null;
      if (!listenTogetherService.isGuestMode()) return;
      const latest = listenTogetherService.getGuestAnchor();
      if (!latest?.track || !latest.isPlaying) return;
      if (latest.canonicalId !== canonicalId) {
        applyGuestAnchorSync(latest, listenTogetherService.getGuestLiveTargetPositionSec(), 'update');
        return;
      }
      loadGuestTrack(latest, false);
    }, GUEST_TRACK_SWITCH_DEBOUNCE_MS);
    return;
  }

  const dur = st.duration || incomingDur;
  const clampedTarget = dur > 1 ? Math.min(Math.max(0, livePositionSec), Math.max(0, dur - 0.25)) : Math.max(0, livePositionSec);

  const hasLoadedAudio =
    guestLoadedCanonicalId === canonicalId &&
    audioEngine.hasActiveSource &&
    audioEngine.canSeek;

  // Audio for the current track is not loaded yet (e.g., VPN lag, failed resolve, or waiting to retry)
  if (!hasLoadedAudio) {
    // Keep UI progress bar synced to host time without calling seek()/play() on an empty <audio> element
    if (reason === 'update' || reason === 'verify') {
      usePlayerStore.setState({ currentTime: clampedTarget });
    }

    if (!isPlaying) {
      clearGuestRetryTimer();
      audioEngine.setPlaybackRate(1);
      if (st.isPlaying) st.pause();
      return;
    }

    // Never spawn overlapping playTrack calls while already loading, debouncing, or waiting in backoff
    if (guestLoadingCanonicalId === canonicalId) return;
    if (guestSwitchDebounceTimer !== null) return;
    if (guestRetryTimer !== null) return;

    // On explicit host update (play/seek) or if retries were exhausted, trigger one fresh retry attempt
    const curStatus = listenTogetherService.getSnapshot().guestStreamStatus;
    if (reason === 'update' || curStatus === 'idle') {
      guestRetryAttempts = 0;
      loadGuestTrack(anchor, curStatus !== 'idle');
    }
    return;
  }

  // Never fight an active buffer/loading state on slow VPN connections
  if (guestLoadingCanonicalId === canonicalId || (st.isBuffering && reason !== 'update')) {
    return;
  }

  // Sync play / pause state immediately (safe: hasLoadedAudio === true, never opens Leave modal)
  if (isPlaying && !st.isPlaying) {
    void audioEngine.play().catch(() => {
      scheduleGuestStreamRetry(track);
    });
  } else if (!isPlaying && st.isPlaying) {
    audioEngine.setPlaybackRate(1);
    st.pause();
  }

  const localPos = Number.isFinite(audioEngine.currentTime) ? audioEngine.currentTime : st.currentTime || 0;
  // Positive drift = guest is behind host; negative drift = guest is ahead of host
  const driftSec = clampedTarget - localPos;
  const absDrift = Math.abs(driftSec);

  // Adaptive deadband based on network/VPN RTT (0.45s on fast fiber, up to 0.95s on high-latency VPN)
  const rttMs = listenTogetherService.getNetworkRttMs();
  const deadbandSec = Math.min(0.95, 0.45 + (rttMs / 1000) * 0.6);

  // If paused, just snap position cleanly when drift is noticeable (no playbackRate needed)
  if (!isPlaying) {
    audioEngine.setPlaybackRate(1);
    if (absDrift > 0.5) {
      st.seek(clampedTarget);
    }
    return;
  }

  // Explicit host seek/update: jump immediately if drift exceeds threshold
  if (reason === 'update' && absDrift > Math.max(0.6, deadbandSec)) {
    audioEngine.setPlaybackRate(1);
    lastGuestHardSeekMs = Date.now();
    st.seek(clampedTarget);
    return;
  }

  // Large drift (> 3.5s, e.g. after a long VPN stall): hard seek with cooldown to prevent seek-rebuffer loops
  if (absDrift > 3.5) {
    const now = Date.now();
    if (now - lastGuestHardSeekMs >= GUEST_HARD_SEEK_COOLDOWN_MS) {
      audioEngine.setPlaybackRate(1);
      lastGuestHardSeekMs = now;
      st.seek(clampedTarget);
    } else {
      // While in cooldown, gently nudge playbackRate instead of dropping buffer again
      audioEngine.setPlaybackRate(driftSec > 0 ? 1.07 : 0.93);
    }
    return;
  }

  // Soft pitch-preserved catch-up zone (deadband .. 3.5s):
  // Smoothly closes drift without dropping audio buffer or causing VPN re-buffering stutters!
  const isCurrentlyNudging = Math.abs(audioEngine.playbackRate - 1) > 0.005;
  if (absDrift <= 0.25 || (!isCurrentlyNudging && absDrift <= deadbandSec)) {
    audioEngine.setPlaybackRate(1);
  } else if (absDrift <= 1.5) {
    audioEngine.setPlaybackRate(driftSec > 0 ? 1.04 : 0.96);
  } else {
    audioEngine.setPlaybackRate(driftSec > 0 ? 1.07 : 0.93);
  }
}

listenTogetherService.setGuestPlaybackHandler(({ anchor, livePositionSec, reason }) => {
  applyGuestAnchorSync(anchor, livePositionSec, reason);
});

listenTogetherService.setGuestRetryHandler(() => {
  if (!listenTogetherService.isGuestMode()) return;
  const anchor = listenTogetherService.getGuestAnchor();
  if (!anchor?.track) return;
  guestRetryAttempts = 0;
  clearGuestRetryTimer();
  guestLoadingCanonicalId = null;
  guestLoadedCanonicalId = null;
  loadGuestTrack(anchor, true);
});

listenTogetherService.subscribe((snap) => {
  if (snap.role !== 'guest') {
    clearGuestSwitchDebounce();
    clearGuestRetryTimer();
    guestLoadingCanonicalId = null;
    guestLoadedCanonicalId = null;
    guestRetryAttempts = 0;
  }
});
