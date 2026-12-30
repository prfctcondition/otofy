import React, { useState, useEffect, useRef } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Shuffle,
  Repeat,
  Repeat1,
  Volume2,
  VolumeX,
  Volume1,
  Heart,
  Mic2,
  ListMusic,
  Maximize2,
  Minimize2,
  SlidersHorizontal,
  PanelRight,
  Loader2,
  AlertCircle,
  Download,
  Check,
} from 'lucide-react';
import { PlaceholderArtwork } from './PlaceholderArtwork';
import { CoverLightboxModal } from './CoverLightboxModal';
import { CoverContextMenu } from './CoverContextMenu';
import { ArtistLinks } from './ArtistLinks';
import { useShallow } from 'zustand/react/shallow';
import { PlaybackProgressBar } from './PlaybackProgressBar';
import { usePlayerStore } from '../store/playerStore';
import { useLibraryStore } from '../store/libraryStore';
import { useEqStore } from '../store/eqStore';
import { useDownloadStore, IDLE_DOWNLOAD } from '../store/downloadStore';
import { useContextMenuStore } from '../store/contextMenuStore';
import { useCloudAccountStore } from '../store/cloudAccountStore';
import { ListenTogetherBarWidget } from './ListenTogetherBarWidget';
import { ConnectDevicesButton } from './ConnectDevicesButton';
import { useConnectStore } from '../store/connectStore';
import { useTranslation } from '../i18n';

interface DockPlayerBarProps {
  onSelectArtist?: (artist: string, source?: 'YT' | 'SC', browseId?: string) => void;
}

