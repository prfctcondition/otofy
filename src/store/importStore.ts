import { create } from 'zustand';
import { parseShareCode } from '../services/shareCodeService';
import { importOtofyBackup, type OtofyBackupData } from '../services/backupService';
import { useLibraryStore } from './libraryStore';
import { useToastStore } from './toastStore';
import { filterUniqueTracks } from '../utils/trackUtils';
import type { Track, ShareCodeData } from '../types';

export type ImportSourceTab = 'oto' | 'spotify' | 'yt' | 'sc' | 'otofy';
export type SpotifyStage = 'idle' | 'scanning' | 'matching' | 'saving' | 'done';

export interface RemotePlaylistPreview {
  title: string;
  author?: string;
  artworkUrl?: string;
  tracks: Track[];
}

export interface SpotifyInspectionData {
  id: string;
  title: string;
  creator: string;
  artworkUrl?: string;
  trackCount: number;
  tracks: Array<{
    title: string;
    artist: string;
    durationMs: number;
    durationSec: number;
    previewUrl?: string;
    uri?: string;
  }>;
}

export interface SpotifyMatchProgress {
  current: number;
  total: number;
  matched: number;
  skipped: number;
  currentTrackTitle: string;
}

export interface DirectImportProgress {
  current: number;
  total: number;
  currentTrackTitle: string;
}

export interface OtoProgress {
  message: string;
  percent: number;
}

interface ImportState {
  activeTab: ImportSourceTab;
  inputValue: string;
  isInspecting: boolean;
  isImporting: boolean;
  isMatching: boolean;
  spotifyStage: SpotifyStage;
  isMinimized: boolean;
  playlistTitle: string;
  createdPlaylistId: string | null;
  importedCount: number;
  error: string;
  closeWarning: string;
  success: boolean;
  successMessage: string;

  otofyData: ShareCodeData | null;
  remoteData: RemotePlaylistPreview | null;
  spotifyData: SpotifyInspectionData | null;
  otoData: OtofyBackupData | null;
  otoFileName: string;

  matchProgress: SpotifyMatchProgress;
  directImportProgress: DirectImportProgress;
  otoProgress: OtoProgress;

  setActiveTab: (tab: ImportSourceTab) => void;
  syncInitialTab: (tab?: ImportSourceTab | null) => void;
  setInputValue: (val: string) => void;
  setError: (msg: string) => void;
  setCloseWarning: (msg: string) => void;
  setOtoFile: (data: OtofyBackupData, filename: string) => void;
  clearOtoFile: () => void;

  inspectSource: () => Promise<void>;
  startSpotifyMatchAndImport: () => Promise<void>;
  startDirectImport: () => Promise<void>;
  startOtoImport: () => Promise<void>;

  minimizeToBackground: () => void;
  expandFromBackground: () => void;
  cancelOrDismissImport: () => void;
  openCreatedPlaylist: () => Promise<void>;
}

let activeRunId = 0;
let autoCloseTimer: ReturnType<typeof setTimeout> | null = null;
let unsubscribeProgress: (() => void) | null = null;

function clearTimersAndListeners() {
  if (autoCloseTimer) {
    clearTimeout(autoCloseTimer);
    autoCloseTimer = null;
  }
  if (unsubscribeProgress) {
    unsubscribeProgress();
    unsubscribeProgress = null;
  }
}

const INITIAL_MATCH_PROGRESS: SpotifyMatchProgress = {
  current: 0,
  total: 0,
  matched: 0,
  skipped: 0,
  currentTrackTitle: '',
};

const INITIAL_DIRECT_PROGRESS: DirectImportProgress = {
  current: 0,
  total: 0,
  currentTrackTitle: '',
};

const INITIAL_OTO_PROGRESS: OtoProgress = {
  message: '',
  percent: 0,
};

