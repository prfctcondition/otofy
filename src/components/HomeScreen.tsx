import React, { useState, useMemo, useEffect, useRef } from 'react';
import { CoverImage } from './CoverImage';
import { GenreSceneCard } from './GenreSceneCard';
import {
  Play,
  Pause,
  Heart,
  Sparkles,
  Music,
  Compass,
  Waves,
  History,
  Loader2,
  Shuffle,
  ChevronLeft,
  ChevronRight,
  ArrowRight,
  SlidersHorizontal,
} from 'lucide-react';
import {
  QUICK_ACCESS_ITEMS,
  type QuickAccessItem,
  type StationItem,
  type MadeForYouItem,
} from '../data/homeData';
import {
  getSubgenreById,
  getLocalizedSubgenre,
  HOME_FEATURED_GENRES,
  setPendingSubgenreId,
  type SubgenreDef,
} from '../data/subgenresCatalog';
import { getGenreIcon } from '../data/genreIcons';
import type { Track } from '../types';
import { useTranslation } from '../i18n';
import { useSettingsStore } from '../store/settingsStore';
import { usePlayerStore } from '../store/playerStore';
import { useLibraryStore } from '../store/libraryStore';
import { useToastStore } from '../store/toastStore';
import { apiGetGenreTracks } from '../services/musicApiService';
import { generateWaveTracks, invalidateWaveCache, getCachedWave, WAVE_PLAYLIST_ID } from '../services/waveService';
import {
  loadWeeklyGenreMixes,
  isMixExpired,
  generateWeeklyGenreMix,
  refreshMixTitlesForLanguage,
  type WeeklyGenreMix,
} from '../services/weeklyGenreMixService';

const SYSTEM_QUICK_ACCESS_IDS = new Set(['qa-liked', 'qa-discover', 'qa-history']);
const TRENDING_SUBGENRE_IDS = ['hyperpop', 'hardstyle', 'hardtekk', 'breakcore'] as const;
const TRENDING_IDS = new Set<string>(TRENDING_SUBGENRE_IDS);

