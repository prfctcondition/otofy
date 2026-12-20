import { LiquidWordLine } from './LiquidWordLine';
import React, { useEffect, useState, useRef, useCallback } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { PlaybackProgressBar, formatPlaybackTime } from './PlaybackProgressBar';
import { useLyricsSync, useLyricsAutoScroll } from '../hooks/useLyricsSync';
import {
  X,
  Minimize2,
  Mic2,
  Music,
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
  RefreshCw,
  Search,
  Check,
  RotateCcw,
  Heart,
  Sparkles,
} from 'lucide-react';
import { usePlayerStore } from '../store/playerStore';
import { useLibraryStore } from '../store/libraryStore';
import { useCloudAccountStore } from '../store/cloudAccountStore';
import { useTranslation } from '../i18n';
import { useToastStore } from '../store/toastStore';
import {
  extractColorsFromImage,
  getFallbackColors,
  type ExtractedColors,
} from '../utils/colorExtractor';
import {
  getTrackLyrics,
  extractArtistAndTitle,
  searchLyricsCandidates,
  parseLrcRedSongData,
  saveCustomLyrics,
  removeCustomLyrics,
  type LyricsResult,
  type LrcLine,
} from '../services/lyricsService';
import { PlaceholderArtwork } from './PlaceholderArtwork';
import { LivingCoverStage } from './LivingCoverStage';
import { CoverLightboxModal } from './CoverLightboxModal';
import { CoverContextMenu } from './CoverContextMenu';

interface AmbientSpot {
  leftPercent: number;
  topPercent: number;
  radiusPx: number;
  color: string;
  opacity: number;
}

const AMBIENT_GRADIENT_CACHE_MAX = 48;
const ambientGradientCache = new Map<string, string>();

function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

function colorWithAlpha(color: string, alpha: number): string {
  const hex = color.trim();
  if (hex.startsWith('#')) {
    const clean = hex.slice(1);
    if (clean.length === 3) {
      const r = parseInt(clean[0] + clean[0], 16);
      const g = parseInt(clean[1] + clean[1], 16);
      const b = parseInt(clean[2] + clean[2], 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
      }
    } else if (clean.length === 6) {
      const r = parseInt(clean.slice(0, 2), 16);
      const g = parseInt(clean.slice(2, 4), 16);
      const b = parseInt(clean.slice(4, 6), 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
      }
    }
  }
  return `color-mix(in srgb, ${color} ${Math.round(alpha * 100)}%, transparent)`;
}

function generateAmbientSpots(trackKey: string, colors: ExtractedColors): AmbientSpot[] {
  const seed = hashString(trackKey);
  const archetype = seed % 5;

  const archetypes = [
    [
      { minX: 30, maxX: 60, minY: 25, maxY: 55, baseSize: 840, baseOpacity: 0.45 },
      { minX: -15, maxX: 20, minY: -10, maxY: 25, baseSize: 580, baseOpacity: 0.36 },
      { minX: 65, maxX: 105, minY: 65, maxY: 100, baseSize: 640, baseOpacity: 0.34 },
      { minX: 75, maxX: 110, minY: 10, maxY: 45, baseSize: 520, baseOpacity: 0.30 },
    ],
    [
      { minX: -20, maxX: 15, minY: -20, maxY: 20, baseSize: 800, baseOpacity: 0.44 },
      { minX: 15, maxX: 45, minY: 25, maxY: 55, baseSize: 680, baseOpacity: 0.38 },
      { minX: 45, maxX: 75, minY: 40, maxY: 75, baseSize: 720, baseOpacity: 0.36 },
      { minX: 70, maxX: 110, minY: 65, maxY: 105, baseSize: 840, baseOpacity: 0.40 },
    ],
    [
      { minX: 65, maxX: 105, minY: -15, maxY: 25, baseSize: 800, baseOpacity: 0.44 },
      { minX: 45, maxX: 75, minY: 25, maxY: 55, baseSize: 680, baseOpacity: 0.38 },
      { minX: 15, maxX: 45, minY: 45, maxY: 75, baseSize: 720, baseOpacity: 0.36 },
      { minX: -20, maxX: 15, minY: 65, maxY: 105, baseSize: 840, baseOpacity: 0.40 },
    ],
    [
      { minX: -25, maxX: 10, minY: 15, maxY: 65, baseSize: 920, baseOpacity: 0.46 },
      { minX: 25, maxX: 65, minY: -25, maxY: 15, baseSize: 640, baseOpacity: 0.34 },
      { minX: 70, maxX: 105, minY: 55, maxY: 95, baseSize: 600, baseOpacity: 0.32 },
      { minX: 30, maxX: 70, minY: 40, maxY: 75, baseSize: 680, baseOpacity: 0.36 },
    ],
    [
      { minX: -5, maxX: 40, minY: -25, maxY: 15, baseSize: 820, baseOpacity: 0.42 },
      { minX: 55, maxX: 100, minY: -20, maxY: 20, baseSize: 780, baseOpacity: 0.38 },
      { minX: -15, maxX: 30, minY: 70, maxY: 115, baseSize: 760, baseOpacity: 0.36 },
      { minX: 50, maxX: 95, minY: 65, maxY: 110, baseSize: 860, baseOpacity: 0.40 },
    ],
  ];

  const anchors = archetypes[archetype] || archetypes[0];
  const colorPool = [colors.primary, colors.secondary, colors.accent, colors.primary];

  return anchors.map((a, idx) => {
    const subSeed = (seed + idx / (1 / 17) + 11) % 100;
    const rndX = (subSeed % 31) / 30;
    const rndY = ((subSeed + 13) % 29) / 28;
    const rndS = ((subSeed + 23) % 23) / 22;
    const diffX = a.maxX - a.minX;
    const diffY = a.maxY - a.minY;
    const left = a.minX + Math.floor(diffX / (1 / Math.max(0.01, rndX)));
    const top = a.minY + Math.floor(diffY / (1 / Math.max(0.01, rndY)));
    const sizeOffset = Math.floor(120 / (1 / Math.max(0.01, rndS)));
    return {
      leftPercent: left,
      topPercent: top,
      radiusPx: Math.round((a.baseSize + sizeOffset - 60) / 2),
      color: colorPool[idx] || colors.primary,
      opacity: a.baseOpacity,
    };
  });
}

