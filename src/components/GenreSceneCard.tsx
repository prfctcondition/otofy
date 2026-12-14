import React from 'react';
import { Loader2, Play } from 'lucide-react';
import { getGenreIcon } from '../data/genreIcons';

export interface GenreSceneCardProps {
  title: string;
  description: string;
  tags: string[];
  accentColor: string;
  accentMode?: 'genre' | 'theme';
  iconId?: string;
  showIcon?: boolean;
  isLoading?: boolean;
  onClick: () => void;
  onPlay?: (e: React.MouseEvent) => void;
  playTitle?: string;
  className?: string;
}

/**
 * Reusable scene/subgenre card with colored left accent bar, optional flat icon,
 * description, optional hover play action, and up to 3 compact tag pills.
 */
export const GenreSceneCard: React.FC<GenreSceneCardProps> = ({
  title,
  description,
  tags,
  accentColor,
  accentMode = 'genre',
  iconId,
  showIcon = false,
  isLoading = false,
  onClick,
  onPlay,
  playTitle,
  className = '',
}) => {
  const GenreIcon = showIcon ? getGenreIcon(iconId || title) : null;
  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onClick();
    }
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={handleKeyDown}
      className={`group relative h-full min-h-[124px] flex flex-col p-3.5 rounded-2xl bg-white/95 hover:bg-white dark:bg-[#0D0D0F] dark:hover:bg-[#151518] border border-slate-200/90 hover:border-slate-300 dark:border-white/[0.08] dark:hover:border-white/15 shadow-[0_2px_10px_rgba(15,23,42,0.04)] hover:shadow-md transition-all duration-150 cursor-pointer overflow-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-[#142347]/40 dark:focus-visible:ring-white/40 ${className}`}
    >
      <div
        className={`absolute left-0 top-3 bottom-3 w-1 rounded-r-full ${
          accentMode === 'theme' ? 'bg-[#142347] dark:bg-white' : ''
        }`}
        style={accentMode === 'theme' ? undefined : { backgroundColor: accentColor }}
      />

      {onPlay && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onPlay(e);
          }}
          disabled={isLoading}
          title={playTitle || `Play ${title}`}
          aria-label={playTitle || `Play ${title}`}
          className={`absolute right-4 top-1/2 -translate-y-1/2 z-10 w-8 h-8 rounded-full bg-[#142347] text-white hover:bg-[#101b38] dark:bg-white dark:text-black dark:hover:bg-white/90 flex items-center justify-center shrink-0 shadow-sm cursor-pointer transition-opacity duration-150 ${
            isLoading
              ? 'opacity-100 pointer-events-auto'
              : 'opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto'
          }`}
        >
          {isLoading ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <Play size={13} className="fill-current translate-x-[1px]" />
          )}
        </button>
      )}

      <div className={`pl-2 min-w-0 ${onPlay ? 'pr-12' : ''}`}>
        <div className="flex items-center gap-2 min-w-0">
          {GenreIcon && (
            <GenreIcon className="w-4 h-4 shrink-0 text-[#142347]/85 dark:text-white/85" />
          )}
          <h4 className="text-sm sm:text-base font-extrabold text-[#142347] dark:text-white truncate">
            {title}
          </h4>
        </div>
        <p className="text-[11px] sm:text-xs text-slate-500 dark:text-white/65 line-clamp-2 mt-1 leading-snug">
          {description}
        </p>
      </div>

      {tags.length > 0 && (
        <div className="pl-2 mt-auto pt-3">
          <div className="flex flex-wrap items-center gap-1 max-h-[20px] overflow-hidden">
            {tags.slice(0, 3).map((tag) => (
              <span
                key={tag}
                className="text-[10px] leading-[14px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-white/[0.06] border border-transparent dark:border-white/[0.08] text-slate-600 dark:text-white/70 whitespace-nowrap"
              >
                {tag}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
