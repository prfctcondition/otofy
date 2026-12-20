import React, { useEffect, useRef } from 'react';
import { CoverImage } from './CoverImage';
import { Settings, Sliders, LogOut, ShieldCheck, Sparkles } from 'lucide-react';
import { useTranslation } from '../i18n';

interface UserProfileDropdownProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenSettings: () => void;
  onOpenEqualizer?: () => void;
  userName: string;
  userAvatar: string | null;
  userSubtitle?: string;
  userBadge?: 'creator' | 'crimson' | null;
}

export const UserProfileDropdown: React.FC<UserProfileDropdownProps> = ({
  isOpen,
  onClose,
  onOpenSettings,
  onOpenEqualizer,
  userName,
  userAvatar,
  userSubtitle,
  userBadge,
}) => {
  const { t } = useTranslation();
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest?.('#user-profile-avatar-btn')) return;
      if (menuRef.current && !menuRef.current.contains(target)) {
        onClose();
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };

    const handleScroll = () => {
      onClose();
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, true);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleQuit = () => {
    onClose();
    if (window.electronAPI?.quitApp) {
      window.electronAPI.quitApp();
    } else {
      window.close();
    }
  };

  return (
    <div
      ref={menuRef}
      id="user-profile-dropdown"
      className="absolute right-0 top-full mt-2 w-64 rounded-2xl bg-white/95 dark:bg-[#111116] backdrop-blur-3xl border border-white/90 dark:border-white/10 shadow-[0_20px_50px_rgba(0,0,0,0.5)] py-2 z-50 animate-in fade-in zoom-in-95 duration-150 select-none"
    >
      {/* User Header Profile Card */}
      <div className="px-4 py-3 border-b border-black/5 dark:border-white/10 flex items-center gap-3">
        <div
          className={`w-10 h-10 rounded-full p-0.5 shrink-0 overflow-hidden ${
            userBadge === 'creator'
              ? 'bg-gradient-to-tr from-[#2563EB] via-sky-400 to-[#142347] dark:from-sky-300 dark:via-blue-400 dark:to-indigo-400 shadow-[0_0_12px_rgba(37,99,235,0.4)] dark:shadow-[0_0_14px_rgba(125,211,252,0.55)]'
              : userBadge === 'crimson'
                ? 'bg-gradient-to-tr from-red-600 via-rose-400 to-red-800 dark:from-rose-400 dark:via-red-500 dark:to-rose-700 shadow-[0_0_12px_rgba(220,38,38,0.45)] dark:shadow-[0_0_14px_rgba(248,113,113,0.6)]'
                : 'bg-gradient-to-tr from-neutral-300 via-neutral-100 to-neutral-400 dark:from-neutral-700 dark:via-neutral-400 dark:to-neutral-600 shadow-sm'
          }`}
        >
          {userAvatar ? (
            <CoverImage src={userAvatar} alt={userName} tier="thumb" className="w-full h-full rounded-full object-cover" />
          ) : (
            <div className="w-full h-full rounded-full bg-white dark:bg-black flex items-center justify-center text-sm font-bold text-[#142347] dark:text-white uppercase">
              {userName ? userName.charAt(0) : 'U'}
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1 min-w-0">
            <p
              className={`text-xs truncate ${
                userBadge === 'creator'
                  ? 'creator-name-glow font-extrabold'
                  : userBadge === 'crimson'
                    ? 'crimson-name-glow font-extrabold'
                    : 'font-bold text-[#142347] dark:text-white'
              }`}
            >
              {userName || 'Local User'}
            </p>
            {userBadge === 'creator' && (
              <Sparkles
                size={11}
                className="text-[#2563EB] dark:text-sky-300 shrink-0 drop-shadow-[0_0_4px_rgba(59,130,246,0.55)]"
                aria-label="Otofy Creator"
              />
            )}
            {userBadge === 'crimson' && (
              <Sparkles
                size={11}
                className="text-red-600 dark:text-rose-400 shrink-0 drop-shadow-[0_0_4px_rgba(239,68,68,0.6)]"
                aria-label="Special Member"
              />
            )}
          </div>
          <div className="flex items-center gap-1 mt-0.5">
            <ShieldCheck size={11} className="text-[#142347] dark:text-white shrink-0" />
            <span className="text-[10px] text-[#64748B] dark:text-white/60 font-medium truncate">
              {userSubtitle || t.profile.otofyDesktop}
            </span>
          </div>
        </div>
      </div>

      {/* Menu Actions */}
      <div className="p-1 space-y-0.5">
        <button
          id="profile-menu-settings-btn"
          onClick={() => {
            onClose();
            onOpenSettings();
          }}
          className="w-full px-3 py-2 rounded-xl text-left text-xs font-semibold text-[#142347] dark:text-white hover:bg-black/5 dark:hover:bg-white/10 flex items-center gap-2.5 transition-colors cursor-pointer"
        >
          <Settings size={15} className="text-[#64748B] dark:text-white/70" />
          <span>{t.profile.settings}</span>
        </button>

        {onOpenEqualizer && (
          <button
            id="profile-menu-equalizer-btn"
            onClick={() => {
              onClose();
              onOpenEqualizer();
            }}
            className="w-full px-3 py-2 rounded-xl text-left text-xs font-semibold text-[#142347] dark:text-white hover:bg-black/5 dark:hover:bg-white/10 flex items-center gap-2.5 transition-colors cursor-pointer"
          >
            <Sliders size={15} className="text-[#64748B] dark:text-white/70" />
            <span>{t.profile.equalizer}</span>
          </button>
        )}
      </div>

      <div className="border-t border-black/5 dark:border-white/10 my-1" />

      {/* Quit Action */}
      <div className="p-1">
        <button
          id="profile-menu-quit-btn"
          onClick={handleQuit}
          className="w-full px-3 py-2 rounded-xl text-left text-xs font-semibold text-red-600 dark:text-rose-400 hover:bg-red-50 dark:hover:bg-rose-500/10 flex items-center gap-2.5 transition-colors cursor-pointer"
        >
          <LogOut size={15} className="text-red-500 dark:text-rose-400" />
          <span>{t.profile.quit}</span>
        </button>
      </div>
    </div>
  );
};