function getCachedAmbientGradient(trackKey: string, colors: ExtractedColors): string {
  const cacheKey = `${trackKey}|${colors.primary}|${colors.secondary}|${colors.accent}`;
  const cached = ambientGradientCache.get(cacheKey);
  if (cached) return cached;

  const spots = generateAmbientSpots(trackKey, colors);
  const gradient = spots
    .map(
      (spot) =>
        `radial-gradient(${spot.radiusPx}px circle at ${spot.leftPercent}% ${spot.topPercent}%, ${colorWithAlpha(
          spot.color,
          spot.opacity
        )} 0%, transparent 70%)`
    )
    .join(', ');

  if (ambientGradientCache.size >= AMBIENT_GRADIENT_CACHE_MAX) {
    const oldestKey = ambientGradientCache.keys().next().value;
    if (oldestKey !== undefined) {
      ambientGradientCache.delete(oldestKey);
    }
  }
  ambientGradientCache.set(cacheKey, gradient);
  return gradient;
}

interface FullscreenLyricRowProps {
  line: LrcLine;
  isActive: boolean;
  isPast: boolean;
  isPlaying: boolean;
  hasWordSync: boolean;
  nextLineTime?: number;
  activeLineRef: React.RefObject<HTMLDivElement | null>;
  onSeek?: (time: number) => void;
  lockedTitle?: string;
}

const FullscreenLyricRow = React.memo<FullscreenLyricRowProps>(
  ({ line, isActive, isPast, isPlaying, hasWordSync, nextLineTime, activeLineRef, onSeek, lockedTitle }) => (
    <div
      ref={isActive ? activeLineRef : undefined}
      onClick={onSeek ? () => onSeek(line.time) : undefined}
      style={{ contain: 'layout style' }}
      className={`${onSeek ? 'cursor-pointer' : 'cursor-default'} transition-[transform,opacity] duration-200 rounded-2xl px-4 py-2 origin-left select-text leading-tight text-2xl sm:text-3xl xl:text-[2.35rem] font-black tracking-tight ${
        isActive
          ? 'text-white scale-[1.03] opacity-100'
          : isPast
          ? `text-white opacity-38 ${onSeek ? 'hover:opacity-80' : ''}`
          : `text-white opacity-32 ${onSeek ? 'hover:opacity-80' : ''}`
      }`}
      title={!onSeek ? lockedTitle : hasWordSync ? undefined : `Jump to ${formatPlaybackTime(line.time)}`}
    >
      <LiquidWordLine
        line={line}
        isActive={isActive}
        isPlaying={isPlaying}
        themeMode="dark"
        hasWordSync={hasWordSync}
        enableWordGlow={true}
        nextLineTime={nextLineTime}
        onSeekWord={onSeek}
      />
    </div>
  )
);

FullscreenLyricRow.displayName = 'FullscreenLyricRow';

interface CandidateListProps {
  candidates: LyricsResult[];
  targetDuration?: number;
  isSearching: boolean;
  hasSearched: boolean;
  onSelect: (cand: LyricsResult) => void;
}

