import { LiquidWordLine } from './LiquidWordLine';
import React, { useEffect, useState, useRef } from 'react';
import { Mic2, X, Music, Search, Sparkles, RefreshCw, Check, RotateCcw } from 'lucide-react';
import { usePlayerStore } from '../store/playerStore';
import { useCloudAccountStore } from '../store/cloudAccountStore';
import { useTranslation } from '../i18n';
import { useToastStore } from '../store/toastStore';
import { useLyricsSync, useLyricsAutoScroll } from '../hooks/useLyricsSync';
import {
  getTrackLyrics,
  parseLrc,
  searchLyricsCandidates,
  saveCustomLyrics,
  removeCustomLyrics,
  type LyricsResult,
  type LrcLine,
} from '../services/lyricsService';
import { PlaceholderArtwork } from './PlaceholderArtwork';

interface LyricsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface ModalLyricRowProps {
  line: LrcLine;
  isActive: boolean;
  isPast: boolean;
  isPlaying: boolean;
  hasWordSync: boolean;
  themeMode: 'dark' | 'light';
  activeLineRef: React.RefObject<HTMLDivElement | null>;
  onSeek?: (time: number) => void;
  lockedTitle?: string;
}

const ModalLyricRow = React.memo<ModalLyricRowProps>(
  ({ line, isActive, isPast, isPlaying, hasWordSync, themeMode, activeLineRef, onSeek, lockedTitle }) => (
    <div
      ref={isActive ? activeLineRef : undefined}
      onClick={onSeek ? () => onSeek(line.time) : undefined}
      title={onSeek ? undefined : lockedTitle}
      style={{ contentVisibility: 'auto', containIntrinsicSize: '0 48px' }}
      className={`${onSeek ? 'cursor-pointer' : 'cursor-default'} transition-[background-color,border-color,opacity] duration-200 rounded-xl px-4 py-2 text-base font-bold ${
        isActive
          ? 'bg-black/[0.08] dark:bg-white/[0.14] border-l-4 border-[#142347] dark:border-white text-[#142347] dark:text-white shadow-xs'
          : isPast
          ? `text-[#64748B] dark:text-white/60 ${onSeek ? 'hover:text-[#142347] dark:hover:text-white hover:bg-slate-100/60 dark:hover:bg-white/[0.06]' : ''}`
          : `text-[#94A3B8] dark:text-white/40 ${onSeek ? 'hover:text-[#142347] dark:hover:text-white hover:bg-slate-100/60 dark:hover:bg-white/[0.06]' : ''}`
      }`}
    >
      <LiquidWordLine
        line={line}
        isActive={isActive}
        isPlaying={isPlaying}
        themeMode={themeMode}
        hasWordSync={hasWordSync}
        onSeekWord={onSeek}
      />
    </div>
  )
);

ModalLyricRow.displayName = 'ModalLyricRow';

export const LyricsModal: React.FC<LyricsModalProps> = ({ isOpen, onClose }) => {
  const { t } = useTranslation();
  const isLtGuest = useCloudAccountStore((s) => s.ltRole === 'guest');
  const activeTrack = usePlayerStore((s) => s.activeTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const seek = usePlayerStore((s) => s.seek);

  const [lyricsData, setLyricsData] = useState<LyricsResult | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [customSearch, setCustomSearch] = useState<string>('');

  const activeLineRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const activeLineIndex = useLyricsSync({
    enabled: Boolean(isOpen && lyricsData?.parsedLines && lyricsData.parsedLines.length > 0),
    lines: lyricsData?.parsedLines,
    isPlaying,
    trackKey: activeTrack?.id,
  });

  const { resumeAutoScroll } = useLyricsAutoScroll({
    containerRef: scrollContainerRef,
    activeLineRef,
    activeLineIndex,
    enabled: Boolean(isOpen && lyricsData?.parsedLines && lyricsData.parsedLines.length > 0),
  });

  const handleLyricLineClick = React.useCallback(
    (time: number) => {
      if (isLtGuest) return;
      resumeAutoScroll();
      seek(time);
    },
    [isLtGuest, resumeAutoScroll, seek]
  );

  // Fetch lyrics when active track changes or modal opens
  useEffect(() => {
    if (!isOpen || !activeTrack) return;

    let isMounted = true;
    setIsLoading(true);
    setLyricsData(null);

    const effectiveDuration =
      usePlayerStore.getState().duration > 0
        ? usePlayerStore.getState().duration
        : activeTrack.durationSec;

    getTrackLyrics(
      activeTrack.title,
      activeTrack.artist,
      effectiveDuration,
      activeTrack.sourceId || activeTrack.id,
      activeTrack.id
    ).then((data) => {
      if (!isMounted) return;
      setLyricsData(data);
      setIsLoading(false);
    });

    return () => {
      isMounted = false;
    };
  }, [isOpen, activeTrack?.id]);

  const handleManualSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!customSearch.trim()) return;

    setIsLoading(true);
    try {
      const effectiveDuration =
        usePlayerStore.getState().duration > 0
          ? usePlayerStore.getState().duration
          : activeTrack?.durationSec;
      const candidates = await searchLyricsCandidates(customSearch.trim(), effectiveDuration);
      if (candidates.length > 0) {
        const best = candidates[0];
        setLyricsData(best);
        if (activeTrack) {
          await saveCustomLyrics(activeTrack, best);
          useToastStore.getState().success(
            'Lyrics Saved',
            `Saved lyrics for "${activeTrack.title}"`
          );
        }
      } else {
        setLyricsData(null);
      }
    } catch {
      // ignore
    } finally {
      setIsLoading(false);
    }
  };

  const handleResetCustomLyrics = async () => {
    if (!activeTrack) return;
    await removeCustomLyrics(activeTrack);
    useToastStore.getState().info(
      'Lyrics Reset',
      `Restored automatic lyrics lookup for "${activeTrack.title}"`
    );
    setIsLoading(true);
    setLyricsData(null);
    const effectiveDuration =
      usePlayerStore.getState().duration > 0
        ? usePlayerStore.getState().duration
        : activeTrack.durationSec;
    getTrackLyrics(
      activeTrack.title,
      activeTrack.artist,
      effectiveDuration,
      activeTrack.sourceId || activeTrack.id,
      activeTrack.id
    ).then((data) => {
      setLyricsData(data);
      setIsLoading(false);
    });
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md animate-in fade-in duration-200">
      <div
        id="lyrics-modal-container"
        className="bg-white/94 dark:bg-[#0C0C10] backdrop-blur-3xl border border-white dark:border-white/10 rounded-3xl w-full max-w-2xl h-[82vh] flex flex-col p-6 m-4 relative shadow-[0_25px_60px_rgba(0,0,0,0.35)] overflow-hidden"
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between pb-4 border-b border-slate-200/80 dark:border-white/10 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            {activeTrack && (
              <PlaceholderArtwork
                icon={activeTrack.iconName}
                imageUrl={activeTrack.artworkUrl}
                gradientFrom={activeTrack.gradientFrom}
                gradientTo={activeTrack.gradientTo}
                size={48}
                rounded="rounded-xl"
                className="shadow-sm border border-slate-200 dark:border-white/15 shrink-0"
              />
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-[#142347] dark:text-white truncate">
                  {activeTrack?.title || 'No track selected'}
                </h3>
                {activeTrack?.sourceLabel && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-white/10 text-[#64748B] dark:text-white/80 border border-slate-200 dark:border-white/10">
                    {activeTrack.sourceLabel}
                  </span>
                )}
              </div>
              <p className="text-xs text-[#64748B] dark:text-white/70 truncate flex items-center gap-2">
                <span>{activeTrack?.artist || 'Unknown Artist'}</span>
                {lyricsData?.syncedLyrics && (
                  <span className="inline-flex items-center gap-1 text-[#142347] dark:text-white font-semibold">
                    <Sparkles size={11} /> Synchronized
                  </span>
                )}
                {lyricsData?.isCustom && (
                  <span className="inline-flex items-center gap-1 text-white bg-[#1C3061] dark:bg-white dark:text-[#1C3061] font-bold text-[10px] px-2 py-0.5 rounded-full shadow-2xs">
                    <Check size={11} strokeWidth={2.5} /> Saved
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {lyricsData?.isCustom && (
              <button
                onClick={handleResetCustomLyrics}
                className="p-2 text-[#64748B] dark:text-white/70 hover:text-rose-500 dark:hover:text-rose-400 hover:bg-slate-100 dark:hover:bg-white/10 rounded-full transition-colors"
                title="Reset custom lyrics to automatic search"
                aria-label="Reset lyrics"
              >
                <RotateCcw size={18} />
              </button>
            )}
            <button
              onClick={onClose}
              className="p-2 text-[#64748B] dark:text-white/70 hover:text-[#142347] dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10 rounded-full transition-colors"
              title="Close lyrics"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Content Area */}
        <div
          ref={scrollContainerRef}
          className="flex-1 overflow-y-auto py-6 px-4 space-y-3 relative select-text"
        >
          {isLoading ? (
            <div className="h-full flex flex-col items-center justify-center gap-3 text-[#64748B] dark:text-white/70">
              <RefreshCw size={24} className="animate-spin text-[#142347] dark:text-white" />
              <p className="text-xs font-semibold">Fetching lyrics from LRCLIB...</p>
            </div>
          ) : !activeTrack ? (
            <div className="h-full flex flex-col items-center justify-center text-center text-[#64748B] dark:text-white/70">
              <Mic2 size={36} className="text-slate-300 dark:text-white/20 mb-2" />
              <p className="text-sm font-semibold text-[#142347] dark:text-white">Play a track to view lyrics</p>
            </div>
          ) : lyricsData?.instrumental ? (
            <div className="h-full flex flex-col items-center justify-center text-center text-[#64748B] dark:text-white/70 gap-2">
              <div className="w-14 h-14 rounded-full bg-black/5 dark:bg-white/10 text-[#142347] dark:text-white flex items-center justify-center shadow-inner">
                <Music size={26} />
              </div>
              <h4 className="text-lg font-bold text-[#142347] dark:text-white">♪ Instrumental ♪</h4>
              <p className="text-xs text-[#64748B] dark:text-white/70">This song has no vocal lyrics. Enjoy the music!</p>
            </div>
          ) : lyricsData?.parsedLines && lyricsData.parsedLines.length > 0 ? (
            /* Synchronized Karaoke Lyrics */
            <div className="space-y-4 py-8">
              {lyricsData.parsedLines.map((line: LrcLine, idx: number) => {
                const isActive = idx === activeLineIndex;
                return (
                  <ModalLyricRow
                    key={idx}
                    line={line}
                    isActive={isActive}
                    isPast={idx < activeLineIndex}
                    isPlaying={isActive ? isPlaying : false}
                    hasWordSync={Boolean(lyricsData?.hasWordSync)}
                    themeMode={typeof document !== 'undefined' && document.documentElement.classList.contains('dark') ? 'dark' : 'light'}
                    activeLineRef={activeLineRef}
                    onSeek={isLtGuest ? undefined : handleLyricLineClick}
                    lockedTitle={t.player.ltGuestLocked}
                  />
                );
              })}
            </div>
          ) : lyricsData?.plainLyrics ? (
            /* Plain Text Lyrics */
            <div className="space-y-3 py-4 max-w-lg mx-auto">
              {lyricsData.plainLyrics.split('\n').map((line, idx) => (
                <p key={idx} className="text-[#142347] dark:text-white font-medium text-base leading-relaxed">
                  {line || <br />}
                </p>
              ))}
            </div>
          ) : (
            /* Not Found + Manual Search */
            <div className="h-full flex flex-col items-center justify-center text-center max-w-sm mx-auto py-8">
              <Mic2 size={36} className="text-slate-300 dark:text-white/20 mb-3" />
              <h4 className="text-base font-bold text-[#142347] dark:text-white mb-1">No lyrics found</h4>
              <p className="text-xs text-[#64748B] dark:text-white/70 mb-5">
                We couldn't automatically find lyrics for "{activeTrack.title}". Try searching with a different keyword:
              </p>

              <form onSubmit={handleManualSearch} className="flex gap-2 w-full">
                <input
                  type="text"
                  value={customSearch}
                  onChange={(e) => setCustomSearch(e.target.value)}
                  placeholder="Song name or artist..."
                  className="flex-1 px-3 py-2 bg-slate-50 dark:bg-white/[0.06] border border-slate-200 dark:border-white/10 rounded-xl text-xs text-[#142347] dark:text-white placeholder:text-[#94A3B8] dark:placeholder:text-white/40 focus:outline-none focus:border-black/30 dark:focus:border-white/40 focus:bg-white dark:focus:bg-white/[0.1]"
                />
                <button
                  type="submit"
                  className="px-4 py-2 bg-[#142347] hover:bg-[#101b38] dark:bg-white dark:text-black dark:hover:bg-white/90 text-white rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer"
                >
                  <Search size={13} />
                  <span>Search</span>
                </button>
              </form>
            </div>
          )}
        </div>

        {/* Footer info note */}
        <div className="pt-3 border-t border-slate-200/80 dark:border-white/10 flex items-center justify-between text-[11px] text-[#94A3B8] dark:text-white/60 shrink-0">
          <span>Synced lyrics powered by LRCLIB API</span>
          <span>Click any line to jump to that moment</span>
        </div>
      </div>
    </div>
  );
};
