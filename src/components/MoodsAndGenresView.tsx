import React, { useState, useMemo, useEffect } from 'react';
import {
  ArrowLeft,
  Search,
  Sparkles,
  Disc3,
} from 'lucide-react';
import type { MoodsAndGenresSection, MoodOrGenreItem, Track } from '../types';
import { usePlayerStore } from '../store/playerStore';
import { useToastStore } from '../store/toastStore';
import { useTranslation } from '../i18n';
import { apiGetGenreTracks } from '../services/musicApiService';
import {
  consumePendingSubgenreId,
  getSubgenreById,
  getLocalizedSubgenreCategories,
  getNativeCategoryMeta,
  type SubgenreDef,
  type NativeCategoryMeta,
} from '../data/subgenresCatalog';
import { GenreCatalogScreen } from './GenreCatalogScreen';
import { GenreSceneCard } from './GenreSceneCard';

interface MoodsAndGenresViewProps {
  onBack: () => void;
}

const SECTIONS_EN: MoodsAndGenresSection[] = [
  {
    title: 'Moods & moments',
    items: [
      { id: 'en-mm-chill', title: 'Chill', params: '', browseId: '', stripeColor: '#337dff' },
      { id: 'en-mm-commute', title: 'Commute', params: '', browseId: '', stripeColor: '#ffc200' },
      { id: 'en-mm-energize', title: 'Energize', params: '', browseId: '', stripeColor: '#ffc200' },
      { id: 'en-mm-feel-good', title: 'Feel good', params: '', browseId: '', stripeColor: '#00a513' },
      { id: 'en-mm-focus', title: 'Focus', params: '', browseId: '', stripeColor: '#6366f1' },
      { id: 'en-mm-gaming', title: 'Gaming', params: '', browseId: '', stripeColor: '#8b5cf6' },
      { id: 'en-mm-party', title: 'Party', params: '', browseId: '', stripeColor: '#b47bff' },
      { id: 'en-mm-romance', title: 'Romance', params: '', browseId: '', stripeColor: '#e24b00' },
      { id: 'en-mm-sad', title: 'Sad', params: '', browseId: '', stripeColor: '#64748b' },
      { id: 'en-mm-sleep', title: 'Sleep', params: '', browseId: '', stripeColor: '#b47bff' },
      { id: 'en-mm-workout', title: 'Workout', params: '', browseId: '', stripeColor: '#ff8500' },
    ],
  },
  {
    title: 'Genres',
    items: [
      { id: 'en-g-african', title: 'African', params: '', browseId: '', stripeColor: '#00a513' },
      { id: 'en-g-arabic', title: 'Arabic', params: '', browseId: '', stripeColor: '#e24b00' },
      { id: 'en-g-blues', title: 'Blues', params: '', browseId: '', stripeColor: '#337dff' },
      { id: 'en-g-bollywood', title: 'Bollywood & Indian', params: '', browseId: '', stripeColor: '#b47bff' },
      { id: 'en-g-classical', title: 'Classical', params: '', browseId: '', stripeColor: '#7c3aed' },
      { id: 'en-g-country', title: 'Country & Americana', params: '', browseId: '', stripeColor: '#337dff' },
      { id: 'en-g-dance', title: 'Dance & electronic', params: '', browseId: '', stripeColor: '#337dff' },
      { id: 'en-g-decades', title: 'Decades', params: '', browseId: '', stripeColor: '#00a513' },
      { id: 'en-g-folk', title: 'Folk & acoustic', params: '', browseId: '', stripeColor: '#00a513' },
      { id: 'en-g-hip-hop', title: 'Hip-hop', params: '', browseId: '', stripeColor: '#ff8500' },
      { id: 'en-g-indie', title: 'Indie & alternative', params: '', browseId: '', stripeColor: '#0d9488' },
      { id: 'en-g-jazz', title: 'Jazz', params: '', browseId: '', stripeColor: '#337dff' },
      { id: 'en-g-kpop', title: 'K-Pop', params: '', browseId: '', stripeColor: '#b47bff' },
      { id: 'en-g-latin', title: 'Latin', params: '', browseId: '', stripeColor: '#ffc200' },
      { id: 'en-g-metal', title: 'Metal', params: '', browseId: '', stripeColor: '#991b1b' },
      { id: 'en-g-pop', title: 'Pop', params: '', browseId: '', stripeColor: '#ff70c5' },
      { id: 'en-g-rnb', title: 'R&B & soul', params: '', browseId: '', stripeColor: '#b47bff' },
      { id: 'en-g-reggae', title: 'Reggae & caribbean', params: '', browseId: '', stripeColor: '#ffc200' },
      { id: 'en-g-rock', title: 'Rock', params: '', browseId: '', stripeColor: '#e24b00' },
      { id: 'en-g-soundtracks', title: 'Soundtracks & musicals', params: '', browseId: '', stripeColor: '#337dff' },
    ],
  },
];