const LyricsCandidateList: React.FC<CandidateListProps> = ({
  candidates,
  targetDuration,
  isSearching,
  hasSearched,
  onSelect,
}) => {
  if (isSearching) {
    return (
      <div className="flex items-center justify-center gap-2 py-5 text-xs text-white/60">
        <RefreshCw size={14} className="animate-spin" />
        <span>Searching synced lyrics...</span>
      </div>
    );
  }

  if (!hasSearched) return null;

  if (candidates.length === 0) {
    return (
      <div className="py-4 text-center text-xs text-white/50">
        No matching lyrics found. Try simplifying the title or artist.
      </div>
    );
  }

  return (
    <div className="mt-3 max-h-56 overflow-y-auto space-y-1.5 pr-1">
      {candidates.map((cand, idx) => {
        const diff =
          targetDuration && targetDuration > 0 && cand.duration && cand.duration > 0
            ? Math.abs(cand.duration - targetDuration)
            : null;
        const isExactDuration = diff !== null && diff <= 3.5;

        return (
          <button
            key={`${cand.source || 'lrc'}-${cand.isrc || cand.trackName}-${cand.artistName}-${idx}`}
            type="button"
            onClick={() => onSelect(cand)}
            className="w-full text-left px-3.5 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.13] border border-white/[0.09] hover:border-white/25 transition-all flex items-center justify-between gap-3 cursor-pointer"
          >
            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold text-white truncate">{cand.trackName}</div>
              <div className="text-[11px] text-white/55 truncate mt-0.5">{cand.artistName}</div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {cand.duration && cand.duration > 0 ? (
                <span
                  className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-md border ${
                    isExactDuration
                      ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                      : 'bg-white/[0.06] border-white/10 text-white/60'
                  }`}
                >
                  {formatPlaybackTime(cand.duration)}
                </span>
              ) : null}
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                  cand.hasWordSync
                    ? 'bg-white text-black'
                    : cand.syncedLyrics
                    ? 'bg-white/15 text-white'
                    : 'bg-white/[0.07] text-white/55'
                }`}
              >
                {cand.hasWordSync ? 'Word Sync' : cand.syncedLyrics ? 'Synced' : 'Plain'}
              </span>
            </div>
          </button>
        );
      })}
    </div>
  );
};

export const FullscreenLyricsModal: React.FC = () => {
  const { t } = useTranslation();
  const isLtGuest = useCloudAccountStore((s) => s.ltRole === 'guest');
  const isFullscreenLyrics = useLibraryStore((s) => s.isFullscreenLyrics);
  const toggleFullscreenLyrics = useLibraryStore((s) => s.toggleFullscreenLyrics);
  const setFullscreenLyrics = useLibraryStore((s) => s.setFullscreenLyrics);
  const toggleLike = useLibraryStore((s) => s.toggleLike);

  const {
    activeTrack,
    isPlaying,
    liveDuration,
    volume,
    isMuted,
    isShuffle,
    repeatMode,
    togglePlay,
    nextTrack,
    prevTrack,
    seek,
    setVolume,
    toggleMute,
    toggleShuffle,
    cycleRepeat,
  } = usePlayerStore(
    useShallow((s) => ({
      activeTrack: s.activeTrack,
      isPlaying: s.isPlaying,
      liveDuration: s.duration,
      volume: s.volume,
      isMuted: s.isMuted,
      isShuffle: s.isShuffle,
      repeatMode: s.repeatMode,
      togglePlay: s.togglePlay,
      nextTrack: s.nextTrack,
      prevTrack: s.prevTrack,
      seek: s.seek,
      setVolume: s.setVolume,
      toggleMute: s.toggleMute,
      toggleShuffle: s.toggleShuffle,
      cycleRepeat: s.cycleRepeat,
    }))
  );

  const [lyricsData, setLyricsData] = useState<LyricsResult | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [customSearch, setCustomSearch] = useState<string>('');
  const [searchCandidates, setSearchCandidates] = useState<LyricsResult[]>([]);
  const [isSearchingCandidates, setIsSearchingCandidates] = useState<boolean>(false);
  const [hasSearchedCandidates, setHasSearchedCandidates] = useState<boolean>(false);
  const [isSearchDrawerOpen, setIsSearchDrawerOpen] = useState<boolean>(false);

  const [isCoverPreviewOpen, setIsCoverPreviewOpen] = useState<boolean>(false);
  const [coverMenu, setCoverMenu] = useState<{ open: boolean; x: number; y: number }>({
    open: false,
    x: 0,
    y: 0,
  });

  const [extractedColors, setExtractedColors] = useState<ExtractedColors>(() =>
    getFallbackColors(activeTrack?.gradientFrom, activeTrack?.gradientTo)
  );
  const [ambientGradient, setAmbientGradient] = useState<string | null>(null);

  const activeLineRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const durationRefetchTrackIdRef = useRef<string | null>(null);

  const effectiveDuration =
    liveDuration && liveDuration > 0
      ? liveDuration
      : activeTrack?.durationSec && activeTrack.durationSec > 0
      ? activeTrack.durationSec
      : undefined;

  const activeLineIndex = useLyricsSync({
    enabled: Boolean(isFullscreenLyrics && lyricsData?.parsedLines && lyricsData.parsedLines.length > 0),
    lines: lyricsData?.parsedLines,
    isPlaying,
    trackKey: activeTrack?.id,
  });

  const { resumeAutoScroll } = useLyricsAutoScroll({
    containerRef: scrollContainerRef,
    activeLineRef,
    activeLineIndex,
    enabled: Boolean(isFullscreenLyrics && lyricsData?.parsedLines?.length),
  });

  const handleLyricLineClick = useCallback(
    (time: number) => {
      if (isLtGuest) return;
      resumeAutoScroll();
      seek(time);
    },
    [isLtGuest, resumeAutoScroll, seek]
  );

  useEffect(() => {
    if (!isFullscreenLyrics) {
      setLyricsData(null);
      setIsLoading(false);
      setCustomSearch('');
      setSearchCandidates([]);
      setHasSearchedCandidates(false);
      setIsSearchDrawerOpen(false);
      setIsCoverPreviewOpen(false);
      setCoverMenu((prev) => (prev.open ? { ...prev, open: false } : prev));
      setAmbientGradient(null);
      return;
    }

    if (!activeTrack) {
      setAmbientGradient(null);
      return;
    }

    const trackKey = `${activeTrack.id || activeTrack.title}`;
    setAmbientGradient(getCachedAmbientGradient(trackKey, extractedColors));
  }, [isFullscreenLyrics, activeTrack?.id, activeTrack?.title, extractedColors]);

  useEffect(() => {
    if (!isFullscreenLyrics) return;
    let isMounted = true;
    extractColorsFromImage(
      activeTrack?.artworkUrl,
      activeTrack?.gradientFrom,
      activeTrack?.gradientTo
    ).then((colors) => {
      if (isMounted) {
        setExtractedColors(colors);
      }
    });
    return () => {
      isMounted = false;
    };
  }, [isFullscreenLyrics, activeTrack?.artworkUrl, activeTrack?.gradientFrom, activeTrack?.gradientTo]);

  // Fetch lyrics when fullscreen opens or track changes
  useEffect(() => {
    if (!isFullscreenLyrics || !activeTrack) return;

    const { title: cleanT, artist: cleanA } = extractArtistAndTitle(
      activeTrack.title,
      activeTrack.artist
    );
    setCustomSearch(cleanA ? `${cleanT} ${cleanA}` : cleanT);
    setSearchCandidates([]);
    setHasSearchedCandidates(false);
    setIsSearchDrawerOpen(false);
    durationRefetchTrackIdRef.current = null;

    let isMounted = true;
    setIsLoading(true);
    setLyricsData(null);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }

    const initialDuration =
      usePlayerStore.getState().duration > 0
        ? usePlayerStore.getState().duration
        : activeTrack.durationSec;

    if (initialDuration && initialDuration > 0) {
      durationRefetchTrackIdRef.current = activeTrack.id;
    }

    getTrackLyrics(
      activeTrack.title,
      activeTrack.artist,
      initialDuration,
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
  }, [isFullscreenLyrics, activeTrack?.id, activeTrack?.title]);

  // If the track originally lacked durationSec (e.g. SoundCloud/YT stream metadata) and real audio
  // duration arrives while lyrics are still missing, re-run lookup ONCE with the exact duration.
  useEffect(() => {
    if (!isFullscreenLyrics || !activeTrack || isLoading) return;
    if (lyricsData) return;
    if (!liveDuration || liveDuration <= 0) return;
    if (durationRefetchTrackIdRef.current === activeTrack.id) return;

    durationRefetchTrackIdRef.current = activeTrack.id;
    let isMounted = true;
    setIsLoading(true);

    getTrackLyrics(
      activeTrack.title,
      activeTrack.artist,
      liveDuration,
      activeTrack.sourceId || activeTrack.id,
      activeTrack.id
    ).then((data) => {
      if (!isMounted) return;
      if (data) setLyricsData(data);
      setIsLoading(false);
    });

    return () => {
      isMounted = false;
    };
  }, [isFullscreenLyrics, activeTrack, isLoading, lyricsData, liveDuration]);

  // Layered Escape handling
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isFullscreenLyrics) {
        if (coverMenu.open) {
          setCoverMenu((prev) => ({ ...prev, open: false }));
          return;
        }
        if (isCoverPreviewOpen) {
          setIsCoverPreviewOpen(false);
          return;
        }
        if (isSearchDrawerOpen) {
          setIsSearchDrawerOpen(false);
          return;
        }
        setFullscreenLyrics(false);
      }
    };

    if (isFullscreenLyrics) {
      window.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.scrollTo(0, 0);
      if (document.documentElement) {
        document.documentElement.scrollTop = 0;
      }
      if (document.body) {
        document.body.scrollTop = 0;
      }
    };
  }, [isFullscreenLyrics, setFullscreenLyrics, coverMenu.open, isCoverPreviewOpen, isSearchDrawerOpen]);

  const handleOpenCoverContextMenu = useCallback((e: React.MouseEvent) => {
    setCoverMenu({ open: true, x: e.clientX, y: e.clientY });
  }, []);

  if (!isFullscreenLyrics) return null;

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseFloat(e.target.value);
    setVolume(val);
    if (isMuted && val > 0) {
      toggleMute();
    }
  };

  const handleManualSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const q = customSearch.trim();
    if (!q) return;

    setIsSearchingCandidates(true);
    setHasSearchedCandidates(true);
    try {
      const candidates = await searchLyricsCandidates(q, effectiveDuration);
      setSearchCandidates(candidates);
    } catch {
      setSearchCandidates([]);
    } finally {
      setIsSearchingCandidates(false);
    }
  };

  const handleSelectCandidate = async (cand: LyricsResult) => {
    let resolved = cand;
    if (cand.source === 'lrcred' && cand.isrc && (!cand.syncedLyrics || !cand.parsedLines)) {
      setIsSearchingCandidates(true);
      try {
        const sRes = await fetch(`https://lrc.red/s/${encodeURIComponent(cand.isrc)}.song.json`, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
          signal: AbortSignal.timeout(4000),
        });
        if (sRes.ok) {
          const sData = await sRes.json();
          const parsed = parseLrcRedSongData(
            sData,
            cand.trackName,
            cand.artistName,
            cand.duration,
            cand.isrc
          );
          if (parsed) resolved = parsed;
        }
      } catch {
        // fallback to existing candidate payload
      } finally {
        setIsSearchingCandidates(false);
      }
    }

    setLyricsData(resolved);
    setSearchCandidates([]);
    setHasSearchedCandidates(false);
    setIsSearchDrawerOpen(false);
    if (activeTrack) {
      await saveCustomLyrics(activeTrack, resolved);
      useToastStore.getState().success(
        'Lyrics Saved',
        `Saved lyrics for "${activeTrack.title}"`
      );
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

  const hasSyncedLines = Boolean(lyricsData?.parsedLines && lyricsData.parsedLines.length > 0);
  const hasPlainLyrics = Boolean(!hasSyncedLines && lyricsData?.plainLyrics);
  const hasLyrics = Boolean(!isLoading && !lyricsData?.instrumental && (hasSyncedLines || hasPlainLyrics));
  const isLiked = Boolean(activeTrack?.isLiked);
  const coverSuggestedName = activeTrack
    ? `${activeTrack.artist} - ${activeTrack.title}`
    : 'cover';

  return (
    <div
      id="fullscreen-lyrics-overlay"
      className="fixed inset-0 z-50 flex flex-col bg-[#06080E] text-white select-none animate-in fade-in duration-200 overflow-hidden"
    >
      {/* Ambient cover-tinted backdrop */}
      <div
        className={`pointer-events-none absolute inset-0 overflow-hidden z-0 transition-opacity duration-700 ease-out ${
          ambientGradient ? 'opacity-100' : 'opacity-0'
        }`}
        style={ambientGradient ? { backgroundImage: ambientGradient } : undefined}
      />
      {/* Subtle cinematic vignette for crisp text & cover contrast */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0 bg-[radial-gradient(ellipse_at_center,rgba(6,8,14,0.12)_0%,rgba(4,5,10,0.62)_100%)]"
      />

      {/* Top Header */}
      <header className="relative z-20 h-16 px-6 sm:px-8 flex items-center justify-between border-b border-white/[0.08] bg-black/40 backdrop-blur-md shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-sm font-semibold tracking-wide text-white/80 select-none">
            Otofy Lyrics
          </span>
          {lyricsData?.isCustom && (
            <span className="hidden sm:inline-flex items-center gap-1 text-black bg-white font-bold text-[11px] px-2.5 py-0.5 rounded-full">
              <Check size={11} strokeWidth={2.6} /> Saved
            </span>
          )}
          {hasSyncedLines && lyricsData?.hasWordSync && (
            <span className="hidden md:inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-white/60 bg-white/[0.07] border border-white/10 px-2 py-0.5 rounded-full">
              <Sparkles size={10} /> Word Sync
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {activeTrack && (
            <button
              type="button"
              onClick={() => setIsSearchDrawerOpen((v) => !v)}
              className={`p-2 rounded-full transition-colors cursor-pointer ${
                isSearchDrawerOpen
                  ? 'bg-white text-black'
                  : 'text-white/70 hover:text-white hover:bg-white/10'
              }`}
              title="Search or switch lyrics"
              aria-label="Search lyrics"
            >
              <Search size={18} />
            </button>
          )}
          {lyricsData?.isCustom && (
            <button
              type="button"
              onClick={handleResetCustomLyrics}
              className="p-2 rounded-full text-white/70 hover:text-rose-400 hover:bg-white/10 transition-colors cursor-pointer"
              title="Reset custom lyrics to automatic search"
              aria-label="Reset lyrics"
            >
              <RotateCcw size={18} />
            </button>
          )}
          <button
            id="close-fullscreen-lyrics-btn"
            type="button"
            onClick={toggleFullscreenLyrics}
            className="p-2 px-3 rounded-full text-white/80 hover:text-white hover:bg-white/10 transition-colors flex items-center gap-1.5 cursor-pointer"
            title="Exit Full Screen (Esc)"
            aria-label="Exit Full Screen"
          >
            <Minimize2 size={18} />
            <span className="hidden sm:inline text-[11px] font-semibold uppercase tracking-wider text-white/60">
              Esc
            </span>
          </button>
        </div>
      </header>

      {/* Floating Manual Search & Candidate Picker Drawer (usable anytime, even over active lyrics) */}
      {isSearchDrawerOpen && activeTrack && (
        <div className="absolute top-[74px] right-6 z-30 w-[min(92vw,420px)] rounded-2xl bg-[#0B0D14]/95 backdrop-blur-xl border border-white/14 shadow-[0_24px_70px_rgba(0,0,0,0.75)] p-4 animate-in fade-in slide-in-from-top-2 duration-150">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-bold uppercase tracking-wider text-white/70">
              Find Synced Lyrics
            </span>
            <button
              type="button"
              onClick={() => setIsSearchDrawerOpen(false)}
              className="p-1 rounded-full text-white/50 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              aria-label="Close search"
            >
              <X size={15} />
            </button>
          </div>
          <form onSubmit={handleManualSearch} className="flex gap-2">
            <input
              type="text"
              value={customSearch}
              onChange={(e) => setCustomSearch(e.target.value)}
              placeholder="Song title or artist..."
              autoFocus
              className="flex-1 px-3.5 py-2 bg-white/[0.08] border border-white/15 rounded-xl text-xs text-white placeholder:text-white/40 focus:outline-none focus:border-white/50"
            />
            <button
              type="submit"
              className="px-4 py-2 bg-white text-black font-bold rounded-xl text-xs hover:bg-white/90 transition-colors flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <Search size={13} />
              <span>Search</span>
            </button>
          </form>
          <LyricsCandidateList
            candidates={searchCandidates}
            targetDuration={effectiveDuration}
            isSearching={isSearchingCandidates}
            hasSearched={hasSearchedCandidates}
            onSelect={handleSelectCandidate}
          />
        </div>
      )}

      {/* Main Content Stage */}
      {!activeTrack ? (
        <main className="relative z-10 flex-1 min-h-0 flex flex-col items-center justify-center text-center text-white/60 px-6">
          <Mic2 size={48} className="opacity-35 mb-3" />
          <p className="text-lg font-bold text-white">Play a song to view full-screen lyrics</p>
        </main>
      ) : hasLyrics ? (
        /* MODE A: Asymmetric Flagship Split Stage (Living Cover on Left, Masked Synced Lyrics on Right) */
        <main className="relative z-10 flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(320px,41%)_1fr] overflow-hidden">
          {/* Desktop Left Sticky Living Cover Stage */}
          <section className="hidden lg:flex flex-col items-center justify-center px-10 xl:px-14 relative min-h-0">
            <div className="flex flex-col items-center w-[clamp(235px,24vw,370px)]">
              <LivingCoverStage
                artworkUrl={activeTrack.artworkUrl}
                title={activeTrack.title}
                artist={activeTrack.artist}
                iconName={activeTrack.iconName}
                source={activeTrack.source}
                sourceId={activeTrack.sourceId}
                gradientFrom={activeTrack.gradientFrom}
                gradientTo={activeTrack.gradientTo}
                extractedColors={extractedColors}
                isPlaying={isPlaying}
                isActiveStage={isFullscreenLyrics}
                sizeClassName="w-full"
                onOpenLightbox={() => setIsCoverPreviewOpen(true)}
                onOpenContextMenu={handleOpenCoverContextMenu}
              />

              <div className="w-full mt-7 flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <h2 className="text-2xl font-black tracking-tight text-white leading-snug line-clamp-2">
                    {activeTrack.title}
                  </h2>
                  <p className="text-[15px] font-medium text-white/60 truncate mt-1">
                    {activeTrack.artist}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => toggleLike(activeTrack.id, activeTrack)}
                  className={`mt-1 p-2 rounded-full transition-all active:scale-125 shrink-0 cursor-pointer ${
                    isLiked
                      ? 'text-rose-500 bg-rose-500/10 hover:bg-rose-500/20'
                      : 'text-white/50 hover:text-white hover:bg-white/10'
                  }`}
                  title={isLiked ? 'Remove from Liked Songs' : 'Save to Liked Songs'}
                  aria-label="Toggle Like"
                >
                  <Heart size={19} fill={isLiked ? 'currentColor' : 'none'} />
                </button>
              </div>
            </div>
          </section>

          {/* Right Lyrics Column (with compact cover strip on < lg viewports) */}
          <section className="flex flex-col min-h-0 relative">
            {/* Compact artwork header on smaller windows */}
            <div className="lg:hidden flex items-center gap-3.5 px-6 sm:px-10 pt-4 pb-3 border-b border-white/[0.07] shrink-0">
              <button
                type="button"
                onClick={() => activeTrack.artworkUrl && setIsCoverPreviewOpen(true)}
                onContextMenu={(e) => {
                  if (!activeTrack.artworkUrl) return;
                  e.preventDefault();
                  e.stopPropagation();
                  handleOpenCoverContextMenu(e);
                }}
                className="shrink-0 rounded-xl overflow-hidden ring-1 ring-white/15 shadow-lg cursor-pointer"
              >
                <PlaceholderArtwork
                  icon={activeTrack.iconName}
                  imageUrl={activeTrack.artworkUrl}
                  source={activeTrack.source}
                  sourceId={activeTrack.sourceId}
                  gradientFrom={activeTrack.gradientFrom}
                  gradientTo={activeTrack.gradientTo}
                  size={54}
                  rounded="rounded-xl"
                />
              </button>
              <div className="min-w-0 flex-1">
                <div className="text-base font-black text-white truncate">{activeTrack.title}</div>
                <div className="text-xs font-medium text-white/60 truncate">{activeTrack.artist}</div>
              </div>
              <button
                type="button"
                onClick={() => toggleLike(activeTrack.id, activeTrack)}
                className={`p-2 rounded-full transition-all shrink-0 cursor-pointer ${
                  isLiked ? 'text-rose-500' : 'text-white/50 hover:text-white'
                }`}
              >
                <Heart size={18} fill={isLiked ? 'currentColor' : 'none'} />
              </button>
            </div>

            <div
              ref={scrollContainerRef}
              className="flex-1 min-h-0 overflow-y-auto otofy-lyrics-scroll-mask px-6 sm:px-10 lg:px-8 xl:px-14 py-[24vh] select-text overscroll-contain"
            >
              {hasSyncedLines && lyricsData?.parsedLines ? (
                <div className="max-w-3xl space-y-5 sm:space-y-6 md:space-y-7">
                  {lyricsData.parsedLines.map((line: LrcLine, idx: number, lines: LrcLine[]) => {
                    const isActive = idx === activeLineIndex;
                    return (
                      <FullscreenLyricRow
                        key={idx}
                        line={line}
                        isActive={isActive}
                        isPast={idx < activeLineIndex}
                        isPlaying={isActive ? isPlaying : false}
                        hasWordSync={Boolean(lyricsData?.hasWordSync)}
                        nextLineTime={lines[idx + 1]?.time}
                        activeLineRef={activeLineRef}
                        onSeek={isLtGuest ? undefined : handleLyricLineClick}
                        lockedTitle={t.player.ltGuestLocked}
                      />
                    );
                  })}
                </div>
              ) : (
                <div className="max-w-3xl space-y-4">
                  {lyricsData?.plainLyrics?.split('\n').map((line, idx) => (
                    <p
                      key={idx}
                      className="text-xl sm:text-2xl xl:text-3xl font-bold text-white/80 leading-relaxed hover:text-white transition-colors"
                    >
                      {line || <br />}
                    </p>
                  ))}
                </div>
              )}
            </div>
          </section>
        </main>
      ) : (
        /* MODE B: Centered Living Artwork Showcase (No Lyrics / Instrumental / Loading) */
        <main className="relative z-10 flex-1 min-h-0 overflow-y-auto flex flex-col items-center justify-center px-6 py-8">
          <div className="flex flex-col items-center w-full max-w-lg">
            <LivingCoverStage
              artworkUrl={activeTrack.artworkUrl}
              title={activeTrack.title}
              artist={activeTrack.artist}
              iconName={activeTrack.iconName}
              source={activeTrack.source}
              sourceId={activeTrack.sourceId}
              gradientFrom={activeTrack.gradientFrom}
              gradientTo={activeTrack.gradientTo}
              extractedColors={extractedColors}
              isPlaying={isPlaying}
              isActiveStage={isFullscreenLyrics}
              sizeClassName="w-[clamp(200px,31vh,350px)]"
              onOpenLightbox={() => setIsCoverPreviewOpen(true)}
              onOpenContextMenu={handleOpenCoverContextMenu}
            />

            <div className="mt-7 text-center max-w-full px-2">
              <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-white leading-tight line-clamp-2">
                {activeTrack.title}
              </h2>
              <p className="text-sm sm:text-base font-medium text-white/60 mt-1.5 truncate">
                {activeTrack.artist}
              </p>
            </div>

            {isLoading ? (
              <div className="mt-6 inline-flex items-center gap-2.5 px-4 py-2 rounded-full bg-white/[0.07] border border-white/12 text-xs font-semibold text-white/75">
                <RefreshCw size={14} className="animate-spin" />
                <span>Finding synced lyrics...</span>
              </div>
            ) : lyricsData?.instrumental ? (
              <div className="mt-6 flex flex-col items-center gap-2.5 text-center">
                <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-white/[0.08] border border-white/14 text-xs font-bold text-white">
                  <Music size={14} />
                  <span>♪ Instrumental ♪</span>
                </div>
                <button
                  type="button"
                  onClick={() => setIsSearchDrawerOpen(true)}
                  className="text-xs font-medium text-white/45 hover:text-white/85 transition-colors cursor-pointer"
                >
                  Search lyrics manually
                </button>
              </div>
            ) : (
              <div className="mt-6 w-full max-w-md">
                <p className="text-center text-xs font-medium text-white/45 mb-3">
                  No lyrics found automatically — search or pick a match:
                </p>
                <form onSubmit={handleManualSearch} className="flex gap-2 w-full">
                  <input
                    type="text"
                    value={customSearch}
                    onChange={(e) => setCustomSearch(e.target.value)}
                    placeholder="Song or artist name..."
                    className="flex-1 px-4 py-2.5 bg-white/[0.08] border border-white/15 rounded-xl text-sm text-white placeholder:text-white/40 focus:outline-none focus:border-white/55 transition-colors"
                  />
                  <button
                    type="submit"
                    className="px-5 py-2.5 bg-white text-black font-bold rounded-xl text-sm hover:bg-white/90 transition-colors flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    <Search size={14} />
                    <span>Search</span>
                  </button>
                </form>

                <LyricsCandidateList
                  candidates={searchCandidates}
                  targetDuration={effectiveDuration}
                  isSearching={isSearchingCandidates}
                  hasSearched={hasSearchedCandidates}
                  onSelect={handleSelectCandidate}
                />
              </div>
            )}
          </div>
        </main>
      )}

      {/* Bottom Playback Bar */}
      <footer className="relative z-20 h-24 px-6 sm:px-8 flex items-center justify-between border-t border-white/[0.08] bg-black/65 backdrop-blur-md shrink-0 gap-6">
        <div className="flex items-center gap-3.5 w-1/4 min-w-[180px]">
          {activeTrack && (
            <button
              type="button"
              onClick={() => activeTrack.artworkUrl && setIsCoverPreviewOpen(true)}
              onContextMenu={(e) => {
                if (!activeTrack.artworkUrl) return;
                e.preventDefault();
                e.stopPropagation();
                handleOpenCoverContextMenu(e);
              }}
              className={`shrink-0 rounded-lg overflow-hidden border border-white/20 shadow-sm transition-transform ${
                activeTrack.artworkUrl ? 'cursor-pointer hover:scale-[1.04] active:scale-95' : 'cursor-default'
              }`}
              title={activeTrack.artworkUrl ? 'Click to view • Right-click to copy/save' : undefined}
            >
              <PlaceholderArtwork
                key={activeTrack.id || activeTrack.title}
                icon={activeTrack.iconName}
                imageUrl={activeTrack.artworkUrl}
                source={activeTrack.source}
                sourceId={activeTrack.sourceId}
                gradientFrom={activeTrack.gradientFrom}
                gradientTo={activeTrack.gradientTo}
                size={48}
                rounded="rounded-lg"
              />
            </button>
          )}
          <div className="flex flex-col min-w-0">
            <span className="text-sm font-bold text-white truncate">{activeTrack?.title}</span>
            <span className="text-xs text-white/60 truncate">{activeTrack?.artist}</span>
          </div>
        </div>

        <div className="flex flex-col items-center gap-2 w-2/4 max-w-xl">
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={isLtGuest ? undefined : toggleShuffle}
              disabled={isLtGuest}
              aria-disabled={isLtGuest}
              className={`relative flex flex-col items-center justify-center p-1.5 rounded-md transition-colors ${
                isLtGuest
                  ? 'text-white/25 cursor-not-allowed'
                  : isShuffle
                  ? 'text-white bg-white/15 font-bold cursor-pointer'
                  : 'text-white/40 hover:text-white cursor-pointer'
              }`}
              title={isLtGuest ? t.player.ltGuestLocked : `Shuffle: ${isShuffle ? 'On' : 'Off'}`}
            >
              <Shuffle size={16} />
              {isShuffle && !isLtGuest && (
                <span className="absolute -bottom-1 w-1 h-1 rounded-full bg-white" />
              )}
            </button>

            <button
              type="button"
              onClick={isLtGuest ? undefined : prevTrack}
              disabled={isLtGuest}
              aria-disabled={isLtGuest}
              className={`transition-all ${
                isLtGuest
                  ? 'text-white/25 cursor-not-allowed'
                  : 'text-white hover:opacity-80 active:scale-95 cursor-pointer'
              }`}
              title={isLtGuest ? t.player.ltGuestLocked : t.player.previous}
            >
              <SkipBack size={20} fill="currentColor" />
            </button>

            <button
              type="button"
              onClick={isLtGuest ? undefined : togglePlay}
              disabled={isLtGuest}
              aria-disabled={isLtGuest}
              className={`w-10 h-10 rounded-full flex items-center justify-center shadow-lg transition-all ${
                isLtGuest
                  ? 'bg-white/15 text-white/40 cursor-not-allowed'
                  : 'bg-white text-black hover:scale-105 active:scale-95 cursor-pointer'
              }`}
              title={isLtGuest ? t.player.ltGuestLocked : isPlaying ? t.player.pause : t.player.play}
            >
              {isPlaying ? (
                <Pause size={18} fill="currentColor" />
              ) : (
                <Play size={18} fill="currentColor" className="ml-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={isLtGuest ? undefined : nextTrack}
              disabled={isLtGuest}
              aria-disabled={isLtGuest}
              className={`transition-all ${
                isLtGuest
                  ? 'text-white/25 cursor-not-allowed'
                  : 'text-white hover:opacity-80 active:scale-95 cursor-pointer'
              }`}
              title={isLtGuest ? t.player.ltGuestLocked : t.player.next}
            >
              <SkipForward size={20} fill="currentColor" />
            </button>

            <button
              type="button"
              onClick={isLtGuest ? undefined : cycleRepeat}
              disabled={isLtGuest}
              aria-disabled={isLtGuest}
              className={`relative flex flex-col items-center justify-center p-1.5 rounded-md transition-colors ${
                isLtGuest
                  ? 'text-white/25 cursor-not-allowed'
                  : repeatMode !== 'off'
                  ? 'text-white bg-white/15 font-bold cursor-pointer'
                  : 'text-white/40 hover:text-white cursor-pointer'
              }`}
              title={isLtGuest ? t.player.ltGuestLocked : `Repeat: ${repeatMode}`}
            >
              {repeatMode === 'one' ? <Repeat1 size={16} /> : <Repeat size={16} />}
              {repeatMode !== 'off' && !isLtGuest && (
                <span className="absolute -bottom-1 w-1 h-1 rounded-full bg-white" />
              )}
            </button>
          </div>

          <PlaybackProgressBar variant="fullscreen" />
        </div>

        <div className="flex items-center justify-end gap-3 w-1/4 min-w-[180px] text-white/70">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleMute}
              className="hover:text-white transition-colors cursor-pointer"
              title={isMuted ? 'Unmute' : 'Mute'}
            >
              {isMuted || volume === 0 ? (
                <VolumeX size={18} />
              ) : volume < 0.5 ? (
                <Volume1 size={18} />
              ) : (
                <Volume2 size={18} />
              )}
            </button>
            <div className="relative w-24 flex items-center group h-6 cursor-pointer">
              <div className="w-full h-1 bg-white/20 rounded-full overflow-hidden group-hover:h-1.5 transition-all">
                <div
                  className="h-full bg-white rounded-full transition-colors"
                  style={{ width: `${isMuted ? 0 : volume / 0.01}%` }}
                />
              </div>
              <input
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={isMuted ? 0 : volume}
                onChange={handleVolumeChange}
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                title="Volume"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={toggleFullscreenLyrics}
            className="p-2 rounded-full hover:text-white hover:bg-white/10 transition-colors ml-2 cursor-pointer"
            title="Exit Full Screen (Esc)"
          >
            <Minimize2 size={18} />
          </button>
        </div>
      </footer>

      <CoverLightboxModal
        isOpen={isCoverPreviewOpen}
        imageUrl={activeTrack?.artworkUrl}
        title={activeTrack?.title}
        subtitle={activeTrack?.artist}
        onClose={() => setIsCoverPreviewOpen(false)}
      />

      <CoverContextMenu
        isOpen={coverMenu.open}
        x={coverMenu.x}
        y={coverMenu.y}
        imageUrl={activeTrack?.artworkUrl}
        suggestedName={coverSuggestedName}
        forceDark
        onClose={() => setCoverMenu((prev) => ({ ...prev, open: false }))}
      />
    </div>
  );
};