export const DockPlayerBar: React.FC<DockPlayerBarProps> = ({ onSelectArtist }) => {
  const { t } = useTranslation();
  const {
    activeTrack,
    isPlaying,
    isBuffering,
    playbackError,
    volume,
    isMuted,
    isShuffle,
    repeatMode,
    togglePlay,
    nextTrack,
    prevTrack,
    setVolume,
    toggleMute,
    toggleShuffle,
    cycleRepeat,
  } = usePlayerStore(
    useShallow((s) => ({
      activeTrack: s.activeTrack,
      isPlaying: s.isPlaying,
      isBuffering: s.isBuffering,
      playbackError: s.playbackError,
      volume: s.volume,
      isMuted: s.isMuted,
      isShuffle: s.isShuffle,
      repeatMode: s.repeatMode,
      togglePlay: s.togglePlay,
      nextTrack: s.nextTrack,
      prevTrack: s.prevTrack,
      setVolume: s.setVolume,
      toggleMute: s.toggleMute,
      toggleShuffle: s.toggleShuffle,
      cycleRepeat: s.cycleRepeat,
    }))
  );

  const {
    toggleLike,
    toggleEqModal,
    toggleLyricsModal,
    isLyricsModalOpen,
    isQueueOpen,
    toggleQueue,
    isRightPanelOpen,
    toggleRightPanel,
    isFullscreenLyrics,
    toggleFullscreenLyrics,
  } = useLibraryStore(
    useShallow((s) => ({
      toggleLike: s.toggleLike,
      toggleEqModal: s.toggleEqModal,
      toggleLyricsModal: s.toggleLyricsModal,
      isLyricsModalOpen: s.isLyricsModalOpen,
      isQueueOpen: s.isQueueOpen,
      toggleQueue: s.toggleQueue,
      isRightPanelOpen: s.isRightPanelOpen,
      toggleRightPanel: s.toggleRightPanel,
      isFullscreenLyrics: s.isFullscreenLyrics,
      toggleFullscreenLyrics: s.toggleFullscreenLyrics,
    }))
  );

  const [isDraggingVolume, setIsDraggingVolume] = useState(false);
  const [isCoverPreviewOpen, setIsCoverPreviewOpen] = useState(false);
  const [coverMenu, setCoverMenu] = useState<{ open: boolean; x: number; y: number }>({
    open: false,
    x: 0,
    y: 0,
  });
  const volumeSliderRef = useRef<HTMLDivElement>(null);

  const dlStatus = useDownloadStore((s) =>
    activeTrack ? s.downloads[activeTrack.id] || IDLE_DOWNLOAD : IDLE_DOWNLOAD
  );
  const startDownload = useDownloadStore((s) => s.startDownload);
  const openDownloadedFile = useDownloadStore((s) => s.openDownloadedFile);
  const checkStatus = useDownloadStore((s) => s.checkStatus);
  const isLtGuest = useCloudAccountStore((s) => s.ltRole === 'guest');
  const connectSnapshot = useConnectStore((s) => s.snapshot);
  const sendConnectCommand = useConnectStore((s) => s.sendCommand);

  const remoteDevice =
    connectSnapshot && connectSnapshot.activeDeviceId !== connectSnapshot.localDeviceId
      ? connectSnapshot.devices.find((d) => d.deviceId === connectSnapshot.activeDeviceId) || null
      : null;
  const remoteState = remoteDevice?.state || null;
  const isRemoteActive = Boolean(remoteDevice);

  const displayTrack = isRemoteActive && remoteState?.track
    ? {
        id: remoteState.track.id,
        number: 1,
        title: remoteState.track.title,
        artist: remoteState.track.artist,
        artists: remoteState.track.artists,
        album: remoteState.track.album || '',
        duration: '',
        durationSec: remoteState.track.durationSec || 0,
        dateAdded: '',
        source: remoteState.track.source === 'SC' ? ('SC' as const) : ('YT' as const),
        sourceLabel: remoteState.track.source === 'SC' ? 'SoundCloud' : 'YouTube Music',
        iconName: 'music',
        gradientFrom: '#142347',
        gradientTo: '#020617',
        isLiked: false,
        artworkUrl: remoteState.track.artworkUrl,
        sourceId: remoteState.track.sourceId,
      }
    : activeTrack;

  const displayIsPlaying = isRemoteActive ? Boolean(remoteState?.isPlaying) : isPlaying;
  const displayIsBuffering = isRemoteActive ? false : isBuffering;
  const displayIsShuffle = isRemoteActive ? Boolean(remoteState?.isShuffle) : isShuffle;
  const displayRepeatMode = isRemoteActive ? (remoteState?.repeatMode || 'off') : repeatMode;

  const handleTogglePlay = () => {
    if (isRemoteActive) {
      void sendConnectCommand({ action: 'toggle' });
    } else {
      void togglePlay();
    }
  };
  const handleNextTrack = () => {
    if (isRemoteActive) {
      void sendConnectCommand({ action: 'next' });
    } else {
      void nextTrack();
    }
  };
  const handlePrevTrack = () => {
    if (isRemoteActive) {
      void sendConnectCommand({ action: 'prev' });
    } else {
      void prevTrack();
    }
  };
  const handleToggleShuffle = () => {
    if (isRemoteActive) {
      void sendConnectCommand({ action: 'shuffle', enabled: !displayIsShuffle });
    } else {
      toggleShuffle();
    }
  };
  const handleCycleRepeat = () => {
    if (isRemoteActive) {
      const nextMode = displayRepeatMode === 'off' ? 'all' : displayRepeatMode === 'all' ? 'one' : 'off';
      void sendConnectCommand({ action: 'repeat', mode: nextMode });
    } else {
      cycleRepeat();
    }
  };

  useEffect(() => {
    if (activeTrack) {
      checkStatus([activeTrack]);
    }
  }, [activeTrack?.id, checkStatus]);

  if (!displayTrack) {
    return (
      <footer
        id="dock-player-bar"
        className="h-[84px] w-full shrink-0 px-6 flex items-center justify-between gap-4 select-none liquid-glass-panel rounded-2xl relative z-40"
      >
        <div className="flex items-center gap-3.5">
          <div className="w-13 h-13 rounded-xl bg-white/50 dark:bg-white/10 border border-white/80 dark:border-white/10 flex items-center justify-center text-[#142347] dark:text-white shadow-xs">
            <Mic2 size={22} className="opacity-75" />
          </div>
          <div className="flex flex-col">
            <span className="text-sm font-bold text-[#142347] dark:text-white">Otofy</span>
            <span className="text-xs text-[#64748B] dark:text-white/70">Choose a song or daily mix to begin listening</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <ListenTogetherBarWidget />
          <ConnectDevicesButton />
          <button
            onClick={toggleEqModal}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/50 dark:bg-white/10 hover:bg-white dark:hover:bg-white/20 text-xs font-semibold text-[#334155] dark:text-white border border-white/80 dark:border-white/15 transition-all shadow-xs cursor-pointer"
            title="Equalizer"
          >
            <SlidersHorizontal size={15} className="text-[#142347] dark:text-white" />
            <span>Equalizer</span>
          </button>
        </div>
      </footer>
    );
  }

  const isLiked = (!isRemoteActive && activeTrack?.isLiked) || false;

  const updateVolumeFromPointer = (clientX: number) => {
    if (!volumeSliderRef.current) return;
    const rect = volumeSliderRef.current.getBoundingClientRect();
    const rawX = clientX - rect.left;
    const percentage = Math.min(Math.max(rawX / rect.width, 0), 1);
    setVolume(percentage);
  };

  const handleVolumePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingVolume(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    updateVolumeFromPointer(e.clientX);
  };

  const handleVolumePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingVolume) return;
    updateVolumeFromPointer(e.clientX);
  };

  const handleVolumePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    setIsDraggingVolume(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
  };

  return (
    <footer
      id="dock-player-bar"
      className="h-[84px] w-full shrink-0 px-3 sm:px-5 grid grid-cols-[minmax(140px,1fr)_minmax(210px,min(440px,36vw))_minmax(max-content,1fr)] items-center gap-2 sm:gap-3 select-none liquid-glass-panel rounded-2xl relative z-40"
    >
      <div
        onContextMenu={(e) => {
          if (isRemoteActive || !activeTrack) return;
          e.preventDefault();
          useContextMenuStore.getState().openTrackMenu(activeTrack, e.clientX, e.clientY);
        }}
        className="flex items-center gap-2 sm:gap-3 min-w-0 w-full max-w-[340px] overflow-hidden cursor-context-menu"
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (displayTrack.artworkUrl) {
              setIsCoverPreviewOpen(true);
            }
          }}
          onContextMenu={(e) => {
            if (!displayTrack.artworkUrl) return;
            e.preventDefault();
            e.stopPropagation();
            setCoverMenu({ open: true, x: e.clientX, y: e.clientY });
          }}
          title={displayTrack.artworkUrl ? displayTrack.title : undefined}
          className={`relative group shrink-0 rounded-lg p-0.5 bg-white/70 dark:bg-white/10 border border-white dark:border-white/10 shadow-sm transition-transform ${
            displayTrack.artworkUrl ? 'cursor-pointer hover:scale-[1.04] active:scale-95' : 'cursor-default'
          }`}
        >
          <PlaceholderArtwork
            icon={displayTrack.iconName}
            imageUrl={displayTrack.artworkUrl}
            source={displayTrack.source}
            sourceId={displayTrack.sourceId}
            gradientFrom={displayTrack.gradientFrom}
            gradientTo={displayTrack.gradientTo}
            size={52}
            rounded="rounded-md"
          />
        </button>

        <div className="flex-1 min-w-0 pr-1 overflow-hidden flex flex-col justify-center">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className="text-sm font-semibold text-[#142347] dark:text-white truncate hover:underline cursor-pointer"
              title={displayTrack.title}
            >
              {displayTrack.title}
            </span>
            {isRemoteActive && remoteDevice && (
              <span className="shrink-0 px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold truncate max-w-[110px]">
                {remoteDevice.name}
              </span>
            )}
            {!isRemoteActive && playbackError && (
              <span title={`Error: ${playbackError}`} className="shrink-0 text-rose-500">
                <AlertCircle size={14} />
              </span>
            )}
          </div>
          <ArtistLinks
            artist={displayTrack.artist}
            artists={displayTrack.artists}
            source={displayTrack.source === 'SC' ? 'SC' : 'YT'}
            browseId={!isRemoteActive ? activeTrack?.artistBrowseId : undefined}
            artistBrowseIds={!isRemoteActive ? activeTrack?.artistBrowseIds : undefined}
            onSelectArtist={onSelectArtist}
            className="text-xs text-[#64748B] dark:text-white/80 truncate mt-0.5 inline-block max-w-[200px] sm:max-w-[280px]"
            artistClassName="cursor-pointer hover:underline hover:text-[#142347] dark:hover:text-white transition-colors"
          />
        </div>

        <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
          {!isRemoteActive && activeTrack && (
            <button
              id="player-like-btn"
              onClick={() => toggleLike(activeTrack.id, activeTrack)}
              className={`p-1.5 rounded-full transition-all active:scale-125 shrink-0 ${
                isLiked
                  ? 'text-rose-500 hover:text-rose-600'
                  : 'text-[#64748B] dark:text-white/70 hover:text-[#142347] dark:hover:text-white'
              }`}
              title={isLiked ? t.player.unlike : t.player.like}
            >
              <Heart size={18} fill={isLiked ? 'currentColor' : 'none'} />
            </button>
          )}

          {/* Background download button */}
          {!isRemoteActive && activeTrack && (dlStatus.status === 'downloading' ? (
            <div
              className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/[0.06] dark:bg-white/[0.12] text-[11px] font-semibold text-[#142347] dark:text-white shrink-0"
              title={`Downloading... ${Math.round(dlStatus.progress)}%`}
            >
              <Loader2 size={13} className="animate-spin shrink-0" />
              <span className="tabular-nums">{Math.round(dlStatus.progress)}%</span>
            </div>
          ) : dlStatus.status === 'completed' ? (
            <button
              id="player-download-btn"
              onClick={() => openDownloadedFile(activeTrack)}
              className="p-1.5 rounded-full text-[#142347] dark:text-white hover:opacity-80 transition-all active:scale-125 shrink-0"
              title={t.player.downloaded}
            >
              <Check size={18} strokeWidth={2.5} />
            </button>
          ) : (
            <button
              id="player-download-btn"
              onClick={() => startDownload(activeTrack)}
              className={`p-1.5 rounded-full transition-all active:scale-125 shrink-0 ${
                dlStatus.status === 'error'
                  ? 'text-rose-500 hover:text-rose-400'
                  : 'text-[#64748B] dark:text-white/70 hover:text-[#142347] dark:hover:text-white'
              }`}
              title={dlStatus.status === 'error' ? `Download error: ${dlStatus.error}. Click to retry` : t.player.downloadMp3}
            >
              <Download size={18} />
            </button>
          ))}
        </div>
      </div>

      {/* Center playback controls - strictly centered */}
      <div className="justify-self-center w-full max-w-md lg:max-w-xl flex flex-col items-center gap-1 sm:gap-1.5 px-2 min-w-0">
        <div className="flex items-center gap-3 sm:gap-5 shrink-0">
          <button
            id="player-shuffle-btn"
            onClick={isLtGuest ? undefined : handleToggleShuffle}
            disabled={isLtGuest}
            aria-disabled={isLtGuest}
            className={`relative flex flex-col items-center justify-center p-1 rounded-md transition-all outline-none focus:outline-none focus-visible:outline-none ${
              isLtGuest
                ? 'text-[#94A3B8]/50 dark:text-white/25 cursor-not-allowed'
                : displayIsShuffle
                ? 'text-[#142347] [filter:drop-shadow(0_1px_3px_rgba(20, 35, 71,0.3))] dark:text-white dark:[filter:drop-shadow(0_0_8px_rgba(255,255,255,0.95))_drop-shadow(0_0_14px_rgba(255,255,255,0.6))] font-bold cursor-pointer'
                : 'text-[#94A3B8] hover:text-[#142347] dark:text-white/40 dark:hover:text-white/80 cursor-pointer'
            }`}
            title={isLtGuest ? t.player.ltGuestLocked : displayIsShuffle ? t.player.shuffleOn : t.player.shuffleOff}
          >
            <Shuffle size={16} />
            {displayIsShuffle && !isLtGuest && (
              <span className="absolute -bottom-1 w-1 h-1 rounded-full bg-[#142347] dark:bg-white dark:shadow-[0_0_8px_#ffffff]" />
            )}
          </button>

          <button
            id="player-prev-btn"
            onClick={isLtGuest ? undefined : handlePrevTrack}
            disabled={isLtGuest}
            aria-disabled={isLtGuest}
            className={`transition-all outline-none focus:outline-none focus-visible:outline-none ${
              isLtGuest
                ? 'text-[#94A3B8]/55 dark:text-white/25 cursor-not-allowed'
                : 'text-[#142347] dark:text-white hover:opacity-75 active:scale-95 cursor-pointer'
            }`}
            title={isLtGuest ? t.player.ltGuestLocked : t.player.previous}
          >
            <SkipBack size={20} fill="currentColor" />
          </button>

          <button
            id="player-play-toggle-btn"
            onClick={isLtGuest ? undefined : handleTogglePlay}
            disabled={displayIsBuffering || isLtGuest}
            aria-disabled={isLtGuest}
            className={`w-10 h-10 rounded-full flex items-center justify-center border-0 shadow-none transition-all outline-none focus:outline-none focus-visible:outline-none ${
              isLtGuest
                ? 'bg-[#94A3B8]/35 text-[#475569]/70 dark:bg-white/15 dark:text-white/40 cursor-not-allowed'
                : 'bg-[#142347] text-white hover:bg-[#101b38] dark:bg-white dark:text-black dark:hover:bg-white/90 hover:scale-105 active:scale-95 disabled:opacity-90 cursor-pointer'
            }`}
            title={
              isLtGuest
                ? t.player.ltGuestLocked
                : displayIsBuffering
                ? t.player.loadingAudio
                : displayIsPlaying
                ? t.player.pause
                : t.player.play
            }
          >
            {displayIsBuffering ? (
              <Loader2 size={18} className="animate-spin text-current" />
            ) : displayIsPlaying ? (
              <Pause size={18} fill="currentColor" className="text-current" />
            ) : (
              <Play size={18} fill="currentColor" className="ml-0.5 text-current" />
            )}
          </button>

          <button
            id="player-next-btn"
            onClick={isLtGuest ? undefined : handleNextTrack}
            disabled={isLtGuest}
            aria-disabled={isLtGuest}
            className={`transition-all outline-none focus:outline-none focus-visible:outline-none ${
              isLtGuest
                ? 'text-[#94A3B8]/55 dark:text-white/25 cursor-not-allowed'
                : 'text-[#142347] dark:text-white hover:opacity-75 active:scale-95 cursor-pointer'
            }`}
            title={isLtGuest ? t.player.ltGuestLocked : t.player.next}
          >
            <SkipForward size={20} fill="currentColor" />
          </button>

          <button
            id="player-repeat-btn"
            onClick={isLtGuest ? undefined : handleCycleRepeat}
            disabled={isLtGuest}
            aria-disabled={isLtGuest}
            className={`relative flex flex-col items-center justify-center p-1 rounded-md transition-all outline-none focus:outline-none focus-visible:outline-none ${
              isLtGuest
                ? 'text-[#94A3B8]/50 dark:text-white/25 cursor-not-allowed'
                : displayRepeatMode !== 'off'
                ? 'text-[#142347] [filter:drop-shadow(0_1px_3px_rgba(20, 35, 71,0.3))] dark:text-white dark:[filter:drop-shadow(0_0_8px_rgba(255,255,255,0.95))_drop-shadow(0_0_14px_rgba(255,255,255,0.6))] font-bold cursor-pointer'
                : 'text-[#94A3B8] hover:text-[#142347] dark:text-white/40 dark:hover:text-white/80 cursor-pointer'
            }`}
            title={
              isLtGuest
                ? t.player.ltGuestLocked
                : displayRepeatMode === 'off'
                ? t.player.repeatOff
                : displayRepeatMode === 'all'
                ? t.player.repeatAll
                : t.player.repeatOne
            }
          >
            {displayRepeatMode === 'one' ? <Repeat1 size={16} /> : <Repeat size={16} />}
            {displayRepeatMode !== 'off' && !isLtGuest && (
              <span className="absolute -bottom-1 w-1 h-1 rounded-full bg-[#142347] dark:bg-white dark:shadow-[0_0_8px_#ffffff]" />
            )}
          </button>
        </div>

        <PlaybackProgressBar variant="dock" />
      </div>

      {/* Right side controls */}
      <div className="flex items-center justify-end gap-0.5 sm:gap-1 lg:gap-1.5 text-[#64748B] dark:text-white/70 shrink-0 justify-self-end">
        <ListenTogetherBarWidget />
        <ConnectDevicesButton />
        <button
          id="player-lyrics-btn"
          onClick={toggleLyricsModal}
          className={`p-1.5 rounded-full hover:text-[#142347] dark:hover:text-white hover:bg-white/60 dark:hover:bg-white/10 transition-colors shrink-0 ${
            isLyricsModalOpen ? 'text-[#142347] dark:text-white bg-black/[0.08] dark:bg-white/[0.18] font-bold shadow-xs' : ''
          }`}
          title={t.player.lyrics}
        >
          <Mic2 size={16} />
        </button>

        <button
          id="player-eq-btn"
          onClick={toggleEqModal}
          className="p-1.5 rounded-full hover:text-[#142347] dark:hover:text-white hover:bg-white/60 dark:hover:bg-white/10 transition-colors shrink-0"
          title={t.player.equalizer}
        >
          <SlidersHorizontal size={16} />
        </button>

        <button
          id="player-queue-btn"
          onClick={toggleQueue}
          className={`p-1.5 rounded-full hover:text-[#142347] dark:hover:text-white hover:bg-white/60 dark:hover:bg-white/10 transition-colors shrink-0 ${
            isQueueOpen ? 'text-[#142347] dark:text-white bg-black/[0.08] dark:bg-white/[0.18] font-bold shadow-xs' : ''
          }`}
          title={t.player.queue}
        >
          <ListMusic size={17} />
        </button>

        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          <button
            id="player-mute-btn"
            onClick={toggleMute}
            className="hover:text-[#142347] dark:hover:text-white transition-colors p-1"
            title={isMuted ? t.player.unmute : t.player.mute}
          >
            {isMuted || volume === 0 ? (
              <VolumeX size={17} />
            ) : volume < 0.5 ? (
              <Volume1 size={17} />
            ) : (
              <Volume2 size={17} />
            )}
          </button>

          <div
            ref={volumeSliderRef}
            onPointerDown={handleVolumePointerDown}
            onPointerMove={handleVolumePointerMove}
            onPointerUp={handleVolumePointerUp}
            onPointerCancel={handleVolumePointerUp}
            className="relative w-12 md:w-20 lg:w-24 flex items-center group h-6 cursor-pointer shrink-0 touch-none select-none"
            title={`Volume: ${Math.round((isMuted ? 0 : volume) * 100)}%`}
          >
            <div className="w-full h-1.5 group-hover:h-2 bg-black/[0.08] dark:bg-white/[0.12] rounded-full overflow-hidden transition-all duration-200 shadow-[inset_0_1px_1.5px_rgba(0,0,0,0.06)]">
              <div
                className="h-full bg-[#142347] dark:bg-white rounded-full transition-colors"
                style={{ width: `${isMuted ? 0 : volume * 100}%` }}
              />
            </div>
            <div
              className={`absolute top-1/2 w-3 h-3 bg-white rounded-full border border-black/20 dark:border-black/40 shadow-[0_1px_4px_rgba(0,0,0,0.3)] pointer-events-none transition-opacity duration-150 ${
                isDraggingVolume ? 'opacity-100 scale-110' : 'opacity-0 group-hover:opacity-100'
              }`}
              style={{
                left: `${isMuted ? 0 : volume * 100}%`,
                transform: 'translate(-50%, -50%)',
              }}
            />
          </div>
        </div>

        <button
          id="player-fullscreen-btn"
          onClick={toggleFullscreenLyrics}
          className={`p-1.5 rounded-full transition-all ml-1 ${
            isFullscreenLyrics
              ? 'text-[#142347] dark:text-white bg-black/[0.08] dark:bg-white/[0.18] font-bold shadow-xs'
              : 'hover:text-[#142347] dark:hover:text-white hover:bg-white/60 dark:hover:bg-white/10'
          }`}
          title={isFullscreenLyrics ? t.player.exitFullscreen : t.player.fullscreen}
        >
          {isFullscreenLyrics ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
        <CoverLightboxModal
          isOpen={isCoverPreviewOpen}
          imageUrl={activeTrack.artworkUrl}
          title={activeTrack.title}
          subtitle={activeTrack.artist}
          onClose={() => setIsCoverPreviewOpen(false)}
        />
        <CoverContextMenu
          isOpen={coverMenu.open}
          x={coverMenu.x}
          y={coverMenu.y}
          imageUrl={activeTrack.artworkUrl}
          suggestedName={`${activeTrack.artist} - ${activeTrack.title}`}
          onClose={() => setCoverMenu((prev) => ({ ...prev, open: false }))}
        />
      </div>
    </footer>
  );
};