interface HomeScreenProps {
  onSelectCollection: (itemOrTitle: QuickAccessItem | string, playlistId?: string) => void;
  onPlayCollection?: (itemOrTitle: QuickAccessItem | string, playlistId?: string) => void;
  onOpenStation?: (station: StationItem) => void;
  onPlayStation?: (station: StationItem) => void;
  onOpenMix?: (mix: MadeForYouItem) => void;
  onPlayMix?: (mix: MadeForYouItem) => void;
  onShowAll?: () => void;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  onSelectCollection,
  onPlayCollection,
  onShowAll,
}) => {
  const { t, language } = useTranslation();

  const favoriteArtists = useSettingsStore((s) => s.favoriteArtists) || [];
  const favoriteArtistAvatars = useSettingsStore((s) => s.favoriteArtistAvatars);
  const favoriteGenres = useSettingsStore((s) => s.favoriteGenres) || [];
  const setIsOnboardingModalOpen = useSettingsStore((s) => s.setIsOnboardingModalOpen);
  const setIsGenrePickerModalOpen = useSettingsStore((s) => s.setIsGenrePickerModalOpen);
  const setIsWaveGeneratingModalOpen = useSettingsStore((s) => s.setIsWaveGeneratingModalOpen);

  const playTrack = usePlayerStore((s) => s.playTrack);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const currentTrack = usePlayerStore((s) => s.activeTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const setCustomPlaylistView = useLibraryStore((s) => s.setCustomPlaylistView);
  const likedCount = useLibraryStore(
    (s) => s.playlists.find((p) => p.id === 'pl-liked')?.songCount ?? 0
  );

  const toastSuccess = useToastStore((s) => s.success);
  const toastError = useToastStore((s) => s.error);

  const [isWaveLoading, setIsWaveLoading] = useState<boolean>(false);
  const [loadingSceneId, setLoadingSceneId] = useState<string | null>(null);
  const [weeklyMixes, setWeeklyMixes] = useState<Record<string, WeeklyGenreMix>>(() =>
    refreshMixTitlesForLanguage(loadWeeklyGenreMixes(), language)
  );
  const [loadingWeeklyIds, setLoadingWeeklyIds] = useState<Record<string, boolean>>({});
  const weeklyCarouselRef = useRef<HTMLDivElement | null>(null);

  const scrollWeeklyCarousel = (direction: 'left' | 'right') => {
    const el = weeklyCarouselRef.current;
    if (!el) return;
    const step = el.clientWidth + 14;
    el.scrollBy({ left: direction === 'left' ? -step : step, behavior: 'smooth' });
  };

  // Re-localize weekly mix titles when language changes
  useEffect(() => {
    setWeeklyMixes((prev) => refreshMixTitlesForLanguage(prev, language));
  }, [language]);

  // Silent 7-day PC-date check & staggered background generation for any number of favoriteGenres
  useEffect(() => {
    if (favoriteGenres.length === 0) return;
    let cancelled = false;
    const stored = loadWeeklyGenreMixes();

    const missing = favoriteGenres.filter((id) => !stored[id]);
    const expired = favoriteGenres.filter((id) => stored[id] && isMixExpired(stored[id]));

    if (missing.length > 0) {
      setLoadingWeeklyIds((prev) => {
        const next = { ...prev };
        for (const id of missing) next[id] = true;
        return next;
      });
    }

    const runQueue = async () => {
      // Generate missing mixes first in gentle batches of 3 so we never spam YouTube
      for (let i = 0; i < missing.length; i += 3) {
        if (cancelled) return;
        const batch = missing.slice(i, i + 3);
        await Promise.all(
          batch.map(async (genreId) => {
            const mix = await generateWeeklyGenreMix(genreId, language);
            if (cancelled) return;
            if (mix) setWeeklyMixes((prev) => ({ ...prev, [genreId]: mix }));
            setLoadingWeeklyIds((prev) => ({ ...prev, [genreId]: false }));
          })
        );
      }

      // Silently refresh 7-day expired mixes in batches of 2 while keeping old cards visible
      for (let i = 0; i < expired.length; i += 2) {
        if (cancelled) return;
        const batch = expired.slice(i, i + 2);
        await Promise.all(
          batch.map(async (genreId) => {
            const mix = await generateWeeklyGenreMix(genreId, language);
            if (cancelled || !mix) return;
            setWeeklyMixes((prev) => ({ ...prev, [genreId]: mix }));
          })
        );
      }
    };

    void runQueue();

    return () => {
      cancelled = true;
    };
  }, [favoriteGenres, language]);

  const handleOpenWeeklyMix = (mix: WeeklyGenreMix) => {
    setCustomPlaylistView(mix.title, mix.tracks, {
      id: `weekly-genre-${mix.genreId}`,
      type: 'Playlist',
      creator: 'Otofy Weekly',
      artworkUrl: mix.coverArtworks[0],
      description: `${mix.genreLabel} · ${mix.subtitle}`,
      iconName: 'sparkles',
      gradientFrom: '#1E293B',
      gradientTo: '#142347',
    });
  };

  const activeQueueContextId = usePlayerStore((s) => s.activeQueueContextId);

  const isMixActive = (mix: WeeklyGenreMix): boolean => {
    if (!currentTrack || mix.tracks.length === 0) return false;
    if (activeQueueContextId !== null) {
      return activeQueueContextId === `weekly-genre-${mix.genreId}`;
    }
    return mix.tracks.some(
      (tr) =>
        tr.id === currentTrack.id ||
        (Boolean(tr.sourceId) && Boolean(currentTrack.sourceId) && tr.sourceId === currentTrack.sourceId)
    );
  };

  const handlePlayWeeklyMix = (mix: WeeklyGenreMix, e: React.MouseEvent) => {
    e.stopPropagation();
    if (isMixActive(mix)) {
      togglePlay();
      return;
    }
    if (mix.tracks.length > 0) {
      usePlayerStore.getState().setActiveQueueContextId(`weekly-genre-${mix.genreId}`);
      void playTrack(mix.tracks[0], mix.tracks, 'playlist');
    }
  };

  const quickAccessItems = useMemo(
    () => QUICK_ACCESS_ITEMS.filter((item) => SYSTEM_QUICK_ACCESS_IDS.has(item.id)),
    []
  );

  const trendingScenes = useMemo(
    () =>
      TRENDING_SUBGENRE_IDS.map((id) => getSubgenreById(id))
        .filter((sub): sub is SubgenreDef => Boolean(sub))
        .map((sub) => getLocalizedSubgenre(sub, language)),
    [language]
  );

  const compactGenres = useMemo(
    () =>
      HOME_FEATURED_GENRES.filter((item) => !TRENDING_IDS.has(item.id))
        .slice(0, 12)
        .map((tile) => ({
          ...tile,
          category: getLocalizedSubgenre(tile.id, language).category,
        })),
    [language]
  );

  const getQuickAccessTitle = (item: QuickAccessItem) => {
    if (item.id === 'qa-liked') return t.library.likedSongs;
    if (item.id === 'qa-history') return t.home.history;
    if (item.id === 'qa-discover') return t.home.discoverWeekly;
    return item.title;
  };

  const getQuickAccessSubtitle = (item: QuickAccessItem) => {
    if (item.id === 'qa-liked') {
      return `${likedCount} ${t.library.tracksCount}`;
    }
    if (item.id === 'qa-discover') {
      return t.home.weeklyMixSubtitle;
    }
    if (item.id === 'qa-history') {
      return t.home.historySubtitle;
    }
    return item.subtitle || '';
  };

  const openWavePlaylistView = (tracks: Track[]) => {
    const waveName = t.wave?.title || 'My Wave';
    setCustomPlaylistView(waveName, tracks, {
      id: WAVE_PLAYLIST_ID,
      type: 'Playlist',
      creator: 'Otofy',
      description: `${t.wave?.artistsPrefix || 'Based on: '}${favoriteArtists.join(', ')}`,
      iconName: 'waves',
      gradientFrom: '#1E293B',
      gradientTo: '#142347',
    });
  };

  const handleOpenWaveView = async () => {
    if (favoriteArtists.length === 0) {
      setIsOnboardingModalOpen(true);
      return;
    }

    const cached = getCachedWave(favoriteArtists);
    if (cached && cached.length > 0) {
      openWavePlaylistView(cached);
      return;
    }

    setIsWaveLoading(true);
    try {
      const tracks = await generateWaveTracks(favoriteArtists);
      if (tracks && tracks.length > 0) {
        openWavePlaylistView(tracks);
      }
    } catch (e) {
      console.warn('[HomeScreen] Failed to open My Wave tracks:', e);
      toastError(t.moods.errorTitle, 'Failed to load My Wave');
    } finally {
      setIsWaveLoading(false);
    }
  };

  const handleWaveClick = async (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (favoriteArtists.length === 0) {
      setIsOnboardingModalOpen(true);
      return;
    }
    setIsWaveLoading(true);
    const stationTitle = t.wave?.stationStarted || 'My Wave started';
    const waveName = t.wave?.title || 'My Wave';

    try {
      const tracks = await generateWaveTracks(favoriteArtists);
      if (tracks && tracks.length > 0) {
        openWavePlaylistView(tracks);
        usePlayerStore.getState().setActiveQueueContextId(WAVE_PLAYLIST_ID);
        await playTrack(tracks[0], tracks);
        toastSuccess(stationTitle, `${waveName} (${tracks.length})`);
      }
    } catch (e) {
      console.warn('[HomeScreen] My wave failed:', e);
      toastError(t.moods.errorTitle, 'Failed to load My Wave');
    } finally {
      setIsWaveLoading(false);
    }
  };

  const handleRemixWave = () => {
    if (favoriteArtists.length === 0) {
      setIsOnboardingModalOpen(true);
      return;
    }
    invalidateWaveCache();
    setIsWaveGeneratingModalOpen(true);
  };

  const handleOpenSubgenreById = (subgenreId: string) => {
    setPendingSubgenreId(subgenreId);
    onShowAll?.();
  };

  const handlePlaySubgenre = async (subgenre: SubgenreDef, e: React.MouseEvent) => {
    e.stopPropagation();
    setLoadingSceneId(subgenre.id);
    const stationTitle = t.moods.stationStarted;
    const errorTitle = t.moods.errorTitle;
    const noTracksPrefix = t.moods.noTracksFound;

    try {
      const electronApi = window.electronAPI as any;
      let tracks: Track[] = [];

      if (electronApi?.getSubgenreContent) {
        const res = await electronApi.getSubgenreContent({
          title: subgenre.name,
          queries: subgenre.searchQueries,
        });
        const raw = Array.isArray(res?.tracks) ? res.tracks : [];
        tracks = raw.map((r: any, idx: number) => {
          const src: 'YT' | 'SC' = r.source === 'SC' ? 'SC' : 'YT';
          const sourceId = String(r.sourceId || r.id || `${subgenre.id}-${idx}`);
          return {
            id: `subgenre-${subgenre.id}-${src}-${sourceId}`,
            number: idx + 1,
            title: r.title || `Track ${idx + 1}`,
            artist: r.artist || subgenre.name,
            artists: Array.isArray(r.artists) ? r.artists : undefined,
            album: r.album || `${subgenre.name} Station`,
            duration: r.duration || '3:30',
            durationSec: typeof r.durationSec === 'number' && r.durationSec > 0 ? r.durationSec : 210,
            dateAdded: 'Otofy Curated',
            source: src,
            sourceLabel: r.sourceLabel || (src === 'SC' ? 'SoundCloud' : 'YouTube Music'),
            sourceId,
            artworkUrl: r.artworkUrl || r.thumbnail,
            iconName: 'music',
            gradientFrom: subgenre.accentColor,
            gradientTo: '#09090B',
            isLiked: false,
          };
        });
      }

      if (tracks.length === 0) {
        tracks = await apiGetGenreTracks(subgenre.searchQueries[0] || subgenre.name);
      }

      if (tracks.length > 0) {
        const shuffled = [...tracks].sort(() => Math.random() - 0.5);
        usePlayerStore.getState().setActiveQueueContextId(`subgenre-${subgenre.id}`);
        toastSuccess(stationTitle, `${subgenre.name} (${shuffled.length})`);
        await playTrack(shuffled[0], shuffled);
      } else {
        toastError(errorTitle, `${noTracksPrefix} «${subgenre.name}»`);
      }
    } catch {
      toastError(errorTitle, `${noTracksPrefix} «${subgenre.name}»`);
    } finally {
      setLoadingSceneId(null);
    }
  };

  const renderQuickAccessIcon = (item: QuickAccessItem) => {
    switch (item.icon) {
      case 'heart':
        return <Heart size={20} className="text-white fill-white dark:text-black dark:fill-black" />;
      case 'sparkles':
        return <Sparkles size={20} className="text-white dark:text-black" />;
      case 'history':
        return <History size={20} className="text-white dark:text-black" />;
      default:
        return <Music size={20} className="text-white dark:text-black" />;
    }
  };

  return (
    <div
      id="home-screen-view"
      className="flex-1 overflow-y-auto px-4 @[560px]:px-6 py-5 pb-8 relative z-20 select-none bg-[#EEF2F7]/90 dark:bg-[#000000] @container"
    >
      <div className="w-full flex flex-col gap-4 @[760px]:gap-5 @[1100px]:gap-6">
        {/* 1. HERO CENTERPIECE: MY WAVE */}
        <section id="my-wave-hero-section" className="relative z-10">
          <div
            onClick={handleOpenWaveView}
            className="relative min-h-[156px] @[780px]:min-h-[192px] rounded-3xl bg-white/95 hover:bg-white dark:bg-gradient-to-br dark:from-[#121214] dark:via-[#0A0A0C] dark:to-[#050507] dark:hover:from-[#161619] dark:hover:via-[#0D0D10] dark:hover:to-[#070709] border border-slate-200/90 hover:border-slate-300 dark:border-white/[0.08] dark:hover:border-white/15 p-5 @[780px]:p-6 @[1100px]:p-7 shadow-[0_8px_28px_rgba(15,23,42,0.06),inset_0_1px_1.5px_rgba(255,255,255,0.95)] dark:shadow-[0_14px_40px_rgba(0,0,0,0.65)] flex flex-row items-center justify-between gap-3 @[780px]:gap-5 @[1100px]:gap-6 group transition-colors duration-200 cursor-pointer"
          >
            <div className="relative z-10 flex items-center gap-3.5 @[760px]:gap-5 min-w-0 flex-1">
              <div className="relative w-14 h-14 @[560px]:w-16 @[560px]:h-16 @[1100px]:w-20 @[1100px]:h-20 shrink-0 rounded-2xl bg-[#142347] text-white dark:bg-white dark:text-black flex items-center justify-center shadow-lg dark:shadow-[0_6px_24px_rgba(255,255,255,0.14)] overflow-hidden transition-transform duration-200 group-hover:scale-[1.03]">
                <Waves size={30} className="@[1100px]:w-[34px] @[1100px]:h-[34px]" />
              </div>

              <div className="flex flex-col min-w-0 flex-1">
                <div className="flex items-center gap-2 mb-1.5 @[780px]:mb-2 flex-wrap">
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black tracking-wider uppercase bg-[#142347]/[0.06] text-[#142347] border border-[#142347]/10 dark:bg-white/[0.08] dark:text-white/90 dark:border-white/10 whitespace-nowrap shrink-0">
                    {t.wave?.badge || 'Personal Stream'}
                  </span>
                  {favoriteArtists.length > 0 && (
                    <span className="hidden @[560px]:inline text-[11px] text-[#64748B] dark:text-white/55 font-semibold whitespace-nowrap truncate">
                      {favoriteArtists.length} {t.wave?.artistsCount || 'favorite artists'}
                    </span>
                  )}
                </div>

                <h1 className="text-2xl @[780px]:text-3xl @[1100px]:text-4xl font-black text-[#142347] dark:text-white tracking-tight leading-[1.15] py-0.5 truncate">
                  {t.wave?.title || 'My Wave'}
                </h1>

                <p
                  className="text-xs @[760px]:text-sm text-[#475569] dark:text-white/70 max-w-3xl leading-normal truncate mt-0.5 @[780px]:mt-1"
                  title={
                    favoriteArtists.length > 0
                      ? `${t.wave?.artistsPrefix || 'Based on: '}${favoriteArtists.join(', ')}`
                      : (t.wave?.subtitle || 'Endless music flow tailored to your personal taste')
                  }
                >
                  {favoriteArtists.length > 0
                    ? `${t.wave?.artistsPrefix || 'Based on: '}${favoriteArtists.slice(0, 4).join(', ')}${favoriteArtists.length > 4 ? (t.wave?.andOthers || ' and others') : ''}`
                    : (t.wave?.subtitle || 'Endless music flow tailored to your personal taste')}
                </p>

                {favoriteArtists.length > 0 && (
                  <div className="flex items-center gap-1.5 mt-2.5 @[780px]:mt-3 pt-0.5 flex-wrap">
                    {favoriteArtists.slice(0, 4).map((artistName) => {
                      const avatar = favoriteArtistAvatars?.[artistName];
                      return (
                        <div
                          key={artistName}
                          className="inline-flex items-center gap-1.5 pl-1 pr-2.5 py-0.5 rounded-full bg-slate-100/90 dark:bg-white/[0.05] border border-slate-200/80 dark:border-white/[0.08] max-w-[156px]"
                        >
                          {avatar ? (
                            <CoverImage
                              src={avatar}
                              alt={artistName}
                              tier="thumb"
                              className="h-4 w-4 rounded-full object-cover shrink-0"
                            />
                          ) : (
                            <span className="h-4 w-4 rounded-full bg-[#142347]/10 dark:bg-white/10 flex items-center justify-center shrink-0">
                              <Music size={10} className="text-[#142347] dark:text-white/75" />
                            </span>
                          )}
                          <span className="text-[11px] font-semibold text-[#142347] dark:text-white/85 truncate">
                            {artistName}
                          </span>
                        </div>
                      );
                    })}
                    {favoriteArtists.length > 4 && (
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold text-[#64748B] dark:text-white/55 bg-slate-100/80 dark:bg-white/[0.05] border border-slate-200/70 dark:border-white/[0.08]">
                        +{favoriteArtists.length - 4}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="relative z-10 flex items-center flex-nowrap gap-2 @[780px]:gap-2.5 justify-end shrink-0">
              {favoriteArtists.length > 0 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleRemixWave();
                  }}
                  disabled={isWaveLoading}
                  className="w-10 h-10 p-0 @[780px]:w-auto @[780px]:px-4 rounded-xl bg-slate-100 hover:bg-slate-200/80 text-[#142347] border border-slate-200/90 dark:bg-white/[0.08] dark:hover:bg-white/[0.14] dark:text-white/90 dark:hover:text-white dark:border-white/10 text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 shrink-0"
                  title={t.wave?.remixDesc || 'Remix My Wave with fresh tracks'}
                  aria-label={t.wave?.remix || 'Remix'}
                >
                  <Shuffle size={15} className="text-slate-600 dark:text-white/75 shrink-0" />
                  <span className="hidden @[780px]:inline">{t.wave?.remix || 'Remix'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsOnboardingModalOpen(true);
                }}
                className="w-10 h-10 p-0 @[780px]:w-auto @[780px]:px-4 rounded-xl bg-slate-100 hover:bg-slate-200/80 text-[#142347] border border-slate-200/90 dark:bg-white/[0.08] dark:hover:bg-white/[0.14] dark:text-white/90 dark:hover:text-white dark:border-white/10 text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 shrink-0"
                title={t.wave?.tune || 'Tune'}
                aria-label={t.wave?.tune || 'Tune'}
              >
                <Sparkles size={15} className="text-slate-600 dark:text-white/75 shrink-0" />
                <span className="hidden @[780px]:inline">{t.wave?.tune || 'Tune'}</span>
              </button>

              <button
                id="play-my-wave-btn"
                type="button"
                onClick={handleWaveClick}
                disabled={isWaveLoading}
                className="h-10 @[780px]:h-11 @[1100px]:h-12 px-4 @[780px]:px-6 @[1100px]:px-7 rounded-2xl bg-[#142347] text-white hover:bg-[#101b38] dark:bg-white dark:text-black dark:hover:bg-white/90 active:scale-95 transition-all font-extrabold text-sm @[1100px]:text-base flex items-center gap-2 shadow-[0_6px_20px_rgba(20,35,71,0.22)] dark:shadow-[0_6px_24px_rgba(255,255,255,0.2)] cursor-pointer shrink-0"
                title={t.wave?.listen || 'Listen'}
              >
                {isWaveLoading ? (
                  <Loader2 size={18} className="animate-spin text-white dark:text-black" />
                ) : (
                  <Play size={18} className="fill-white text-white dark:fill-black dark:text-black translate-x-0.5" />
                )}
                <span className="hidden @[440px]:inline">{t.wave?.listen || 'Listen'}</span>
              </button>
            </div>
          </div>
        </section>

        {/* 2. QUICK ACCESS STRIP (3 system cards: Liked Songs, Discover Weekly, History) */}
        <section id="quick-access-section" className="relative z-10">
          <div className="grid grid-cols-1 @[560px]:grid-cols-3 gap-3 @[1100px]:gap-4">
            {quickAccessItems.map((item) => {
              const title = getQuickAccessTitle(item);
              const subtitle = getQuickAccessSubtitle(item);
              return (
                <div
                  key={item.id}
                  id={`quick-access-${item.id}`}
                  onClick={() => onSelectCollection(item, item.playlistId)}
                  className="group relative h-16 rounded-2xl bg-white/95 hover:bg-white dark:bg-[#0D0D0F] dark:hover:bg-[#151518] border border-slate-200/90 hover:border-slate-300 dark:border-white/[0.08] dark:hover:border-white/15 shadow-[0_2px_10px_rgba(15,23,42,0.04)] hover:shadow-md flex items-center overflow-hidden cursor-pointer transition-colors duration-150"
                >
                  <div className="w-16 h-16 shrink-0 flex items-center justify-center relative overflow-hidden bg-[#142347] text-white dark:bg-white dark:text-black">
                    <div className="relative z-10">{renderQuickAccessIcon(item)}</div>
                  </div>

                  <div className="flex-1 min-w-0 px-3.5">
                    <div
                      className="text-[13px] @[760px]:text-sm font-bold text-[#142347] dark:text-white truncate group-hover:text-black dark:group-hover:text-white transition-colors tracking-tight"
                      title={title}
                    >
                      {title}
                    </div>
                    {subtitle && (
                      <div
                        className="text-[11px] text-[#64748B] dark:text-white/50 truncate min-w-0 mt-0.5"
                        title={subtitle}
                      >
                        {subtitle}
                      </div>
                    )}
                  </div>

                  <div className="pr-3 shrink-0">
                    <div className="relative w-8 h-8 flex items-center justify-center">
                      <ChevronRight
                        size={16}
                        className="text-slate-400 dark:text-white/40 transition-opacity duration-150 group-hover:opacity-0"
                      />
                      <button
                        id={`play-qa-${item.id}`}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (onPlayCollection) {
                            onPlayCollection(item, item.playlistId);
                          } else {
                            onSelectCollection(item, item.playlistId);
                          }
                        }}
                        className="absolute inset-0 w-8 h-8 rounded-full bg-[#142347] text-white hover:bg-[#101b38] dark:bg-white dark:text-black dark:hover:bg-white/90 flex items-center justify-center opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 hover:scale-105 active:scale-95 transition-all duration-150 cursor-pointer shadow-sm"
                        title={t.moods.playItem.replace('{title}', title)}
                        aria-label={t.moods.playItem.replace('{title}', title)}
                      >
                        <Play size={13} className="fill-white text-white dark:fill-black dark:text-black translate-x-0.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* 2.5 WEEKLY GENRE PICKS (Generated from favoriteGenres, silently refreshed every 7 days) */}
        <section id="home-weekly-genre-picks-section" className="relative z-10">
          <div className="flex items-center justify-between mb-2.5">
            <div className="flex items-center gap-2">
              <h2 className="text-base @[760px]:text-lg font-bold tracking-tight text-[#142347] dark:text-white">
                {language === 'ru' ? 'Подборки недели' : 'Weekly Picks for You'}
              </h2>
              {favoriteGenres.length > 0 && (
                <span className="text-[11px] font-semibold text-[#64748B] dark:text-white/45 hidden @[560px]:inline">
                  {language === 'ru' ? '· Обновляются раз в 7 дней' : '· Refreshed every 7 days'}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {favoriteGenres.length > 4 && (
                <div className="flex items-center gap-1 mr-1">
                  <button
                    type="button"
                    onClick={() => scrollWeeklyCarousel('left')}
                    className="w-7 h-7 rounded-full bg-white/90 dark:bg-white/[0.08] hover:bg-white dark:hover:bg-white/[0.15] border border-slate-200/80 dark:border-white/10 text-[#142347] dark:text-white flex items-center justify-center transition-colors cursor-pointer"
                    aria-label="Scroll left"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => scrollWeeklyCarousel('right')}
                    className="w-7 h-7 rounded-full bg-white/90 dark:bg-white/[0.08] hover:bg-white dark:hover:bg-white/[0.15] border border-slate-200/80 dark:border-white/10 text-[#142347] dark:text-white flex items-center justify-center transition-colors cursor-pointer"
                    aria-label="Scroll right"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={() => setIsGenrePickerModalOpen(true)}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-[#64748B] dark:text-white/75 hover:text-[#142347] dark:hover:text-white px-2.5 py-1 rounded-full hover:bg-white/80 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
              >
                <SlidersHorizontal size={12} />
                <span>{language === 'ru' ? 'Настроить жанры' : 'Edit Genres'}</span>
              </button>
            </div>
          </div>

          {favoriteGenres.length === 0 ? (
            <button
              type="button"
              onClick={() => setIsGenrePickerModalOpen(true)}
              className="w-full p-4 rounded-2xl bg-white/95 hover:bg-white dark:bg-[#0D0D0F] dark:hover:bg-[#151518] border border-slate-200/90 hover:border-slate-300 dark:border-white/[0.08] dark:hover:border-white/15 flex items-center justify-between gap-4 text-left transition-colors cursor-pointer shadow-[0_2px_10px_rgba(15,23,42,0.03)]"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-11 h-11 rounded-xl bg-[#142347]/[0.07] dark:bg-white/[0.08] text-[#142347] dark:text-white flex items-center justify-center shrink-0">
                  <Sparkles size={19} />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-[#142347] dark:text-white truncate">
                    {language === 'ru'
                      ? 'Выберите любимые жанры для еженедельных подборок'
                      : 'Pick your favorite genres for weekly mixes'}
                  </div>
                  <div className="text-xs text-[#64748B] dark:text-white/55 truncate mt-0.5">
                    {language === 'ru'
                      ? 'Otofy будет собирать персональные плейлисты с обложками популярных артистов каждые 7 дней'
                      : 'Otofy curates fresh genre playlists with top artist artwork every 7 days'}
                  </div>
                </div>
              </div>
              <span className="px-3.5 py-1.5 rounded-full text-xs font-bold bg-[#142347] dark:bg-white text-white dark:text-black shrink-0">
                {language === 'ru' ? 'Выбрать' : 'Choose'}
              </span>
            </button>
          ) : (
            <div
              ref={weeklyCarouselRef}
              className={
                favoriteGenres.length === 1
                  ? 'grid grid-cols-1 gap-3.5'
                  : favoriteGenres.length === 2
                    ? 'grid grid-cols-1 @[480px]:grid-cols-2 gap-3.5'
                    : favoriteGenres.length === 3
                      ? 'grid grid-cols-1 @[640px]:grid-cols-3 gap-3.5'
                      : favoriteGenres.length === 4
                        ? 'grid grid-cols-1 @[480px]:grid-cols-2 @[960px]:grid-cols-4 gap-3.5'
                        : 'flex items-stretch gap-3.5 overflow-x-auto scrollbar-none snap-x snap-mandatory pb-1'
              }
            >
              {favoriteGenres.map((genreId) => {
                const mix = weeklyMixes[genreId];
                const isLoadingThis = loadingWeeklyIds[genreId] && !mix;
                const carouselCardClass =
                  favoriteGenres.length > 4
                    ? 'w-full @[480px]:w-[calc((100%-14px)/2)] @[760px]:w-[calc((100%-28px)/3)] @[1100px]:w-[calc((100%-42px)/4)] shrink-0 snap-start'
                    : '';

                if (isLoadingThis || !mix) {
                  return (
                    <div
                      key={genreId}
                      className={`${carouselCardClass} rounded-2xl bg-white/95 dark:bg-[#0D0D0F] border border-slate-200/90 dark:border-white/[0.08] p-3.5 flex flex-col gap-3 animate-pulse`}
                    >
                      <div className="h-40 @[1100px]:h-44 rounded-xl bg-black/[0.06] dark:bg-white/[0.06]" />
                      <div className="space-y-1.5">
                        <div className="h-3.5 w-2/3 rounded bg-black/[0.08] dark:bg-white/[0.08]" />
                        <div className="h-3 w-4/5 rounded bg-black/[0.05] dark:bg-white/[0.05]" />
                      </div>
                    </div>
                  );
                }

                const mainCover = mix.coverArtworks[0];
                const secondaryCovers = mix.coverArtworks.slice(1, 3);
                const GenreIcon = getGenreIcon(genreId);

                return (
                  <div
                    key={genreId}
                    onClick={() => handleOpenWeeklyMix(mix)}
                    className={`${carouselCardClass} group relative rounded-2xl bg-white/95 hover:bg-white dark:bg-[#0D0D0F] dark:hover:bg-[#151518] border border-slate-200/90 hover:border-slate-300 dark:border-white/[0.08] dark:hover:border-white/15 shadow-[0_2px_10px_rgba(15,23,42,0.04)] hover:shadow-md overflow-hidden cursor-pointer transition-all duration-150 flex flex-col`}
                  >
                    {/* Visual Artist Artwork Cover Stage (taller high-res preview) */}
                    <div className="relative h-40 @[1100px]:h-44 w-full overflow-hidden bg-[#142347] dark:bg-[#16161B]">
                      {mainCover ? (
                        <CoverImage
                          src={mainCover}
                          alt={mix.title}
                          tier="full"
                          className="w-full h-full object-cover object-[center_25%] group-hover:scale-105 transition-transform duration-300"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-white/30">
                          <GenreIcon className="w-12 h-12" />
                        </div>
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-black/10" />

                      {/* Genre pill top-left */}
                      <span className="absolute top-3 left-3 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-black/55 backdrop-blur-md text-white/95">
                        <GenreIcon className="w-3 h-3 shrink-0" />
                        <span>{mix.genreLabel}</span>
                      </span>

                      {/* Overlapping popular artist mini-artworks bottom-left */}
                      {secondaryCovers.length > 0 && (
                        <div className="absolute bottom-3 left-3 flex items-center -space-x-1.5">
                          {secondaryCovers.map((artUrl, idx) => (
                            <div
                              key={idx}
                              className="w-8 h-8 rounded-lg overflow-hidden ring-2 ring-black/60 shadow-sm bg-black/40"
                            >
                              <CoverImage
                                src={artUrl}
                                alt=""
                                tier="thumb"
                                className="w-full h-full object-cover"
                              />
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Hover Play / Pause button bottom-right */}
                      {(() => {
                        const mixActive = isMixActive(mix);
                        const mixPlaying = mixActive && isPlaying;
                        return (
                          <button
                            type="button"
                            onClick={(e) => handlePlayWeeklyMix(mix, e)}
                            title={mixPlaying ? 'Pause' : t.moods.playItem.replace('{title}', mix.title)}
                            className={`absolute bottom-3 right-3 w-10 h-10 rounded-full bg-white text-[#142347] dark:text-black flex items-center justify-center shadow-lg hover:scale-105 active:scale-95 transition-all duration-150 cursor-pointer ${
                              mixActive
                                ? 'opacity-100 translate-y-0'
                                : 'opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0'
                            }`}
                          >
                            {mixPlaying ? (
                              <Pause size={16} className="fill-current" />
                            ) : (
                              <Play size={16} className="fill-current translate-x-0.5" />
                            )}
                          </button>
                        );
                      })()}
                    </div>

                    {/* Editorial Title & Top Artists */}
                    <div className="p-4 flex-1 flex flex-col justify-between gap-1">
                      <h3
                        className="text-sm font-extrabold text-[#142347] dark:text-white tracking-tight truncate leading-snug"
                        title={mix.title}
                      >
                        {mix.title}
                      </h3>
                      <p
                        className="text-xs text-[#64748B] dark:text-white/55 truncate"
                        title={mix.subtitle}
                      >
                        {mix.subtitle}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* 3. TRENDING SCENES (4 rich cards) */}
        <section id="home-trending-scenes-section" className="relative z-10">
          <div className="flex items-center justify-between mb-2.5">
            <div className="flex items-center gap-2">
              <h2 className="text-base @[760px]:text-lg font-bold tracking-tight text-[#142347] dark:text-white">
                {t.home.trending}
              </h2>
            </div>
            <button
              type="button"
              onClick={onShowAll}
              className="inline-flex items-center gap-1 text-xs font-bold text-[#64748B] dark:text-white/75 hover:text-[#142347] dark:hover:text-white px-2.5 py-1 rounded-full hover:bg-white/80 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              <span>{t.home.exploreAll}</span>
              <ArrowRight size={13} />
            </button>
          </div>

          <div className="grid grid-cols-1 @[480px]:grid-cols-2 @[960px]:grid-cols-4 gap-3 @[1100px]:gap-3.5">
            {trendingScenes.map((scene) => (
              <GenreSceneCard
                key={scene.id}
                title={scene.name}
                description={scene.tagline}
                tags={scene.tags}
                accentColor={scene.accentColor}
                accentMode="theme"
                iconId={scene.id}
                showIcon
                isLoading={loadingSceneId === scene.id}
                onClick={() => handleOpenSubgenreById(scene.id)}
                onPlay={(e) => handlePlaySubgenre(scene, e)}
                playTitle={t.moods.playItem.replace('{title}', scene.name)}
              />
            ))}
          </div>
        </section>

        {/* 4. COMPACT MOODS & GENRES (12 tiles = 2x6 / 3x4 / 4x3, zero orphan tiles) */}
        <section id="home-moods-section" className="relative z-10">
          <div className="flex items-center justify-between mb-2.5">
            <div className="flex items-center gap-2">
              <Compass size={18} className="text-slate-700 dark:text-white/75" />
              <h2 className="text-base @[760px]:text-lg font-bold tracking-tight text-[#142347] dark:text-white">
                {t.moods?.title || 'Moods & Genres'}
              </h2>
            </div>
            <button
              type="button"
              onClick={onShowAll}
              className="text-xs font-bold text-[#64748B] dark:text-white/80 hover:text-[#142347] dark:hover:text-white px-3 py-1 rounded-full bg-white/90 dark:bg-white/[0.08] hover:bg-white dark:hover:bg-white/[0.14] border border-slate-200/90 dark:border-white/10 transition-colors cursor-pointer shadow-xs"
            >
              {t.moods?.allMoods || 'All Moods & Genres'}
            </button>
          </div>

          <div className="grid grid-cols-2 @[560px]:grid-cols-3 @[840px]:grid-cols-4 gap-2.5 @[1100px]:gap-3">
            {compactGenres.map((tile) => {
              const TileIcon = getGenreIcon(tile.id);
              return (
                <button
                  key={tile.id}
                  type="button"
                  onClick={() => handleOpenSubgenreById(tile.id)}
                  className="group relative h-12 rounded-xl bg-white/95 hover:bg-white dark:bg-[#0D0D0F] dark:hover:bg-[#151518] border border-slate-200/90 hover:border-slate-300 dark:border-white/[0.08] dark:hover:border-white/15 transition-colors duration-150 cursor-pointer flex items-center px-3 gap-2.5 overflow-hidden shadow-[0_2px_8px_rgba(15,23,42,0.03)] hover:shadow-sm text-left"
                >
                  <div className="w-1.5 h-6 rounded-full shrink-0 bg-[#142347]/20 group-hover:bg-[#142347] dark:bg-white/20 dark:group-hover:bg-white transition-all duration-150 group-hover:scale-y-110" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <TileIcon className="w-4 h-4 shrink-0 text-[#142347]/80 group-hover:text-[#142347] dark:text-white/80 dark:group-hover:text-white transition-colors" />
                      <span className="text-xs @[560px]:text-[13px] font-bold text-[#142347] dark:text-white/95 group-hover:text-black dark:group-hover:text-white truncate leading-tight">
                        {tile.name}
                      </span>
                    </div>
                    <div className="text-[10px] font-medium text-[#64748B] dark:text-white/45 truncate leading-tight">
                      {tile.category}
                    </div>
                  </div>
                  <ChevronRight
                    size={14}
                    className="shrink-0 text-[#64748B] dark:text-white/40 opacity-0 group-hover:opacity-100 group-hover:translate-x-0.5 transition-all"
                  />
                </button>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
};