export const useImportStore = create<ImportState>((set, get) => ({
  activeTab: 'spotify',
  inputValue: '',
  isInspecting: false,
  isImporting: false,
  isMatching: false,
  spotifyStage: 'idle',
  isMinimized: false,
  playlistTitle: '',
  createdPlaylistId: null,
  importedCount: 0,
  error: '',
  closeWarning: '',
  success: false,
  successMessage: '',

  otofyData: null,
  remoteData: null,
  spotifyData: null,
  otoData: null,
  otoFileName: '',

  matchProgress: INITIAL_MATCH_PROGRESS,
  directImportProgress: INITIAL_DIRECT_PROGRESS,
  otoProgress: INITIAL_OTO_PROGRESS,

  setActiveTab: (tab) => {
    const { isMatching, isImporting, isInspecting } = get();
    if (isMatching || isImporting || isInspecting) return;
    activeRunId += 1;
    clearTimersAndListeners();
    set({
      activeTab: tab,
      inputValue: '',
      error: '',
      closeWarning: '',
      success: false,
      successMessage: '',
      createdPlaylistId: null,
      importedCount: 0,
      playlistTitle: '',
      isMinimized: false,
      otofyData: null,
      remoteData: null,
      spotifyData: null,
      otoData: null,
      otoFileName: '',
      otoProgress: INITIAL_OTO_PROGRESS,
      isInspecting: false,
      isMatching: false,
      spotifyStage: 'idle',
      isImporting: false,
      directImportProgress: INITIAL_DIRECT_PROGRESS,
      matchProgress: INITIAL_MATCH_PROGRESS,
    });
  },

  syncInitialTab: (tab) => {
    if (!tab) return;
    const { isMatching, isImporting, isInspecting } = get();
    if (!isMatching && !isImporting && !isInspecting) {
      set({ activeTab: tab });
    }
  },

  setInputValue: (inputValue) => set({ inputValue }),
  setError: (error) => set({ error }),
  setCloseWarning: (closeWarning) => set({ closeWarning }),

  setOtoFile: (data, filename) =>
    set({
      otoData: data,
      otoFileName: filename,
      playlistTitle: filename,
      error: '',
    }),

  clearOtoFile: () =>
    set({
      otoData: null,
      otoFileName: '',
    }),

  inspectSource: async () => {
    const { activeTab, inputValue } = get();
    const clean = inputValue.trim();

    set({
      error: '',
      closeWarning: '',
      success: false,
      successMessage: '',
      createdPlaylistId: null,
      importedCount: 0,
      otofyData: null,
      remoteData: null,
      spotifyData: null,
    });

    if (!clean) {
      set({
        error:
          activeTab === 'otofy'
            ? 'Please enter an Otofy share code (e.g. OTO-xxxx-xxxx).'
            : 'Please enter a valid playlist URL.',
      });
      return;
    }

    const runId = ++activeRunId;
    set({
      isInspecting: true,
      spotifyStage: activeTab === 'spotify' ? 'scanning' : 'idle',
    });

    try {
      if (activeTab === 'otofy') {
        const data = parseShareCode(clean);
        if (data && data.title && Array.isArray(data.tracks) && data.tracks.length > 0) {
          set({ otofyData: data, playlistTitle: data.title });
        } else {
          set({ error: 'Invalid or corrupted Otofy share code.' });
        }
      } else if (activeTab === 'yt') {
        let res: any = null;
        if (window.electronAPI?.importRemotePlaylist) {
          res = await window.electronAPI.importRemotePlaylist('YT', clean);
        } else {
          const f = await fetch(`/api/music/import-remote?source=YT&url=${encodeURIComponent(clean)}`);
          if (!f.ok) {
            const ej = await f.json().catch(() => ({}));
            throw new Error(ej.error || 'Failed to inspect YouTube Music playlist.');
          }
          res = await f.json();
        }
        if (activeRunId !== runId) return;

        if (res.error || !res.tracks || res.tracks.length === 0) {
          throw new Error(res.error || 'No tracks found in YouTube Music playlist.');
        }
        const title = res.title || 'YouTube Music Playlist';
        set({
          playlistTitle: title,
          remoteData: {
            title,
            author: res.author || 'YouTube Music',
            artworkUrl: res.artworkUrl,
            tracks: res.tracks,
          },
        });
      } else if (activeTab === 'sc') {
        let res: any = null;
        if (window.electronAPI?.importRemotePlaylist) {
          res = await window.electronAPI.importRemotePlaylist('SC', clean);
        } else {
          const f = await fetch(`/api/music/import-remote?source=SC&url=${encodeURIComponent(clean)}`);
          if (!f.ok) {
            const ej = await f.json().catch(() => ({}));
            throw new Error(ej.error || 'Failed to inspect SoundCloud playlist.');
          }
          res = await f.json();
        }
        if (activeRunId !== runId) return;

        if (res.error || !res.tracks || res.tracks.length === 0) {
          throw new Error(res.error || 'No tracks found in SoundCloud playlist/set.');
        }
        const title = res.title || 'SoundCloud Playlist';
        set({
          playlistTitle: title,
          remoteData: {
            title,
            author: res.author || 'SoundCloud',
            artworkUrl: res.artworkUrl,
            tracks: res.tracks,
          },
        });
      } else if (activeTab === 'spotify') {
        let spDetails: any = null;
        if (window.electronAPI?.inspectSpotifyPlaylist) {
          spDetails = await window.electronAPI.inspectSpotifyPlaylist(clean);
        } else {
          const f = await fetch(`/api/spotify/inspect?url=${encodeURIComponent(clean)}`);
          if (!f.ok) {
            const ej = await f.json().catch(() => ({}));
            throw new Error(ej.error || 'Failed to inspect Spotify playlist.');
          }
          spDetails = await f.json();
        }
        if (activeRunId !== runId) return;

        if (!spDetails || !spDetails.tracks || spDetails.tracks.length === 0) {
          throw new Error('Spotify playlist contains no playable tracks or is private.');
        }
        set({
          spotifyData: spDetails,
          playlistTitle: spDetails.title || 'Spotify Playlist',
        });
      }
    } catch (err: any) {
      if (activeRunId !== runId) return;
      console.error('[ImportStore] Inspection error:', err);
      set({ error: err?.message || 'Failed to inspect playlist. Please verify the link.' });
    } finally {
      if (activeRunId === runId) {
        set({ isInspecting: false, spotifyStage: 'idle' });
      }
    }
  },

  startSpotifyMatchAndImport: async () => {
    const { spotifyData } = get();
    if (!spotifyData) return;

    const runId = ++activeRunId;
    clearTimersAndListeners();
    set({
      isMatching: true,
      spotifyStage: 'matching',
      playlistTitle: spotifyData.title || 'Spotify Playlist',
      error: '',
      closeWarning: '',
      success: false,
      successMessage: '',
      createdPlaylistId: null,
      importedCount: 0,
      matchProgress: {
        current: 0,
        total: spotifyData.tracks.length,
        matched: 0,
        skipped: 0,
        currentTrackTitle: 'Initializing YouTube Music matcher...',
      },
    });

    if (window.electronAPI?.onSpotifyImportProgress) {
      unsubscribeProgress = window.electronAPI.onSpotifyImportProgress((prog) => {
        if (activeRunId !== runId) return;
        set({ matchProgress: prog });
      });
    }

    try {
      let matchedTracks: Track[] = [];
      let totalSourceTracks = spotifyData.tracks.length;
      let skippedCount = 0;

      if (window.electronAPI?.importAndMatchSpotify) {
        const matchResult = await window.electronAPI.importAndMatchSpotify({
          tracks: spotifyData.tracks,
          playlistTitle: spotifyData.title,
        });
        if (Array.isArray(matchResult)) {
          matchedTracks = matchResult;
        } else if (matchResult) {
          matchedTracks = Array.isArray(matchResult.tracks) ? matchResult.tracks : [];
          totalSourceTracks =
            typeof matchResult.total === 'number' ? matchResult.total : spotifyData.tracks.length;
          skippedCount =
            typeof matchResult.skippedCount === 'number'
              ? matchResult.skippedCount
              : Math.max(0, totalSourceTracks - matchedTracks.length);
        }
      } else {
        const res = await fetch('/api/spotify/match', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tracks: spotifyData.tracks,
            playlistTitle: spotifyData.title,
          }),
        });
        if (!res.ok) {
          const ej = await res.json().catch(() => ({}));
          throw new Error(ej.error || 'Failed to match Spotify tracks.');
        }
        const matchResult = await res.json();
        if (Array.isArray(matchResult)) {
          matchedTracks = matchResult;
        } else if (matchResult) {
          matchedTracks = Array.isArray(matchResult.tracks) ? matchResult.tracks : [];
          totalSourceTracks =
            typeof matchResult.total === 'number' ? matchResult.total : spotifyData.tracks.length;
          skippedCount =
            typeof matchResult.skippedCount === 'number'
              ? matchResult.skippedCount
              : Math.max(0, totalSourceTracks - matchedTracks.length);
        }
      }

      if (activeRunId !== runId) return;

      const playableTracks = matchedTracks.filter((t) => Boolean(t?.sourceId));
      skippedCount = Math.max(skippedCount, totalSourceTracks - playableTracks.length);

      if (playableTracks.length === 0) {
        set({
          error: `Could not automatically match any playable tracks from "${spotifyData.title}" (${totalSourceTracks} skipped).`,
          isMatching: false,
          spotifyStage: 'idle',
          closeWarning: '',
        });
        return;
      }

      const prevProgress = get().matchProgress;
      set({
        spotifyStage: 'saving',
        matchProgress: {
          ...prevProgress,
          current: prevProgress.total || totalSourceTracks,
          matched: playableTracks.length,
          skipped: skippedCount,
          currentTrackTitle: 'Saving playlist & tracks to library...',
        },
      });

      const { playlist: savedPl, tracks: savedTracks } = await useLibraryStore
        .getState()
        .importMatchedPlaylistBatch(
          {
            title: spotifyData.title,
            creator: spotifyData.creator || 'Spotify',
            artworkUrl: spotifyData.artworkUrl,
            gradientFrom: '#059669',
            gradientTo: '#064E3B',
            iconName: 'sparkles',
          },
          playableTracks
        );

      if (activeRunId !== runId) return;

      const matchedCount = savedTracks.length;
      const summaryText =
        skippedCount > 0
          ? `Imported ${matchedCount} / ${totalSourceTracks} tracks (${skippedCount} not found)`
          : `All ${matchedCount} tracks matched and saved.`;

      set({
        spotifyStage: 'done',
        isMatching: false,
        closeWarning: '',
        createdPlaylistId: savedPl.id,
        importedCount: matchedCount,
        success: true,
        successMessage: summaryText,
      });

      if (skippedCount > 0) {
        useToastStore.getState().info('Spotify Import Complete', summaryText);
      } else {
        useToastStore.getState().success('Spotify Import Complete', summaryText);
      }

      if (!get().isMinimized && useLibraryStore.getState().isImportModalOpen) {
        autoCloseTimer = setTimeout(() => {
          if (activeRunId === runId && !get().isMinimized) {
            get().cancelOrDismissImport();
            useLibraryStore.getState().closeImportModal();
          }
        }, 1800);
      }
    } catch (err: any) {
      if (activeRunId !== runId) return;
      console.error('[ImportStore] Spotify match error:', err);
      set({
        error: err?.message || 'Failed to match Spotify tracks on YouTube Music.',
        isMatching: false,
        spotifyStage: 'idle',
        closeWarning: '',
      });
    } finally {
      if (activeRunId === runId && unsubscribeProgress) {
        unsubscribeProgress();
        unsubscribeProgress = null;
      }
    }
  },

  startDirectImport: async () => {
    const { activeTab, otofyData, remoteData } = get();
    const runId = ++activeRunId;
    clearTimersAndListeners();

    set({
      isImporting: true,
      error: '',
      closeWarning: '',
      success: false,
      successMessage: '',
      createdPlaylistId: null,
      importedCount: 0,
    });

    try {
      if (activeTab === 'otofy' && otofyData) {
        const uniqueOtofyTracks = filterUniqueTracks(otofyData.tracks);
        const total = uniqueOtofyTracks.length;
        const nowIso = new Date().toISOString();
        const batchId = Date.now();

        set({
          playlistTitle: otofyData.title,
          directImportProgress: {
            current: 0,
            total,
            currentTrackTitle: 'Saving to library...',
          },
        });

        const preparedTracks: Track[] = uniqueOtofyTracks.map((item, i) => {
          const durSec = item.durationSec || 180;
          const mins = Math.floor(durSec / 60);
          const secs = Math.floor(durSec % 60);
          const durationStr = `${mins}:${secs.toString().padStart(2, '0')}`;
          return {
            id: `imp-${batchId}-${i}-${item.sourceId || Math.random().toString(36).slice(2, 7)}`,
            number: i + 1,
            title: item.title,
            artist: item.artist,
            album: otofyData.title,
            duration: durationStr,
            durationSec: durSec,
            dateAdded: nowIso,
            source: item.source,
            sourceLabel: item.source === 'YT' ? 'YouTube Music' : 'SoundCloud',
            sourceId: item.sourceId,
            iconName: 'music',
            gradientFrom: '#1E293B',
            gradientTo: '#142347',
            isLiked: false,
            artworkUrl:
              item.source === 'YT' && item.sourceId
                ? `https://i.ytimg.com/vi/${item.sourceId}/hqdefault.jpg`
                : undefined,
          };
        });

        const { playlist: createdPl, tracks: savedTracks } = await useLibraryStore
          .getState()
          .importMatchedPlaylistBatch(
            {
              title: otofyData.title,
              creator: otofyData.creator || 'Otofy User',
              gradientFrom: '#1E293B',
              gradientTo: '#142347',
              iconName: 'disc',
            },
            preparedTracks
          );

        if (activeRunId !== runId) return;
        set({
          directImportProgress: {
            current: savedTracks.length,
            total: savedTracks.length,
            currentTrackTitle: 'Saved to library!',
          },
          createdPlaylistId: createdPl.id,
          importedCount: savedTracks.length,
          success: true,
          successMessage: `Imported ${savedTracks.length} tracks successfully!`,
        });

        if (!get().isMinimized && useLibraryStore.getState().isImportModalOpen) {
          autoCloseTimer = setTimeout(() => {
            if (activeRunId === runId && !get().isMinimized) {
              get().cancelOrDismissImport();
              useLibraryStore.getState().closeImportModal();
            }
          }, 1600);
        }
      } else if ((activeTab === 'yt' || activeTab === 'sc') && remoteData) {
        const uniqueRemoteTracks = filterUniqueTracks<Track>(remoteData.tracks);
        const total = uniqueRemoteTracks.length;
        const nowIso = new Date().toISOString();
        const batchId = Date.now();

        set({
          playlistTitle: remoteData.title,
          directImportProgress: {
            current: 0,
            total,
            currentTrackTitle: 'Saving to library...',
          },
        });

        const preparedTracks: Track[] = uniqueRemoteTracks.map((t, i) => ({
          ...t,
          id: t.id || `imp-${batchId}-${i}`,
          number: i + 1,
          album: remoteData.title,
          dateAdded: nowIso,
          iconName: 'music',
          gradientFrom: '#1E293B',
          gradientTo: '#142347',
          artworkUrl: t.artworkUrl || remoteData.artworkUrl,
        }));

        const { playlist: createdPl, tracks: savedTracks } = await useLibraryStore
          .getState()
          .importMatchedPlaylistBatch(
            {
              title: remoteData.title,
              creator: remoteData.author || (activeTab === 'yt' ? 'YouTube Music' : 'SoundCloud'),
              artworkUrl: remoteData.artworkUrl,
              gradientFrom: activeTab === 'yt' ? '#DC2626' : '#EA580C',
              gradientTo: '#142347',
              iconName: activeTab === 'yt' ? 'music' : 'waves',
            },
            preparedTracks
          );

        if (activeRunId !== runId) return;
        set({
          directImportProgress: {
            current: savedTracks.length,
            total: savedTracks.length,
            currentTrackTitle: 'Saved to library!',
          },
          createdPlaylistId: createdPl.id,
          importedCount: savedTracks.length,
          success: true,
          successMessage: `Imported ${savedTracks.length} tracks successfully!`,
        });

        if (!get().isMinimized && useLibraryStore.getState().isImportModalOpen) {
          autoCloseTimer = setTimeout(() => {
            if (activeRunId === runId && !get().isMinimized) {
              get().cancelOrDismissImport();
              useLibraryStore.getState().closeImportModal();
            }
          }, 1600);
        }
      }
    } catch (err: any) {
      if (activeRunId !== runId) return;
      console.error('[ImportStore] Import error:', err);
      set({ error: err?.message || 'An error occurred during import.' });
    } finally {
      if (activeRunId === runId) {
        set({ isImporting: false, closeWarning: '' });
      }
    }
  },

  startOtoImport: async () => {
    const { otoData, otoFileName } = get();
    if (!otoData) return;

    const runId = ++activeRunId;
    clearTimersAndListeners();

    set({
      isImporting: true,
      playlistTitle: otoFileName || 'Otofy-Export.oto',
      error: '',
      closeWarning: '',
      success: false,
      successMessage: '',
      createdPlaylistId: null,
      importedCount: 0,
    });

    try {
      const summary = await importOtofyBackup(otoData, (p) => {
        if (activeRunId !== runId) return;
        set({ otoProgress: p });
      });

      if (activeRunId !== runId) return;

      const msg = `Restored ${summary.playlistsCount} playlists and ${summary.likedTracksCount} liked tracks!`;
      set({
        success: true,
        importedCount: summary.likedTracksCount,
        successMessage: msg,
      });

      useToastStore
        .getState()
        .success(
          'Otofy Import Complete',
          `Restored ${summary.playlistsCount} playlists and ${summary.likedTracksCount} liked tracks`
        );

      if (!get().isMinimized && useLibraryStore.getState().isImportModalOpen) {
        autoCloseTimer = setTimeout(() => {
          if (activeRunId === runId && !get().isMinimized) {
            get().cancelOrDismissImport();
            useLibraryStore.getState().closeImportModal();
          }
        }, 1500);
      }
    } catch (err: any) {
      if (activeRunId !== runId) return;
      console.error('Failed to import .oto file:', err);
      set({ error: err?.message || 'Failed to import .oto file.' });
    } finally {
      if (activeRunId === runId) {
        set({ isImporting: false, closeWarning: '' });
      }
    }
  },

  minimizeToBackground: () => {
    clearTimersAndListeners();
    set({ isMinimized: true, closeWarning: '' });
    useLibraryStore.getState().closeImportModal();
  },

  expandFromBackground: () => {
    set({ isMinimized: false });
    useLibraryStore.getState().openImportModal();
  },

  cancelOrDismissImport: () => {
    activeRunId += 1;
    clearTimersAndListeners();
    set({
      inputValue: '',
      error: '',
      closeWarning: '',
      success: false,
      successMessage: '',
      createdPlaylistId: null,
      importedCount: 0,
      playlistTitle: '',
      isMinimized: false,
      otofyData: null,
      remoteData: null,
      spotifyData: null,
      otoData: null,
      otoFileName: '',
      otoProgress: INITIAL_OTO_PROGRESS,
      isInspecting: false,
      isMatching: false,
      spotifyStage: 'idle',
      isImporting: false,
      directImportProgress: INITIAL_DIRECT_PROGRESS,
      matchProgress: INITIAL_MATCH_PROGRESS,
    });
  },

  openCreatedPlaylist: async () => {
    const targetId = get().createdPlaylistId;
    get().cancelOrDismissImport();
    useLibraryStore.getState().closeImportModal();
    if (targetId) {
      await useLibraryStore.getState().selectPlaylist(targetId);
    }
  },
}));
