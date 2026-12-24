import { create } from 'zustand';
import type { SearchResult, SearchPlaylistResult, SearchSourceFilter } from '../types';
import { cleanArtistAndTitle } from '../utils/trackUtils';
import { parseOtofyShareLink } from '../services/shareCodeService';

export type SearchFilterMode = 'clean' | 'raw';
export type SearchResolvedType = 'track' | 'playlist' | 'artist' | 'search';

interface SearchState {
  query: string;
  contentType: 'tracks' | 'playlists';
  sourceFilter: SearchSourceFilter;
  filterMode: SearchFilterMode;
  results: SearchResult[];
  playlistResults: SearchPlaylistResult[];
  playlistCard?: SearchPlaylistResult;
  resolvedType?: SearchResolvedType;
  artistCard?: {
    name: string;
    avatarUrl?: string;
    subtitle?: string;
    browseId?: string;
    externalUrl?: string;
    source?: 'YT' | 'SC';
  };
  isSearching: boolean;
  hasSearched: boolean;
}

interface SearchActions {
  search: (
    query: string,
    sourceOverride?: SearchSourceFilter,
    typeOverride?: 'tracks' | 'playlists',
    filterModeOverride?: SearchFilterMode
  ) => Promise<void>;
  setQuery: (query: string) => void;
  setSourceFilter: (sourceFilter: SearchSourceFilter) => void;
  setFilterMode: (filterMode: SearchFilterMode) => void;
  setContentType: (contentType: 'tracks' | 'playlists') => void;
  clearResults: () => void;
}

let latestSearchRequestId = 0;
let searchAbortController: AbortController | null = null;

