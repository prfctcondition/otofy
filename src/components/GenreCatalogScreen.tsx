import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  ArrowLeft,
  Play,
  Waves,
  Search,
  Music,
  BookmarkPlus,
  Check,
  Loader2,
  ListMusic,
  Disc3,
} from 'lucide-react';
import type { Track, SearchPlaylistResult } from '../types';
import { usePlayerStore } from '../store/playerStore';
import { useLibraryStore } from '../store/libraryStore';
import { useToastStore } from '../store/toastStore';
import { PlaceholderArtwork } from './PlaceholderArtwork';
import { CoverImage } from './CoverImage';
import { useTranslation } from '../i18n';
import { apiGetGenreTracks } from '../services/musicApiService';
import {
  SUBGENRE_CATEGORIES,
  getSubgenreById,
  getLocalizedSubgenre,
  getLocalizedSubgenreCategories,
  type SubgenreDef,
} from '../data/subgenresCatalog';

export interface GenreCatalogScreenProps {
  onBack: () => void;
  initialGenreId?: string | null;
  onSelectSubgenre?: (subgenre: SubgenreDef) => void;
}

interface CachedSubgenreData {
  tracks: Track[];
  playlists: SearchPlaylistResult[];
}

const MAX_CACHE_ENTRIES = 40;
const subgenreContentCache = new Map<string, CachedSubgenreData>();

function getCachedSubgenre(id: string): CachedSubgenreData | undefined {
  return subgenreContentCache.get(id);
}

function setCachedSubgenre(id: string, data: CachedSubgenreData): void {
  if (subgenreContentCache.has(id)) {
    subgenreContentCache.delete(id);
  }
  subgenreContentCache.set(id, data);
  if (subgenreContentCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = subgenreContentCache.keys().next().value;
    if (oldestKey !== undefined) {
      subgenreContentCache.delete(oldestKey);
    }
  }
}

function matchesSubgenreQuery(subgenre: SubgenreDef, q: string): boolean {
  return (
    subgenre.name.toLowerCase().includes(q) ||
    subgenre.category.toLowerCase().includes(q) ||
    subgenre.tagline.toLowerCase().includes(q) ||
    subgenre.description.toLowerCase().includes(q) ||
    subgenre.tags.some((tag) => tag.toLowerCase().includes(q))
  );
}

function formatTracksShort(template: string | undefined, count: number): string {
  if (!template) return `${count} tracks`;
  return template.includes('{count}')
    ? template.replace('{count}', String(count))
    : `${count} ${template}`;
}

