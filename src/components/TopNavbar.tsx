import React, { useRef, useState, useEffect } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Home,
  Search,
  Languages,
  Cloud,
  Settings,
  X,
  Minus,
  Square,
  Copy,
  Sun,
  Moon,
  Compass, BarChart2,
} from 'lucide-react';
import { ViewportMode } from '../types';
import { useSearchStore } from '../store/searchStore';
import { useLibraryStore } from '../store/libraryStore';
import { useCloudAccountStore } from '../store/cloudAccountStore';
import { useThemeStore } from '../store/themeStore';
import { useTranslation } from '../i18n';
import { LanguageDropdown } from './LanguageDropdown';
import { UserProfileDropdown } from './UserProfileDropdown';
import { BackgroundActivityBadge } from './BackgroundActivityBadge';

interface TopNavbarProps {
  viewportMode: ViewportMode;
  onToggleViewport: (mode: ViewportMode) => void;
  currentView: 'home' | 'playlist' | 'search' | 'catalog' | 'settings' | string;
  onNavigateHome: () => void;
  onNavigateCatalog?: () => void;
  onNavigateStats?: () => void;
  onNavigateBack: () => void;
  canGoBack: boolean;
  canGoForward?: boolean;
  onNavigateForward?: () => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
}

export const TopNavbar: React.FC<TopNavbarProps> = ({
  viewportMode,
  onToggleViewport,
  currentView,
  onNavigateHome,
  onNavigateCatalog,
  onNavigateStats,
  onNavigateBack,
  canGoBack,
  canGoForward = false,
  onNavigateForward,
  searchQuery,
  onSearchChange,
}) => {
  const { t } = useTranslation();
  const searchStore = useSearchStore();
  const searchTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const [isMaximized, setIsMaximized] = useState<boolean>(false);
  const { theme, toggleTheme } = useThemeStore();
  const cloudUser = useCloudAccountStore((s) => s.user);
  const [osUserAvatar, setOsUserAvatar] = useState<string | null>(null);
  const [osUserName, setOsUserName] = useState<string>('User');
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState<boolean>(false);
  const [isLanguageMenuOpen, setIsLanguageMenuOpen] = useState<boolean>(false);

  const isElectron = typeof window !== 'undefined' && Boolean(window.electronAPI);

  useEffect(() => {
    if (isElectron && window.electronAPI?.getUserProfile) {
      window.electronAPI.getUserProfile().then((profile) => {
        if (profile?.avatarUrl) {
          setOsUserAvatar(profile.avatarUrl);
        }
        if (profile?.username) {
          setOsUserName(profile.username);
        }
      }).catch(() => {});
    }
  }, [isElectron]);

  useEffect(() => {
    if (isElectron && window.electronAPI?.isMaximized) {
      window.electronAPI.isMaximized().then((max) => setIsMaximized(Boolean(max)));
    }
    if (isElectron && window.electronAPI?.onWindowState) {
      return window.electronAPI.onWindowState((max) => setIsMaximized(max));
    }
  }, [isElectron]);

  const handleMinimize = () => window.electronAPI?.windowControl('minimize');
  const handleMaximize = () => window.electronAPI?.windowControl('maximize');
  const handleClose = () => window.electronAPI?.windowControl('close');

  useEffect(() => {
    return () => {
      if (searchTimeoutRef.current) {
        clearTimeout(searchTimeoutRef.current);
      }
    };
  }, []);

  const MUSIC_URL_PASTE_PATTERN =
    /(?:youtube\.com|youtu\.be|music\.youtube\.com|soundcloud\.com|open\.spotify\.com)/i;

  const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const query = e.target.value;
    onSearchChange(query);
    searchStore.setQuery(query);

    if (searchTimeoutRef.current) {
      clearTimeout(searchTimeoutRef.current);
      searchTimeoutRef.current = null;
    }

    if (!query.trim()) {
      searchStore.clearResults();
      return;
    }

    searchTimeoutRef.current = setTimeout(() => {
      searchStore.search(query.trim());
    }, 220);
  };

  const handleSearchPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pastedText = e.clipboardData?.getData('text')?.trim() || '';
    if (!pastedText || !MUSIC_URL_PASTE_PATTERN.test(pastedText)) {
      return;
    }

    // Immediate 0ms trigger when pasting a music URL
    e.preventDefault();
    if (searchTimeoutRef.current) {
      clearTimeout(searchTimeoutRef.current);
      searchTimeoutRef.current = null;
    }

    const inputEl = e.currentTarget;
    const start = inputEl.selectionStart ?? inputEl.value.length;
    const end = inputEl.selectionEnd ?? inputEl.value.length;
    const nextValue =
      start === 0 && end === inputEl.value.length
        ? pastedText
        : inputEl.value.slice(0, start) + pastedText + inputEl.value.slice(end);

    onSearchChange(nextValue);
    searchStore.setQuery(nextValue);
    if (nextValue.trim()) {
      searchStore.search(nextValue.trim());
    }
  };

  const handleSearchFocusOrClick = () => {
    const trimmed = searchQuery.trim();
    if (!trimmed) return;
    onSearchChange(searchQuery);
    if (searchStore.results.length === 0 && !searchStore.isSearching) {
      searchStore.search(trimmed);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      if (searchTimeoutRef.current) {
        clearTimeout(searchTimeoutRef.current);
        searchTimeoutRef.current = null;
      }
      if (searchQuery.trim().length > 0) {
        searchStore.search(searchQuery.trim());
      }
    }
  };

  return (
    <header
      className="h-14 shrink-0 px-4 flex items-center justify-between gap-3 select-none bg-white/85 dark:bg-black/95 border-b border-white/80 dark:border-white/10 shadow-[0_4px_16px_rgba(0,0,0,0.04),inset_0_1.2px_1.5px_rgba(255,255,255,0.95)] dark:shadow-[0_4px_24px_rgba(0,0,0,0.8)] z-30"
      style={{ WebkitAppRegion: 'drag' as any }}
    >
      <div className="flex items-center gap-2" style={{ WebkitAppRegion: 'no-drag' as any }}>
        <div className="flex items-center gap-1 text-[#64748B] dark:text-white/80">
          <button
            id="nav-back-button"
            onClick={onNavigateBack}
            disabled={!canGoBack}
            className={`p-1.5 rounded-full transition-all duration-150 ${
              canGoBack
                ? 'hover:bg-white/60 dark:hover:bg-white/10 hover:text-[#142347] dark:hover:text-white cursor-pointer text-[#142347] dark:text-white'
                : 'text-[#94A3B8]/40 dark:text-white/20 cursor-not-allowed'
            }`}
            title={t.nav.back}
            aria-label={t.nav.back}
          >
            <ChevronLeft size={20} />
          </button>
          <button
            id="nav-forward-button"
            onClick={onNavigateForward}
            disabled={!canGoForward}
            className={`p-1.5 rounded-full transition-all duration-150 ${
              canGoForward
                ? 'hover:bg-white/60 dark:hover:bg-white/10 hover:text-[#142347] dark:hover:text-white cursor-pointer text-[#142347] dark:text-white'
                : 'text-[#94A3B8]/40 dark:text-white/20 cursor-not-allowed'
            }`}
            title={t.nav.forward}
            aria-label={t.nav.forward}
          >
            <ChevronRight size={20} />
          </button>
        </div>

        <button
          id="nav-home-button"
          onClick={onNavigateHome}
          className={`w-9 h-9 shrink-0 rounded-full flex items-center justify-center p-0 leading-none border transition-all ${
            currentView === 'home'
              ? 'bg-white dark:bg-white/15 text-[#142347] dark:text-white border-white dark:border-white/20 shadow-[0_4px_12px_rgba(0,0,0,0.08),inset_0_1px_1.5px_rgba(255,255,255,1)] dark:shadow-none ring-2 ring-black/20 dark:ring-white/30'
              : 'bg-white/65 dark:bg-white/[0.06] hover:bg-white/85 dark:hover:bg-white/[0.12] text-[#64748B] dark:text-white/80 hover:text-[#142347] dark:hover:text-white border-white/95 dark:border-white/10 shadow-[0_2px_8px_rgba(0,0,0,0.05),inset_0_1px_1.5px_rgba(255,255,255,1)] dark:shadow-none'
          }`}
          title={t.nav.home}
          aria-label={t.nav.home}
        >
          <Home size={18} className="shrink-0" />
        </button>

        <button
          id="nav-explore-button"
          onClick={onNavigateCatalog}
          className={`w-9 h-9 shrink-0 rounded-full flex items-center justify-center p-0 leading-none border transition-all ${
            currentView === 'catalog'
              ? 'bg-white dark:bg-white/15 text-[#142347] dark:text-white border-white dark:border-white/20 shadow-[0_4px_12px_rgba(0,0,0,0.08),inset_0_1px_1.5px_rgba(255,255,255,1)] dark:shadow-none ring-2 ring-black/20 dark:ring-white/30'
              : 'bg-white/65 dark:bg-white/[0.06] hover:bg-white/85 dark:hover:bg-white/[0.12] text-[#64748B] dark:text-white/80 hover:text-[#142347] dark:hover:text-white border-white/95 dark:border-white/10 shadow-[0_2px_8px_rgba(0,0,0,0.05),inset_0_1px_1.5px_rgba(255,255,255,1)] dark:shadow-none'
          }`}
          title={t.moods?.title || 'Moods & Genres'}
          aria-label={t.moods?.title || 'Moods & Genres'}
        >
          <Compass size={18} className="shrink-0" />
        </button>

        <button
          id="nav-stats-button"
          onClick={onNavigateStats}
          className={`w-9 h-9 shrink-0 rounded-full flex items-center justify-center p-0 leading-none border transition-all ${
            currentView === 'stats'
              ? 'bg-white dark:bg-white/15 text-[#142347] dark:text-white border-white dark:border-white/20 shadow-[0_4px_12px_rgba(0,0,0,0.08),inset_0_1px_1.5px_rgba(255,255,255,1)] dark:shadow-none ring-2 ring-black/20 dark:ring-white/30'
              : 'bg-white/65 dark:bg-white/[0.06] hover:bg-white/85 dark:hover:bg-white/[0.12] text-[#64748B] dark:text-white/80 hover:text-[#142347] dark:hover:text-white border-white/95 dark:border-white/10 shadow-[0_2px_8px_rgba(0,0,0,0.05),inset_0_1px_1.5px_rgba(255,255,255,1)] dark:shadow-none'
          }`}
          title={t.stats?.title || 'Listening Stats'}
          aria-label={t.stats?.title || 'Listening Stats'}
        >
          <BarChart2 size={18} className="shrink-0" />
        </button>
      </div>

      <div className="flex-1 max-w-xl mx-auto flex items-center gap-2" style={{ WebkitAppRegion: 'no-drag' as any }}>
        <div className="relative flex items-center flex-1 h-10 px-3.5 rounded-full bg-white/80 dark:bg-white/[0.06] hover:bg-white/90 dark:hover:bg-white/[0.09] focus-within:bg-white/95 dark:focus-within:bg-white/[0.12] border border-white/90 dark:border-white/10 focus-within:border-[#142347]/30 dark:focus-within:border-white/30 shadow-[inset_0_1px_1.5px_rgba(255,255,255,0.95),0_2px_8px_rgba(0,0,0,0.04)] dark:shadow-none transition-colors duration-200">
          <Search size={17} className="text-[#64748B] dark:text-white/70 shrink-0 mr-2.5" />
          <input
            id="global-search-input"
            type="text"
            value={searchQuery}
            onChange={handleSearchChange}
            onFocus={handleSearchFocusOrClick}
            onClick={handleSearchFocusOrClick}
            onPaste={handleSearchPaste}
            onKeyDown={handleKeyDown}
            placeholder={t.nav.searchPlaceholder}
            className="w-full bg-transparent text-sm text-[#142347] dark:text-white placeholder:text-[#94A3B8] dark:placeholder:text-white/40 focus:outline-none"
          />
          {searchQuery && (
            <button
              onClick={() => {
                if (searchTimeoutRef.current) {
                  clearTimeout(searchTimeoutRef.current);
                  searchTimeoutRef.current = null;
                }
                onSearchChange('');
                searchStore.setQuery('');
                searchStore.clearResults();
              }}
              className="p-1 rounded-full text-[#94A3B8] dark:text-white/70 hover:text-[#142347] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors mr-1 cursor-pointer"
              title={t.nav.clearSearch}
              aria-label={t.nav.clearSearch}
            >
              <X size={15} />
            </button>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2" style={{ WebkitAppRegion: 'no-drag' as any }}>
        {/* Compact Import / Background Matching Progress Pill */}
        <BackgroundActivityBadge />

        {/* Theme Switcher Pill (Smooth Dual-Icon Toggle) */}
        <button
          id="theme-toggle-btn"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            toggleTheme({
              x: rect.left + rect.width / 2,
              y: rect.top + rect.height / 2,
            });
          }}
          className="relative inline-flex items-center w-[54px] h-[28px] px-[2px] py-[1px] rounded-full bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 border border-black/10 dark:border-white/15 transition-all duration-200 cursor-pointer select-none outline-none focus:outline-none focus-visible:outline-none box-border"
          title={theme === 'dark' ? t.nav.themeLight : t.nav.themeDark}
          aria-label="Toggle Theme"
        >
          {/* Sliding indicator */}
          <div
            className={`absolute left-[2px] top-[1px] w-6 h-6 rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.15)] transition-transform duration-200 ease-out pointer-events-none transform ${
              theme === 'dark' ? 'translate-x-6' : 'translate-x-0'
            }`}
          />
          <div className="relative z-10 flex items-center justify-between w-full h-full">
            <div className="w-6 h-6 flex items-center justify-center shrink-0">
              <Sun
                size={14}
                className={`transition-colors duration-200 shrink-0 ${
                  theme === 'light' ? 'text-[#142347]' : 'text-zinc-400 dark:text-white/40'
                }`}
              />
            </div>
            <div className="w-6 h-6 flex items-center justify-center shrink-0">
              <Moon
                size={14}
                className={`transition-colors duration-200 shrink-0 ${
                  theme === 'dark' ? 'text-black' : 'text-zinc-400 dark:text-white/40'
                }`}
              />
            </div>
          </div>
        </button>

        {/* Account Sync (YouTube / SoundCloud) */}
        <button
          id="account-sync-btn"
          onClick={() => useLibraryStore.getState().toggleSyncModal()}
          className="p-2 rounded-full text-[#64748B] dark:text-white/80 hover:text-[#142347] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
          title={t.nav.accountSync}
          aria-label={t.nav.accountSync}
        >
          <Cloud size={18} />
        </button>

        <div className="relative">
          <button
            id="language-selector-btn"
            onClick={() => setIsLanguageMenuOpen((v) => !v)}
            className={`p-2 rounded-full transition-colors cursor-pointer ${
              isLanguageMenuOpen
                ? 'text-[#142347] dark:text-white font-bold bg-white/90 dark:bg-white/15 border border-white dark:border-white/20 shadow-sm'
                : 'text-[#64748B] dark:text-white/80 hover:text-[#142347] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10'
            }`}
            title={t.nav.selectLanguage}
            aria-label={t.nav.selectLanguage}
          >
            <Languages size={18} />
          </button>

          <LanguageDropdown
            isOpen={isLanguageMenuOpen}
            onClose={() => setIsLanguageMenuOpen(false)}
          />
        </div>

        <div className="relative">
          <button
            id="user-profile-avatar-btn"
            onClick={() => setIsProfileMenuOpen((v) => !v)}
            className={`p-2 rounded-full transition-colors cursor-pointer ${
              isProfileMenuOpen || currentView === 'settings'
                ? 'text-[#142347] dark:text-white bg-white/90 dark:bg-white/15 border border-white dark:border-white/20 shadow-sm'
                : 'text-[#64748B] dark:text-white/80 hover:text-[#142347] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10'
            }`}
            title={t.profile.settings}
            aria-label={t.profile.settings}
          >
            <Settings
              size={18}
              className={`transition-transform duration-200 ${
                isProfileMenuOpen ? 'rotate-45' : ''
              }`}
            />
          </button>

          <UserProfileDropdown
            isOpen={isProfileMenuOpen}
            onClose={() => setIsProfileMenuOpen(false)}
            onOpenSettings={() => useLibraryStore.getState().openSettings()}
            onOpenEqualizer={() => useLibraryStore.getState().toggleEqModal()}
            userName={cloudUser?.username || osUserName}
            userAvatar={cloudUser?.avatarUrl || osUserAvatar}
            userSubtitle={cloudUser ? (cloudUser.email || 'Otofy Cloud') : undefined}
            userBadge={cloudUser?.badge ?? null}
          />
        </div>

        {/* Windows Desktop Control Buttons */}
        {isElectron && (
          <div className="flex items-center gap-0.5 ml-1.5 pl-1.5 border-l border-black/10 dark:border-white/15">
            <button
              id="window-minimize-btn"
              onClick={handleMinimize}
              className="w-8 h-8 rounded-md flex items-center justify-center text-[#64748B] dark:text-white/80 hover:text-[#142347] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 active:bg-black/10 transition-colors"
              title={t.nav.minimize}
              aria-label={t.nav.minimize}
            >
              <Minus size={15} />
            </button>
            <button
              id="window-maximize-btn"
              onClick={handleMaximize}
              className="w-8 h-8 rounded-md flex items-center justify-center text-[#64748B] dark:text-white/80 hover:text-[#142347] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 active:bg-black/10 transition-colors"
              title={isMaximized ? t.nav.restore : t.nav.maximize}
              aria-label={isMaximized ? t.nav.restore : t.nav.maximize}
            >
              {isMaximized ? <Copy size={13} /> : <Square size={13} />}
            </button>
            <button
              id="window-close-btn"
              onClick={handleClose}
              className="w-8 h-8 rounded-md flex items-center justify-center text-[#64748B] dark:text-white/80 hover:text-white hover:bg-rose-500 active:bg-rose-600 transition-colors"
              title={t.nav.close}
              aria-label={t.nav.close}
            >
              <X size={15} />
            </button>
          </div>
        )}
      </div>
    </header>
  );
};