export const useSearchStore = create<SearchState & SearchActions>()((set, get) => ({
  query: '',
  contentType: 'tracks',
  sourceFilter: 'ALL',
  filterMode: 'clean',
  results: [],
  playlistResults: [],
  playlistCard: undefined,
  resolvedType: undefined,
  artistCard: undefined,
  isSearching: false,
  hasSearched: false,

  search: async (query, sourceOverride, typeOverride, filterModeOverride) => {
    if (searchAbortController) {
      searchAbortController.abort();
    }
    searchAbortController = new AbortController();
    const abortSignal = searchAbortController.signal;
    const reqId = ++latestSearchRequestId;

    const isStale = () =>
      reqId !== latestSearchRequestId ||
      abortSignal.aborted ||
      get().query.trim().toLowerCase() !== query.trim().toLowerCase();

    if (!query.trim()) {
      set({
        results: [],
        playlistResults: [],
        artistCard: undefined,
        playlistCard: undefined,
        resolvedType: undefined,
        isSearching: false,
        hasSearched: false,
      });
      return;
    }

    // Intercept pasted Otofy share links (https://.../share.html#p=... or #t=... or otofy://...)
    const parsedShare = parseOtofyShareLink(query);
    if (parsedShare && typeof window !== 'undefined') {
      set({
        query: '',
        results: [],
        playlistResults: [],
        artistCard: undefined,
        playlistCard: undefined,
        resolvedType: undefined,
        isSearching: false,
        hasSearched: false,
      });
      window.dispatchEvent(new CustomEvent('otofy:open-share-link', { detail: parsedShare }));
      return;
    }

    const activeFilter = sourceOverride || get().sourceFilter;
    const activeType = typeOverride || get().contentType;
    const activeFilterMode = filterModeOverride || get().filterMode;

    // Preserve previous results while refreshing to avoid flashy clearing
    set({ query, isSearching: true });

    // Handle Playlists Search
    if (activeType === 'playlists') {
      try {
        if (window.electronAPI?.searchPlaylists) {
          const playlists = await window.electronAPI.searchPlaylists(query, activeFilter);
          if (isStale()) return;
          set({
            playlistResults: Array.isArray(playlists) ? playlists : [],
            playlistCard: undefined,
            resolvedType: 'search',
            isSearching: false,
            hasSearched: true,
          });
          return;
        }

        // Fallback to public SoundCloud search if SC or ALL
        if (activeFilter === 'ALL' || activeFilter === 'SC') {
          const clientId = 'y7xP5e50k2cT7Uo3n30zG6jPffV4d00B';
          const scRes = await fetch(
            `https://api-v2.soundcloud.com/search/playlists_without_albums?q=${encodeURIComponent(query)}&client_id=${clientId}&limit=20`,
            { signal: abortSignal }
          );
          if (isStale()) return;
          if (scRes.ok) {
            const scData = await scRes.json();
            if (isStale()) return;
            const playlists: SearchPlaylistResult[] = (scData.collection || []).map((p: any) => ({
              id: String(p.id),
              title: p.title || 'SoundCloud Playlist',
              creator: p.user?.username || 'SoundCloud',
              songCount: p.track_count,
              artworkUrl: (p.artwork_url || p.user?.avatar_url || '').replace('-large.', '-t500x500.'),
              source: 'SC' as const,
              sourceLabel: 'SoundCloud',
            }));
            set({
              playlistResults: playlists,
              playlistCard: undefined,
              resolvedType: 'search',
              isSearching: false,
              hasSearched: true,
            });
            return;
          }
        }

        if (isStale()) return;
        set({ playlistResults: [], playlistCard: undefined, resolvedType: 'search', isSearching: false, hasSearched: true });
        return;
      } catch (err: any) {
        if (err?.name === 'AbortError' || isStale()) return;
        console.error('[Search Playlists] Failed:', err);
        set({ playlistResults: [], isSearching: false, hasSearched: true });
        return;
      }
    }

    // Handle Tracks Search
    try {
      // 1. If Electron IPC is available
      const searchMusicApi = (window.electronAPI as any)?.searchMusic;
      if (searchMusicApi) {
        const resp = await searchMusicApi(query, activeFilter, activeFilterMode);
        if (isStale()) return;
        if (resp && typeof resp === 'object' && 'results' in resp) {
          const results = (resp.results || []).map((r: any) => {
            const { title, artist } = cleanArtistAndTitle(r.title, r.artist);
            return { ...r, title, artist };
          });
          if (isStale()) return;
          set({
            results,
            artistCard: resp.artistCard,
            playlistCard: resp.playlistCard,
            resolvedType: resp.resolvedType || 'search',
            isSearching: false,
            hasSearched: true,
          });
        } else if (Array.isArray(resp)) {
          const results = resp.map((r: any) => {
            const { title, artist } = cleanArtistAndTitle(r.title, r.artist);
            return { ...r, title, artist };
          });
          if (isStale()) return;
          set({
            results,
            artistCard: undefined,
            playlistCard: undefined,
            resolvedType: 'search',
            isSearching: false,
            hasSearched: true,
          });
        } else {
          if (isStale()) return;
          set({
            results: [],
            artistCard: undefined,
            playlistCard: undefined,
            resolvedType: 'search',
            isSearching: false,
            hasSearched: true,
          });
        }
        return;
      }

      // 2. If running via Vite dev server
      try {
        const res = await fetch(
          `/api/music/search?q=${encodeURIComponent(query)}&source=${activeFilter}&mode=${activeFilterMode}`,
          { signal: abortSignal }
        );
        if (isStale()) return;
        if (res.ok) {
          const data = await res.json();
          if (isStale()) return;
          if (data && typeof data === 'object' && 'results' in data) {
            const results = (data.results || []).map((r: any) => {
              const { title, artist } = cleanArtistAndTitle(r.title, r.artist);
              return { ...r, title, artist };
            });
            if (isStale()) return;
            set({
              results,
              artistCard: data.artistCard,
              playlistCard: data.playlistCard,
              resolvedType: data.resolvedType || 'search',
              isSearching: false,
              hasSearched: true,
            });
            return;
          } else if (Array.isArray(data) && data.length > 0) {
            const results = data.map((r: any) => {
              const { title, artist } = cleanArtistAndTitle(r.title, r.artist);
              return { ...r, title, artist };
            });
            if (isStale()) return;
            set({
              results,
              artistCard: undefined,
              playlistCard: undefined,
              resolvedType: 'search',
              isSearching: false,
              hasSearched: true,
            });
            return;
          }
        }
      } catch (e: any) {
        if (e?.name === 'AbortError') return;
        // Fall through to public client-side fallback
      }

      if (isStale()) return;

      // 3. Client-side fallback to SoundCloud public API v2 (only if ALL or SC)
      if (activeFilter === 'ALL' || activeFilter === 'SC') {
        const clientId = 'y7xP5e50k2cT7Uo3n30zG6jPffV4d00B';
        const scRes = await fetch(
          `https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(query)}&client_id=${clientId}&limit=15`,
          { signal: abortSignal }
        );
        if (isStale()) return;
        if (scRes.ok) {
          const scData = await scRes.json();
          if (isStale()) return;
          const results: SearchResult[] = (scData.collection || []).map((t: any) => {
            const durSec = Math.round((t.duration || 0) / 1000);
            const mins = Math.floor(durSec / 60);
            const secs = Math.floor(durSec % 60);
            const rawArtist =
              t.publisher_metadata?.artist ||
              t.publisher_metadata?.album_artist ||
              t.user?.username;
            const { title, artist } = cleanArtistAndTitle(t.title || 'Untitled', rawArtist);

            return {
              id: String(t.id),
              title,
              artist,
              album: t.publisher_metadata?.album_title || 'SoundCloud',
              duration: `${mins}:${secs.toString().padStart(2, '0')}`,
              durationSec: durSec,
              source: 'SC' as const,
              sourceLabel: 'SoundCloud',
              sourceId: String(t.id),
              artworkUrl: (t.artwork_url || t.user?.avatar_url || '').replace('-large.', '-t500x500.'),
            };
          });
          if (isStale()) return;
          set({
            results,
            artistCard: undefined,
            playlistCard: undefined,
            resolvedType: 'search',
            isSearching: false,
            hasSearched: true,
          });
          return;
        }
      }

      if (isStale()) return;
      set({
        results: [],
        artistCard: undefined,
        playlistCard: undefined,
        resolvedType: 'search',
        isSearching: false,
        hasSearched: true,
      });
    } catch (err: any) {
      if (err?.name === 'AbortError' || isStale()) return;
      console.error('[Search] Failed:', err);
      set({ results: [], isSearching: false, hasSearched: true });
    }
  },

  setQuery: (query) => set({ query }),
  setSourceFilter: (sourceFilter) => {
    set({ sourceFilter });
    const currentQuery = get().query;
    if (currentQuery && currentQuery.trim()) {
      get().search(currentQuery, sourceFilter);
    }
  },
  setFilterMode: (filterMode) => {
    set({ filterMode });
    const currentQuery = get().query;
    if (currentQuery && currentQuery.trim()) {
      get().search(currentQuery, undefined, undefined, filterMode);
    }
  },
  setContentType: (contentType) => {
    set({ contentType });
    const currentQuery = get().query;
    if (currentQuery && currentQuery.trim()) {
      get().search(currentQuery, undefined, contentType);
    }
  },
  clearResults: () => {
    if (searchAbortController) {
      searchAbortController.abort();
      searchAbortController = null;
    }
    latestSearchRequestId++;
    set({
      results: [],
      playlistResults: [],
      artistCard: undefined,
      playlistCard: undefined,
      resolvedType: undefined,
      isSearching: false,
      hasSearched: false,
      query: '',
    });
  },
}));

export default useSearchStore;