function shuffleArray<T>(items: T[]): T[] {
  const copy: T[] = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function mapRawTracks(rawTracks: any[], subgenre: SubgenreDef): Track[] {
  return rawTracks.map((r, idx) => {
    const src: 'YT' | 'SC' = r.source === 'SC' ? 'SC' : 'YT';
    const sourceId = String(r.sourceId || r.id || `${subgenre.id}-${idx}`);
    return {
      id: `subgenre-${subgenre.id}-${src}-${sourceId}`,
      number: idx + 1,
      title: r.title || `Track ${idx + 1}`,
      artist: r.artist || subgenre.name,
      artists: Array.isArray(r.artists) && r.artists.length > 0 ? r.artists : undefined,
      album: r.album || `${subgenre.name} Station`,
      duration: r.duration || '3:30',
      durationSec: typeof r.durationSec === 'number' && r.durationSec > 0 ? r.durationSec : 210,
      dateAdded: 'Otofy Curated',
      source: src,
      sourceLabel: r.sourceLabel || (src === 'SC' ? 'SoundCloud' : 'YouTube Music'),
      sourceId,
      artworkUrl: r.artworkUrl || r.thumbnail,
      artistBrowseId: r.artistBrowseId,
      artistBrowseIds: r.artistBrowseIds,
      albumBrowseId: r.albumBrowseId,
      externalUrl: r.externalUrl,
      views: r.views,
      playbackCount: r.playbackCount,
      iconName: 'music' as const,
      gradientFrom: subgenre.accentColor,
      gradientTo: '#09090B',
      isLiked: false,
    };
  });
}

function mapRawPlaylists(rawPlaylists: any[]): SearchPlaylistResult[] {
  return rawPlaylists
    .filter((pl) => pl && pl.id && pl.title)
    .map((pl) => {
      const src: 'YT' | 'SC' = pl.source === 'SC' ? 'SC' : 'YT';
      return {
        id: String(pl.id),
        title: String(pl.title),
        creator: pl.creator || (src === 'SC' ? 'SoundCloud' : 'YouTube Music'),
        songCount: typeof pl.songCount === 'number' ? pl.songCount : undefined,
        artworkUrl: pl.artworkUrl,
        source: src,
        sourceLabel: pl.sourceLabel || (src === 'SC' ? 'SoundCloud' : 'YouTube Music'),
      };
    });
}

async function fetchSubgenreContent(subgenre: SubgenreDef): Promise<CachedSubgenreData> {
  const cached = getCachedSubgenre(subgenre.id);
  if (cached) return cached;

  const electronApi = window.electronAPI as any;
  let tracks: Track[] = [];
  let playlists: SearchPlaylistResult[] = [];

  if (electronApi?.getSubgenreContent) {
    const res = await electronApi.getSubgenreContent({
      title: subgenre.name,
      queries: subgenre.searchQueries,
    });
    const rawTracks = Array.isArray(res?.tracks) ? res.tracks : [];
    const rawPlaylists = Array.isArray(res?.playlists) ? res.playlists : [];
    tracks = mapRawTracks(rawTracks, subgenre);
    playlists = mapRawPlaylists(rawPlaylists);
  }

  if (tracks.length === 0) {
    const fallbackQuery = subgenre.searchQueries[0] || subgenre.name;
    const fallbackTracks = await apiGetGenreTracks(fallbackQuery);
    tracks = mapRawTracks(fallbackTracks, subgenre);
  }

  const result: CachedSubgenreData = { tracks, playlists };
  if (tracks.length > 0 || playlists.length > 0) {
    setCachedSubgenre(subgenre.id, result);
  }
  return result;
}

export const GenreCatalogScreen: React.FC<GenreCatalogScreenProps> = ({
  onBack,
  initialGenreId,
  onSelectSubgenre,
}) => {
  const { t, language } = useTranslation();
  const [selectedSubgenre, setSelectedSubgenre] = useState<SubgenreDef | null>(() =>
    initialGenreId ? getSubgenreById(initialGenreId) ?? null : null
  );
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [searchFilter, setSearchFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'ALL' | 'YT' | 'SC'>('ALL');
  const [genreTracks, setGenreTracks] = useState<Track[]>([]);
  const [genrePlaylists, setGenrePlaylists] = useState<SearchPlaylistResult[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [loadingPlaylistId, setLoadingPlaylistId] = useState<string | null>(null);
  const [isSaved, setIsSaved] = useState(false);

  const loadRequestIdRef = useRef(0);

  const playTrack = usePlayerStore((s) => s.playTrack);
  const activeTrack = usePlayerStore((s) => s.activeTrack);
  const libraryStore = useLibraryStore();
  const toastStore = useToastStore();

  const loadContentForSubgenre = useCallback(async (subgenre: SubgenreDef) => {
    const reqId = ++loadRequestIdRef.current;
    setSourceFilter('ALL');
    setIsSaved(false);

    const cached = getCachedSubgenre(subgenre.id);
    if (cached) {
      setGenreTracks(cached.tracks);
      setGenrePlaylists(cached.playlists);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setGenreTracks([]);
    setGenrePlaylists([]);

    try {
      const data = await fetchSubgenreContent(subgenre);
      if (loadRequestIdRef.current !== reqId) return;
      setGenreTracks(data.tracks);
      setGenrePlaylists(data.playlists);
    } catch (err) {
      if (loadRequestIdRef.current !== reqId) return;
      console.warn('[GenreCatalog] Error fetching subgenre content:', err);
    } finally {
      if (loadRequestIdRef.current === reqId) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (initialGenreId) {
      const found = getSubgenreById(initialGenreId) ?? null;
      setSelectedSubgenre(found);
      if (found) {
        loadContentForSubgenre(found);
      }
    }
  }, [initialGenreId, loadContentForSubgenre]);

  const handleOpenSubgenre = (subgenre: SubgenreDef) => {
    setSelectedSubgenre(subgenre);
    onSelectSubgenre?.(subgenre);
    loadContentForSubgenre(subgenre);
  };

  const handleDetailBack = () => {
    if (initialGenreId) {
      onBack();
    } else {
      setSelectedSubgenre(null);
    }
  };

  const localizedGroups = useMemo(
    () => getLocalizedSubgenreCategories(language),
    [language]
  );

  const localizedSelectedSubgenre = useMemo(
    () => (selectedSubgenre ? getLocalizedSubgenre(selectedSubgenre, language) : null),
    [selectedSubgenre, language]
  );

  const filteredGroups = useMemo(() => {
    const q = searchFilter.toLowerCase().trim();
    return localizedGroups
      .filter((group) => selectedCategoryId === 'all' || group.id === selectedCategoryId)
      .map((group) => ({
        ...group,
        items: q
          ? group.items.filter((item) => {
              const base = getSubgenreById(item.id);
              return (
                matchesSubgenreQuery(item, q) ||
                (base ? matchesSubgenreQuery(base, q) : false)
              );
            })
          : group.items,
      }))
      .filter((group) => group.items.length > 0);
  }, [localizedGroups, searchFilter, selectedCategoryId]);

  const displayedTracks = useMemo(() => {
    if (sourceFilter === 'ALL') return genreTracks;
    return genreTracks.filter((track) => track.source === sourceFilter);
  }, [genreTracks, sourceFilter]);

  const sourceCounts = useMemo(() => {
    let yt = 0;
    let sc = 0;
    for (const track of genreTracks) {
      if (track.source === 'SC') sc++;
      else yt++;
    }
    return { all: genreTracks.length, yt, sc };
  }, [genreTracks]);

  const relatedSubgenres = useMemo(() => {
    if (!selectedSubgenre) return [];
    const baseGroup = SUBGENRE_CATEGORIES.find((g) =>
      g.items.some((item) => item.id === selectedSubgenre.id)
    );
    if (!baseGroup) return [];
    const group = localizedGroups.find((g) => g.id === baseGroup.id) || baseGroup;
    return group.items.filter((item) => item.id !== selectedSubgenre.id);
  }, [selectedSubgenre, localizedGroups]);

  const handlePlayWave = () => {
    const pool = displayedTracks.length > 0 ? displayedTracks : genreTracks;
    if (pool.length === 0 || !localizedSelectedSubgenre) return;
    const shuffled = shuffleArray<Track>(pool);
    playTrack(shuffled[0], shuffled);
    toastStore.info(
      (t.catalog.waveToastTitle || '{genre} Wave').replace('{genre}', localizedSelectedSubgenre.name),
      t.catalog.queuedToast.replace('{count}', String(shuffled.length))
    );
  };

  const handlePlayAll = () => {
    const pool = displayedTracks.length > 0 ? displayedTracks : genreTracks;
    if (pool.length === 0 || !localizedSelectedSubgenre) return;
    playTrack(pool[0], pool);
    toastStore.info(
      t.catalog.playingToast.replace('{genre}', localizedSelectedSubgenre.name),
      t.catalog.queuedToast.replace('{count}', String(pool.length))
    );
  };

  const handleQuickPlaySubgenre = async (subgenre: SubgenreDef, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      const data = await fetchSubgenreContent(subgenre);
      if (data.tracks.length > 0) {
        const shuffled = shuffleArray(data.tracks);
        playTrack(shuffled[0], shuffled);
        toastStore.success(
          t.catalog.playingToast.replace('{genre}', subgenre.name),
          t.catalog.queuedToast.replace('{count}', String(shuffled.length))
        );
      } else {
        toastStore.error(
          t.moods.errorTitle || 'Error',
          t.catalog.noTracksFound
        );
      }
    } catch (err) {
      console.warn('[GenreCatalog] Quick play failed:', err);
    }
  };

  const handleSaveToLibrary = async () => {
    if (!localizedSelectedSubgenre || genreTracks.length === 0) return;
    try {
      const wavePlaylistName = (t.catalog.waveToastTitle || '{genre} Wave').replace(
        '{genre}',
        localizedSelectedSubgenre.name
      );
      await libraryStore.createPlaylistFromTracks(wavePlaylistName, genreTracks);
      setIsSaved(true);
      toastStore.success(
        t.catalog.savedToastTitle,
        t.catalog.savedToastBody.replace('{genre}', localizedSelectedSubgenre.name)
      );
    } catch (err) {
      console.warn('[GenreCatalog] Save playlist error:', err);
    }
  };

  const loadPlaylistTracks = async (playlist: SearchPlaylistResult): Promise<Track[]> => {
    if (!window.electronAPI?.getPlaylistTracks) return [];
    const resp = await window.electronAPI.getPlaylistTracks({
      id: playlist.id,
      source: playlist.source,
    });
    if (!resp || !Array.isArray(resp.tracks)) return [];
    return resp.tracks.map((tr: any, i: number) => ({
      id: `online-${playlist.source}-${tr.sourceId || tr.id || i}`,
      number: i + 1,
      title: tr.title || `Track ${i + 1}`,
      artist: tr.artist || playlist.creator,
      artists: tr.artists,
      album: tr.album || playlist.title,
      duration: tr.duration || '0:00',
      durationSec: tr.durationSec || 0,
      dateAdded:
        tr.releaseDate && !isNaN(Date.parse(tr.releaseDate))
          ? new Date(tr.releaseDate).toISOString()
          : new Date().toISOString(),
      releaseDate: tr.releaseDate,
      releaseYear: tr.releaseYear,
      artistBrowseId: tr.artistBrowseId,
      artistBrowseIds: tr.artistBrowseIds,
      albumBrowseId: tr.albumBrowseId,
      externalUrl: tr.externalUrl,
      source: playlist.source,
      sourceLabel: playlist.sourceLabel,
      sourceId: tr.sourceId || tr.id,
      artworkUrl: tr.artworkUrl || playlist.artworkUrl,
      iconName: 'music' as const,
      gradientFrom: playlist.source === 'YT' ? '#DC2626' : '#EA580C',
      gradientTo: '#142347',
      isLiked: false,
    }));
  };

  const handleOpenPlaylist = async (playlist: SearchPlaylistResult) => {
    setLoadingPlaylistId(playlist.id);
    try {
      const tracks = await loadPlaylistTracks(playlist);
      if (tracks.length === 0) {
        toastStore.error(
          t.catalog.emptyPlaylist || 'Empty playlist',
          playlist.title
        );
        return;
      }
      useLibraryStore.getState().setCustomPlaylistView(playlist.title, tracks, {
        creator: playlist.creator,
        artworkUrl: playlist.artworkUrl,
        songCount: tracks.length,
        gradientFrom: playlist.source === 'YT' ? '#DC2626' : '#EA580C',
        gradientTo: '#142347',
        description: `${playlist.sourceLabel} • ${playlist.creator}`,
      });
    } catch (err) {
      console.warn('[GenreCatalog] Failed to open playlist:', err);
    } finally {
      setLoadingPlaylistId(null);
    }
  };

  const handlePlayPlaylist = async (playlist: SearchPlaylistResult, e: React.MouseEvent) => {
    e.stopPropagation();
    setLoadingPlaylistId(playlist.id);
    try {
      const tracks = await loadPlaylistTracks(playlist);
      if (tracks.length > 0) {
        playTrack(tracks[0], tracks);
        toastStore.success(playlist.title, formatTracksShort(t.catalog.tracksShort, tracks.length));
      }
    } catch (err) {
      console.warn('[GenreCatalog] Failed to play playlist:', err);
    } finally {
      setLoadingPlaylistId(null);
    }
  };

  return (
    <div className="flex-1 h-full overflow-y-auto flex flex-col p-5 sm:p-7 relative z-10">
      {!localizedSelectedSubgenre ? (
        /* Directory View */
        <div className="flex flex-col gap-6 max-w-7xl mx-auto w-full pb-20">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-3 mb-1.5">
                <button
                  onClick={onBack}
                  className="p-2 rounded-xl bg-white/80 dark:bg-white/[0.08] hover:bg-white dark:hover:bg-white/[0.14] border border-black/10 dark:border-white/10 text-[#142347] dark:text-white transition-colors shadow-xs flex items-center justify-center cursor-pointer"
                  title={t.catalog.backToHome}
                >
                  <ArrowLeft size={18} />
                </button>
                <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-[#142347] dark:text-white">
                  {t.catalog.title}
                </h1>
              </div>
              <p className="text-xs sm:text-sm font-medium text-[#64748B] dark:text-white/75">
                {t.catalog.directorySubtitle || '45 scenes & subgenres with live YouTube Music + SoundCloud tracks and playlists'}
              </p>
            </div>

            <div className="relative w-full sm:w-72">
              <Search
                size={16}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-[#94A3B8] dark:text-white/40 pointer-events-none"
              />
              <input
                type="text"
                placeholder={t.catalog.filterPlaceholder}
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                className="w-full pl-9 pr-4 py-2 text-xs sm:text-sm rounded-xl bg-white/80 dark:bg-white/[0.06] border border-black/10 dark:border-white/10 text-[#142347] dark:text-white placeholder-[#94A3B8] dark:placeholder-white/40 focus:outline-none focus:ring-2 focus:ring-black/20 dark:focus:ring-white/20 transition-colors shadow-xs"
              />
            </div>
          </div>

          {/* Category Filter Pills */}
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            <button
              onClick={() => setSelectedCategoryId('all')}
              className={`px-3.5 py-1.5 rounded-full text-xs font-bold shrink-0 transition-colors cursor-pointer ${
                selectedCategoryId === 'all'
                  ? 'bg-[#142347] text-white dark:bg-white dark:text-black'
                  : 'bg-white/70 dark:bg-white/[0.07] text-[#475569] dark:text-white/75 hover:bg-white dark:hover:bg-white/[0.12] border border-black/10 dark:border-white/10'
              }`}
            >
              {t.catalog.allScenes || 'All Scenes'}
            </button>
            {localizedGroups.map((group) => (
              <button
                key={group.id}
                onClick={() => setSelectedCategoryId(group.id)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-bold shrink-0 transition-colors cursor-pointer flex items-center gap-1.5 ${
                  selectedCategoryId === group.id
                    ? 'bg-[#142347] text-white dark:bg-white dark:text-black'
                    : 'bg-white/70 dark:bg-white/[0.07] text-[#475569] dark:text-white/75 hover:bg-white dark:hover:bg-white/[0.12] border border-black/10 dark:border-white/10'
                }`}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: group.accentColor }}
                />
                {group.title}
              </button>
            ))}
          </div>

          {/* Grouped Subgenre Grid */}
          {filteredGroups.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-[#64748B] dark:text-white/70">
              <Disc3 size={36} className="mb-2 opacity-50" />
              <p className="text-sm font-medium">{t.catalog.noTracksFound}</p>
            </div>
          ) : (
            <div className="flex flex-col gap-8">
              {filteredGroups.map((group) => (
                <section key={group.id} className="flex flex-col gap-3.5">
                  <div className="flex items-baseline justify-between gap-3">
                    <div>
                      <h2 className="text-lg sm:text-xl font-extrabold tracking-tight text-[#142347] dark:text-white flex items-center gap-2">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: group.accentColor }}
                        />
                        {group.title}
                      </h2>
                      <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5">
                        {group.subtitle}
                      </p>
                    </div>
                    <span className="text-[11px] font-bold text-[#64748B] dark:text-white/50 shrink-0">
                      {group.items.length}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3.5">
                    {group.items.map((subgenre) => (
                      <div
                        key={subgenre.id}
                        onClick={() => handleOpenSubgenre(subgenre)}
                        className="group relative flex flex-col justify-between p-4 rounded-2xl bg-white/80 dark:bg-[#18181C]/90 hover:bg-white dark:hover:bg-[#222228] border border-black/[0.06] dark:border-white/[0.08] hover:border-black/15 dark:hover:border-white/20 shadow-[0_4px_14px_rgba(0,0,0,0.04)] dark:shadow-none cursor-pointer transition-colors duration-150 overflow-hidden min-h-[148px]"
                      >
                        <div
                          className="absolute inset-x-0 top-0 h-1"
                          style={{ backgroundColor: subgenre.accentColor }}
                        />

                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-base font-extrabold text-[#142347] dark:text-white tracking-tight">
                            {subgenre.name}
                          </h3>
                          <span
                            className="text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0"
                            style={{
                              backgroundColor: `${subgenre.accentColor}20`,
                              color: subgenre.accentColor,
                            }}
                          >
                            YT + SC
                          </span>
                        </div>

                        <p className="text-xs text-[#64748B] dark:text-white/70 line-clamp-2 mt-1.5 leading-snug">
                          {subgenre.tagline}
                        </p>

                        <div className="flex items-center justify-between gap-2 mt-3">
                          <div className="flex flex-wrap gap-1 min-w-0">
                            {subgenre.tags.slice(0, 2).map((tag) => (
                              <span
                                key={tag}
                                className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-black/[0.05] dark:bg-white/[0.07] text-[#475569] dark:text-white/70 truncate"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>

                          <button
                            onClick={(e) => handleQuickPlaySubgenre(subgenre, e)}
                            className="w-8 h-8 rounded-full bg-[#142347] text-white dark:bg-white dark:text-black flex items-center justify-center shrink-0 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                            title={t.catalog.playingToast.replace('{genre}', subgenre.name)}
                          >
                            <Play size={13} className="fill-current translate-x-0.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      ) : (
        /* Detail View */
        <div className="flex flex-col gap-6 max-w-6xl mx-auto w-full pb-20">
          <div>
            <button
              onClick={handleDetailBack}
              className="flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-white/80 dark:bg-white/[0.08] hover:bg-white dark:hover:bg-white/[0.14] border border-black/10 dark:border-white/10 text-xs font-bold text-[#142347] dark:text-white transition-colors shadow-xs cursor-pointer"
            >
              <ArrowLeft size={14} />
              {initialGenreId ? (t.catalog.backToMoodsAndGenres || 'Back to Moods & Genres') : t.catalog.backToAll}
            </button>
          </div>

          {/* Hero Banner (no backdrop-blur for smooth GPU rendering) */}
          <div
            className={`relative rounded-3xl overflow-hidden p-6 sm:p-8 bg-gradient-to-br ${localizedSelectedSubgenre.cardGradient} text-white shadow-xl`}
            style={{
              backgroundImage: `linear-gradient(135deg, ${localizedSelectedSubgenre.accentColor} 0%, #11131C 100%)`,
            }}
          >
            <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
              <div className="max-w-2xl">
                <div className="flex items-center gap-2 mb-2.5">
                  <span className="text-[11px] font-bold uppercase tracking-widest text-white/95 bg-black/30 px-3 py-1 rounded-full border border-white/15">
                    {localizedSelectedSubgenre.category}
                  </span>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-white/90 bg-white/15 px-2.5 py-1 rounded-full">
                    {t.catalog.sourceBadgeHybrid || 'YouTube Music + SoundCloud'}
                  </span>
                </div>

                <h1 className="text-3xl sm:text-4xl font-black tracking-tight">
                  {localizedSelectedSubgenre.name}
                </h1>
                <p className="mt-1.5 text-sm sm:text-base font-semibold text-white/95">
                  {localizedSelectedSubgenre.tagline}
                </p>
                <p className="mt-2 text-xs sm:text-sm text-white/80 leading-relaxed max-w-xl">
                  {localizedSelectedSubgenre.description}
                </p>

                <div className="flex flex-wrap gap-1.5 mt-4">
                  {localizedSelectedSubgenre.tags.map((tag) => (
                    <span
                      key={tag}
                      className="text-xs font-semibold px-2.5 py-1 rounded-full bg-black/25 text-white border border-white/20"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  onClick={handlePlayWave}
                  disabled={isLoading || genreTracks.length === 0}
                  className="flex items-center gap-2 px-5 py-2.5 rounded-full bg-white text-black hover:bg-white/90 font-extrabold transition-transform active:scale-95 shadow-lg disabled:opacity-50 text-sm cursor-pointer"
                >
                  <Waves size={17} />
                  {t.catalog.playWave || 'Play Wave'}
                </button>

                <button
                  onClick={handlePlayAll}
                  disabled={isLoading || genreTracks.length === 0}
                  className="flex items-center gap-2 px-4 py-2.5 rounded-full bg-black/30 hover:bg-black/45 border border-white/25 text-white font-bold transition-colors active:scale-95 disabled:opacity-50 text-sm cursor-pointer"
                >
                  <Play size={16} className="fill-white" />
                  {t.catalog.playAll}
                </button>

                <button
                  onClick={handleSaveToLibrary}
                  disabled={isLoading || genreTracks.length === 0 || isSaved}
                  className="flex items-center gap-2 px-4 py-2.5 rounded-full bg-black/25 hover:bg-black/40 border border-white/20 text-white font-bold transition-colors active:scale-95 disabled:opacity-70 text-sm cursor-pointer"
                  title={t.catalog.saveToLibrary}
                >
                  {isSaved ? (
                    <>
                      <Check size={16} />
                      {t.catalog.saved}
                    </>
                  ) : (
                    <>
                      <BookmarkPlus size={16} />
                      {t.catalog.saveToLibrary}
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Live YT + SC Playlists */}
          {(isLoading || genrePlaylists.length > 0) && (
            <section className="flex flex-col gap-3">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-base font-bold text-[#142347] dark:text-white flex items-center gap-2">
                  <ListMusic size={18} style={{ color: localizedSelectedSubgenre.accentColor }} />
                  {t.catalog.curatedPlaylists || 'Curated Playlists'} ({genrePlaylists.length})
                </h2>
              </div>

              {isLoading && genrePlaylists.length === 0 ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
                  {Array.from({ length: 5 }).map((_, idx) => (
                    <div
                      key={idx}
                      className="h-44 rounded-2xl bg-black/[0.04] dark:bg-white/[0.05] animate-pulse"
                    />
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
                  {genrePlaylists.slice(0, 10).map((pl) => {
                    const isPlLoading = loadingPlaylistId === pl.id;
                    return (
                      <div
                        key={`${pl.source}-${pl.id}`}
                        onClick={() => handleOpenPlaylist(pl)}
                        className="group relative flex flex-col p-3 rounded-2xl bg-white/80 dark:bg-[#18181C]/90 hover:bg-white dark:hover:bg-[#222228] border border-black/[0.06] dark:border-white/[0.08] cursor-pointer transition-colors"
                      >
                        <div className="relative aspect-square w-full rounded-xl overflow-hidden bg-slate-900 mb-2.5">
                          <CoverImage
                            src={pl.artworkUrl}
                            alt={pl.title}
                            tier="thumb"
                            className="w-full h-full object-cover"
                            fallback={
                              <PlaceholderArtwork
                                icon="disc"
                                size="100%"
                                rounded="rounded-xl"
                                gradientFrom={localizedSelectedSubgenre.accentColor}
                                gradientTo="#11131C"
                                specularBorder={false}
                              />
                            }
                          />

                          <span
                            className={`absolute top-2 left-2 text-[10px] font-extrabold px-1.5 py-0.5 rounded ${
                              pl.source === 'SC'
                                ? 'bg-orange-500 text-white'
                                : 'bg-red-600 text-white'
                            }`}
                          >
                            {pl.source}
                          </span>

                          <button
                            onClick={(e) => handlePlayPlaylist(pl, e)}
                            disabled={isPlLoading}
                            className="absolute bottom-2 right-2 w-9 h-9 rounded-full bg-[#142347] text-white dark:bg-white dark:text-black flex items-center justify-center shadow-md opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                            title={t.catalog.playAll}
                          >
                            {isPlLoading ? (
                              <Loader2 size={14} className="animate-spin" />
                            ) : (
                              <Play size={14} className="fill-current translate-x-0.5" />
                            )}
                          </button>
                        </div>

                        <p className="text-xs sm:text-sm font-bold text-[#142347] dark:text-white truncate">
                          {pl.title}
                        </p>
                        <p className="text-[11px] text-[#64748B] dark:text-white/65 truncate mt-0.5">
                          {pl.creator}
                          {typeof pl.songCount === 'number' && pl.songCount > 0
                            ? ` • ${formatTracksShort(t.catalog.tracksShort, pl.songCount)}`
                            : ''}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* Hybrid YT + SC Tracklist */}
          <section className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3 px-1">
              <h2 className="text-base font-bold text-[#142347] dark:text-white">
                {t.catalog.genreTracks} ({displayedTracks.length})
              </h2>

              <div className="flex items-center gap-1.5">
                {(['ALL', 'YT', 'SC'] as const).map((filterKey) => {
                  const label =
                    filterKey === 'ALL'
                      ? `${t.catalog.filterAll || 'All'} (${sourceCounts.all})`
                      : filterKey === 'YT'
                        ? `YouTube (${sourceCounts.yt})`
                        : `SoundCloud (${sourceCounts.sc})`;
                  return (
                    <button
                      key={filterKey}
                      onClick={() => setSourceFilter(filterKey)}
                      className={`px-3 py-1 rounded-full text-[11px] font-bold transition-colors cursor-pointer ${
                        sourceFilter === filterKey
                          ? 'bg-[#142347] text-white dark:bg-white dark:text-black'
                          : 'bg-black/[0.05] dark:bg-white/[0.08] text-[#475569] dark:text-white/75 hover:bg-black/10 dark:hover:bg-white/[0.14]'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            {isLoading ? (
              <div className="flex flex-col items-center justify-center py-20 gap-3 text-[#64748B] dark:text-white/80">
                <Loader2 size={32} className="animate-spin" style={{ color: localizedSelectedSubgenre.accentColor }} />
                <p className="text-sm font-medium">{t.catalog.curatingTracks}</p>
              </div>
            ) : displayedTracks.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-[#64748B] dark:text-white/80 rounded-2xl bg-white/60 dark:bg-white/[0.04] border border-black/[0.05] dark:border-white/[0.06]">
                <Music size={36} className="mb-2 opacity-50" />
                <p className="text-sm">{t.catalog.noTracksFound}</p>
              </div>
            ) : (
              <div className="flex flex-col rounded-2xl bg-white/85 dark:bg-[#18181C]/90 border border-black/[0.06] dark:border-white/[0.08] overflow-hidden divide-y divide-black/[0.05] dark:divide-white/[0.05]">
                {displayedTracks.map((track, idx) => {
                  const isCurrent = activeTrack?.id === track.id;
                  return (
                    <div
                      key={track.id}
                      onClick={() => playTrack(track, displayedTracks)}
                      className={`group flex items-center justify-between p-3 sm:px-4 cursor-pointer transition-colors ${
                        isCurrent
                          ? 'bg-indigo-500/10 dark:bg-indigo-500/20'
                          : 'hover:bg-black/[0.03] dark:hover:bg-white/[0.06]'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-6 text-center text-xs font-mono font-bold text-[#94A3B8] dark:text-white/60 group-hover:hidden">
                          {idx + 1}
                        </span>
                        <button
                          className="w-6 h-6 hidden group-hover:flex items-center justify-center text-[#142347] dark:text-white"
                          onClick={(e) => {
                            e.stopPropagation();
                            playTrack(track, displayedTracks);
                          }}
                        >
                          <Play size={14} className="fill-current" />
                        </button>

                        <PlaceholderArtwork
                          icon={track.iconName}
                          imageUrl={track.artworkUrl}
                          source={track.source}
                          sourceId={track.sourceId}
                          gradientFrom={localizedSelectedSubgenre.accentColor}
                          gradientTo="#09090B"
                          size={40}
                          rounded="rounded-lg"
                        />

                        <div className="min-w-0">
                          <p
                            className={`text-xs sm:text-sm font-bold truncate leading-tight ${
                              isCurrent
                                ? 'text-indigo-600 dark:text-indigo-400'
                                : 'text-[#142347] dark:text-white'
                            }`}
                          >
                            {track.title}
                          </p>
                          <p className="text-[11px] sm:text-xs text-[#64748B] dark:text-white/75 truncate leading-tight mt-0.5">
                            {track.artist}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 text-xs font-mono text-[#64748B] dark:text-white/75 shrink-0">
                        <span
                          className={`hidden sm:inline-block px-2 py-0.5 rounded text-[10px] font-sans font-bold ${
                            track.source === 'SC'
                              ? 'bg-orange-500/15 text-orange-600 dark:text-orange-400'
                              : 'bg-red-500/15 text-red-600 dark:text-red-400'
                          }`}
                        >
                          {track.source === 'SC' ? 'SoundCloud' : 'YouTube'}
                        </span>
                        <span>{track.duration}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Related Subgenres in Category */}
          {relatedSubgenres.length > 0 && (
            <section className="flex flex-col gap-2.5 pt-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#64748B] dark:text-white/55">
                {(t.catalog.moreInCategory || 'More in {category}').replace(
                  '{category}',
                  localizedSelectedSubgenre.category
                )}
              </h3>
              <div className="flex flex-wrap gap-2">
                {relatedSubgenres.map((rel) => (
                  <button
                    key={rel.id}
                    onClick={() => handleOpenSubgenre(rel)}
                    className="px-3 py-1.5 rounded-full text-xs font-bold bg-white/80 dark:bg-white/[0.07] hover:bg-white dark:hover:bg-white/[0.14] border border-black/10 dark:border-white/10 text-[#142347] dark:text-white transition-colors flex items-center gap-1.5 cursor-pointer"
                  >
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: rel.accentColor }}
                    />
                    {rel.name}
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
};