type CategoryFilterId =
  | 'all'
  | 'bass-dubstep'
  | 'hard-rave'
  | 'electronic-internet'
  | 'rock-metal-alt'
  | 'hiphop-rap'
  | 'moods-moments'
  | 'classic-genres';

interface EnrichedNativeItem extends MoodOrGenreItem {
  displayTitle: string;
  meta: NativeCategoryMeta;
}

interface NormalizedNativeSection {
  id: 'moods-moments' | 'classic-genres';
  title: string;
  subtitle: string;
  accentColor: string;
  items: EnrichedNativeItem[];
}

const FOR_YOU_TITLE_RE = /^(for you|для вас)$/i;
const MOODS_TITLE_RE = /mood|moment|настроен|событ|момент|ánimo|estado|humeur|stimmung|clima|気分|心情/i;

function formatCountLabel(template: string | undefined, count: number, fallbackWord: string): string {
  if (!template) return `${count} ${fallbackWord}`;
  return template.includes('{count}')
    ? template.replace('{count}', String(count))
    : `${count} ${template}`;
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

export const MoodsAndGenresView: React.FC<MoodsAndGenresViewProps> = ({ onBack }) => {
  const { t, language } = useTranslation();
  const [activeSubgenreId, setActiveSubgenreId] = useState<string | null>(null);
  const [liveSections, setLiveSections] = useState<MoodsAndGenresSection[] | null>(null);
  const [selectedFilter, setSelectedFilter] = useState<CategoryFilterId>('all');
  const [loadingItemId, setLoadingItemId] = useState<string | null>(null);
  const [loadingSubgenreId, setLoadingSubgenreId] = useState<string | null>(null);
  const [searchFilter, setSearchFilter] = useState<string>('');

  const playTrack = usePlayerStore((s) => s.playTrack);
  const toastStore = useToastStore();

  useEffect(() => {
    const pendingId = consumePendingSubgenreId();
    if (pendingId && getSubgenreById(pendingId)) {
      setActiveSubgenreId(pendingId);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLiveSections(null);

    const loadNativeSections = async () => {
      try {
        const res = await window.electronAPI?.getMoodsAndGenres?.(language);
        if (!cancelled && Array.isArray(res) && res.length > 0) {
          setLiveSections(res);
        }
      } catch (err) {
        console.warn('[MoodsAndGenresView] Live sections fetch failed, using fallback:', err);
      }
    };

    loadNativeSections();
    return () => {
      cancelled = true;
    };
  }, [language]);

  const normalizedNativeSections: NormalizedNativeSection[] = useMemo(() => {
    const rawSections =
      liveSections && liveSections.length > 0 ? liveSections : SECTIONS_EN;

    const moodsItems: EnrichedNativeItem[] = [];
    const genresItems: EnrichedNativeItem[] = [];
    const seenMoodTitles = new Set<string>();
    const seenGenreTitles = new Set<string>();

    for (const sec of rawSections) {
      const secTitle = (sec.title || '').trim();
      if (FOR_YOU_TITLE_RE.test(secTitle)) {
        continue;
      }

      const isMoodsSection = MOODS_TITLE_RE.test(secTitle);
      const targetItems = isMoodsSection ? moodsItems : genresItems;
      const seenSet = isMoodsSection ? seenMoodTitles : seenGenreTitles;

      for (const item of sec.items || []) {
        const key = item.title.trim().toLowerCase();
        if (!key || seenSet.has(key)) continue;
        seenSet.add(key);
        const meta = getNativeCategoryMeta(item.title, language, item.stripeColor);
        targetItems.push({
          ...item,
          displayTitle: meta.title || item.title,
          meta,
        });
      }
    }

    const result: NormalizedNativeSection[] = [];

    if (moodsItems.length > 0) {
      result.push({
        id: 'moods-moments',
        title: t.moods.moodsAndMoments || 'Moods & Moments',
        subtitle:
          t.moods.moodsAndMomentsDesc ||
          'Vibe-driven stations for focus, workouts, commutes, and late nights',
        accentColor: '#3B82F6',
        items: moodsItems,
      });
    }

    if (genresItems.length > 0) {
      result.push({
        id: 'classic-genres',
        title: t.moods.classicGenres || 'Classic Genres',
        subtitle:
          t.moods.classicGenresDesc ||
          'Essential musical traditions, global sounds, and timeless YouTube Music genres',
        accentColor: '#10B981',
        items: genresItems,
      });
    }

    return result;
  }, [liveSections, language, t]);

  const localizedSubgenreGroups = useMemo(
    () => getLocalizedSubgenreCategories(language),
    [language]
  );

  const filterPills: Array<{ id: CategoryFilterId; label: string; accentColor?: string }> = useMemo(
    () => [
      { id: 'all', label: t.moods.filterAll || t.moods.allMoods || 'All' },
      ...localizedSubgenreGroups.map((group) => ({
        id: group.id as CategoryFilterId,
        label: group.title,
        accentColor: group.accentColor,
      })),
      {
        id: 'moods-moments',
        label: t.moods.moodsAndMoments || 'Moods & Moments',
        accentColor: '#3B82F6',
      },
      {
        id: 'classic-genres',
        label: t.moods.classicGenres || 'Classic Genres',
        accentColor: '#10B981',
      },
    ],
    [t, localizedSubgenreGroups]
  );

  const filteredSubgenreGroups = useMemo(() => {
    if (selectedFilter === 'moods-moments' || selectedFilter === 'classic-genres') return [];
    const q = searchFilter.toLowerCase().trim();

    return localizedSubgenreGroups
      .filter((group) => selectedFilter === 'all' || group.id === selectedFilter)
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
  }, [localizedSubgenreGroups, selectedFilter, searchFilter]);

  const filteredNativeSections = useMemo(() => {
    if (
      selectedFilter !== 'all' &&
      selectedFilter !== 'moods-moments' &&
      selectedFilter !== 'classic-genres'
    ) {
      return [];
    }

    const q = searchFilter.toLowerCase().trim();

    return normalizedNativeSections
      .filter((sec) => selectedFilter === 'all' || sec.id === selectedFilter)
      .map((sec) => ({
        ...sec,
        items: q
          ? sec.items.filter(
              (item) =>
                item.title.toLowerCase().includes(q) ||
                item.displayTitle.toLowerCase().includes(q) ||
                sec.title.toLowerCase().includes(q) ||
                item.meta.description.toLowerCase().includes(q) ||
                item.meta.tags.some((tag) => tag.toLowerCase().includes(q))
            )
          : sec.items,
      }))
      .filter((sec) => sec.items.length > 0);
  }, [normalizedNativeSections, selectedFilter, searchFilter]);

  const handlePlayCategory = async (item: EnrichedNativeItem) => {
    setLoadingItemId(item.id);
    const displayTitle = item.displayTitle || item.title;
    const stationTitle = t.moods.stationStarted || 'Station Started';
    const errorTitle = t.moods.errorTitle || 'Error';
    const noTracksPrefix = t.moods.noTracksFound || 'No tracks found for';

    try {
      const tracks = await apiGetGenreTracks(item.title);
      if (tracks && tracks.length > 0) {
        toastStore.success(stationTitle, `${displayTitle} (${tracks.length})`);
        playTrack(tracks[0], tracks);
      } else {
        toastStore.error(errorTitle, `${noTracksPrefix} «${displayTitle}»`);
      }
    } catch {
      toastStore.error(errorTitle, `${noTracksPrefix} «${displayTitle}»`);
    } finally {
      setLoadingItemId(null);
    }
  };

  const handleQuickPlaySubgenre = async (subgenre: SubgenreDef, e: React.MouseEvent) => {
    e.stopPropagation();
    setLoadingSubgenreId(subgenre.id);
    const stationTitle = t.moods.stationStarted || 'Station Started';
    const errorTitle = t.moods.errorTitle || 'Error';
    const noTracksPrefix = t.moods.noTracksFound || 'No tracks found for';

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
        toastStore.success(stationTitle, `${subgenre.name} (${shuffled.length})`);
        playTrack(shuffled[0], shuffled);
      } else {
        toastStore.error(errorTitle, `${noTracksPrefix} «${subgenre.name}»`);
      }
    } catch {
      toastStore.error(errorTitle, `${noTracksPrefix} «${subgenre.name}»`);
    } finally {
      setLoadingSubgenreId(null);
    }
  };

  if (activeSubgenreId) {
    return (
      <GenreCatalogScreen
        initialGenreId={activeSubgenreId}
        onBack={() => setActiveSubgenreId(null)}
      />
    );
  }

  const hasAnyResults = filteredSubgenreGroups.length > 0 || filteredNativeSections.length > 0;

  return (
    <div
      id="moods-and-genres-view"
      className="@container flex-1 overflow-y-auto px-6 py-6 pb-24 relative select-none bg-transparent text-[#142347] dark:text-white"
    >
      <div className="relative z-10 flex flex-col gap-4 mb-7">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              onClick={onBack}
              className="p-2 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-slate-600 hover:text-slate-900 dark:text-white/70 dark:hover:text-white transition-colors cursor-pointer"
              title={t.moods?.back || t.nav.back}
            >
              <ArrowLeft size={20} />
            </button>
            <div>
              <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#142347] dark:text-white">
                {t.moods?.title || 'Moods & Genres'}
              </h1>
              <p className="text-xs text-slate-500 dark:text-white/60 mt-0.5">
                {t.moods?.subtitle || 'Subgenres, scenes & mood stations powered by YouTube Music + SoundCloud'}
              </p>
            </div>
          </div>

          <div className="relative w-full sm:w-72">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-white/40" />
            <input
              type="text"
              placeholder={t.moods?.searchPlaceholder || 'Filter moods & genres...'}
              value={searchFilter}
              onChange={(e) => setSearchFilter(e.target.value)}
              className="w-full h-9 pl-9 pr-3 rounded-full bg-black/[0.04] hover:bg-black/[0.07] focus:bg-white dark:bg-white/[0.08] dark:hover:bg-white/[0.12] dark:focus:bg-white/[0.16] border border-black/10 dark:border-white/10 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-white/40 focus:outline-none transition-colors shadow-xs"
            />
          </div>
        </div>

        {/* Category Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5 @[640px]:gap-2">
          {filterPills.map((pill) => {
            const isActive = selectedFilter === pill.id;
            return (
              <button
                key={pill.id}
                onClick={() => setSelectedFilter(pill.id)}
                className={`px-3 py-1.5 rounded-full text-xs font-bold shrink-0 transition-colors cursor-pointer flex items-center gap-1.5 ${
                  isActive
                    ? 'bg-[#142347] text-white dark:bg-white dark:text-black shadow-xs'
                    : 'bg-white/75 hover:bg-white dark:bg-white/[0.07] dark:hover:bg-white/[0.13] text-slate-700 dark:text-white/80 border border-black/10 dark:border-white/10'
                }`}
              >
                {pill.accentColor && (
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: pill.accentColor }}
                  />
                )}
                {pill.label}
              </button>
            );
          })}
        </div>
      </div>

      {!hasAnyResults ? (
        <div className="relative z-10 flex flex-col items-center justify-center py-20 text-center text-slate-500 dark:text-white/65 gap-3">
          <Disc3 size={36} className="opacity-50" />
          <p className="text-sm font-medium">
            {t.moods?.noFilterResults || 'No moods, genres, or subgenres matched your filter'}
          </p>
          <button
            onClick={() => {
              setSearchFilter('');
              setSelectedFilter('all');
            }}
            className="px-4 py-1.5 rounded-full text-xs font-bold bg-[#142347] text-white dark:bg-white dark:text-black cursor-pointer"
          >
            {t.moods?.resetFilters || 'Reset filters'}
          </button>
        </div>
      ) : (
        <div className="relative z-10 flex flex-col gap-10">
          {/* Subgenres & Scenes */}
          {filteredSubgenreGroups.length > 0 && (
            <div className="flex flex-col gap-7">
              <div className="flex items-center justify-between border-b border-black/[0.06] dark:border-white/[0.08] pb-2.5">
                <div className="flex items-center gap-2">
                  <Sparkles size={18} className="text-indigo-500 dark:text-indigo-400" />
                  <h2 className="text-lg sm:text-xl font-extrabold tracking-tight text-[#142347] dark:text-white">
                    {t.moods?.subgenresHeading || 'Subgenres & Scenes'}
                  </h2>
                </div>
                <span className="text-xs font-semibold text-slate-500 dark:text-white/55">
                  {formatCountLabel(
                    t.moods?.scenesCount,
                    filteredSubgenreGroups.reduce((acc, g) => acc + g.items.length, 0),
                    'scenes'
                  )}
                </span>
              </div>

              {filteredSubgenreGroups.map((group) => (
                <section key={group.id} className="flex flex-col gap-3">
                  <div className="flex items-baseline justify-between gap-3">
                    <div>
                      <h3 className="text-base sm:text-lg font-extrabold tracking-tight text-[#142347] dark:text-white/95 flex items-center gap-2">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: group.accentColor }}
                        />
                        {group.title}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-white/55 mt-0.5">
                        {group.subtitle}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 @[520px]:grid-cols-2 @[820px]:grid-cols-3 @[1080px]:grid-cols-4 gap-3">
                    {group.items.map((subgenre) => (
                      <GenreSceneCard
                        key={subgenre.id}
                        title={subgenre.name}
                        description={subgenre.tagline}
                        tags={subgenre.tags.slice(0, 3)}
                        accentColor={subgenre.accentColor}
                        iconId={subgenre.id}
                        showIcon
                        isLoading={loadingSubgenreId === subgenre.id}
                        onClick={() => setActiveSubgenreId(subgenre.id)}
                        onPlay={(e) => handleQuickPlaySubgenre(subgenre, e)}
                        playTitle={(t.moods?.playItem || 'Play {title}').replace('{title}', subgenre.name)}
                      />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}

          {/* Native YT Music Moods & Moments + Classic Genres Sections */}
          {filteredNativeSections.length > 0 && (
            <div className="flex flex-col gap-7">
              <div className="flex items-center justify-between border-b border-black/[0.06] dark:border-white/[0.08] pb-2.5">
                <div className="flex items-center gap-2">
                  <Disc3 size={18} className="text-emerald-500 dark:text-emerald-400" />
                  <h2 className="text-lg sm:text-xl font-extrabold tracking-tight text-[#142347] dark:text-white">
                    {t.moods?.moodsAndClassicHeading || 'Moods & Classic Genres'}
                  </h2>
                </div>
                <span className="text-xs font-semibold text-slate-500 dark:text-white/55">
                  {formatCountLabel(
                    t.moods?.categoriesCount,
                    filteredNativeSections.reduce((acc, s) => acc + s.items.length, 0),
                    'categories'
                  )}
                </span>
              </div>

              {filteredNativeSections.map((sec) => (
                <section key={sec.id} className="flex flex-col gap-3">
                  <div className="flex items-baseline justify-between gap-3">
                    <div>
                      <h3 className="text-base sm:text-lg font-extrabold tracking-tight text-[#142347] dark:text-white/95 flex items-center gap-2">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: sec.accentColor }}
                        />
                        {sec.title}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-white/55 mt-0.5">
                        {sec.subtitle}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 @[520px]:grid-cols-2 @[820px]:grid-cols-3 @[1080px]:grid-cols-4 gap-3">
                    {sec.items.map((item) => (
                      <GenreSceneCard
                        key={item.id}
                        title={item.displayTitle}
                        description={item.meta.description}
                        tags={item.meta.tags.slice(0, 3)}
                        accentColor={item.meta.accentColor}
                        iconId={item.meta.iconKey || item.title}
                        showIcon
                        isLoading={loadingItemId === item.id}
                        onClick={() => handlePlayCategory(item)}
                        onPlay={(e) => {
                          e.stopPropagation();
                          handlePlayCategory(item);
                        }}
                        playTitle={(t.moods?.playItem || 'Play {title}').replace('{title}', item.displayTitle)}
                      />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
