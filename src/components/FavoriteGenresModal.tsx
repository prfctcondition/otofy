import React, { useState, useEffect, useMemo } from 'react';
import { X, Check, Compass, Search } from 'lucide-react';
import { SUBGENRE_CATEGORIES, getLocalizedSubgenre } from '../data/subgenresCatalog';
import { getGenreIcon } from '../data/genreIcons';
import { useSettingsStore } from '../store/settingsStore';
import { useTranslation } from '../i18n';

interface FavoriteGenresModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const MAINSTREAM_GENRE_ORDER = [
  'hiphop-rap',
  'rock-metal-alt',
  'electronic-internet',
  'bass-dubstep',
  'hard-rave',
];
const ORDERED_GENRE_CATEGORIES = [...SUBGENRE_CATEGORIES].sort(
  (a, b) =>
    (MAINSTREAM_GENRE_ORDER.indexOf(a.id) === -1 ? 99 : MAINSTREAM_GENRE_ORDER.indexOf(a.id)) -
    (MAINSTREAM_GENRE_ORDER.indexOf(b.id) === -1 ? 99 : MAINSTREAM_GENRE_ORDER.indexOf(b.id))
);

export const FavoriteGenresModal: React.FC<FavoriteGenresModalProps> = ({ isOpen, onClose }) => {
  const { language } = useTranslation();
  const isRu = language === 'ru';
  const storedGenres = useSettingsStore((s) => s.favoriteGenres) || [];
  const setFavoriteGenres = useSettingsStore((s) => s.setFavoriteGenres);

  const [selected, setSelected] = useState<string[]>(storedGenres);
  const [search, setSearch] = useState('');
  const [activeGroup, setActiveGroup] = useState<string>('all');

  useEffect(() => {
    if (isOpen) {
      setSelected(storedGenres);
      setSearch('');
      setActiveGroup('all');
    }
  }, [isOpen, storedGenres]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    const groups =
      activeGroup === 'all'
        ? ORDERED_GENRE_CATEGORIES
        : ORDERED_GENRE_CATEGORIES.filter((g) => g.id === activeGroup);

    const out: Array<{ id: string; name: string; category: string; tagline: string }> = [];
    for (const grp of groups) {
      for (const item of grp.items) {
        const loc = getLocalizedSubgenre(item, language);
        if (
          !q ||
          loc.name.toLowerCase().includes(q) ||
          loc.category.toLowerCase().includes(q) ||
          loc.tagline.toLowerCase().includes(q)
        ) {
          out.push({
            id: item.id,
            name: loc.name,
            category: loc.category,
            tagline: loc.tagline,
          });
        }
      }
    }
    return out;
  }, [search, activeGroup, language]);

  if (!isOpen) return null;

  const toggleGenre = (id: string) => {
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleSave = () => {
    setFavoriteGenres(selected);
    onClose();
  };

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 dark:bg-black/75 backdrop-blur-md p-4 animate-in fade-in duration-150"
    >
      <div className="bg-white dark:bg-[#0B0B0D] border border-slate-200/85 dark:border-white/12 shadow-[0_24px_60px_-12px_rgba(15,23,42,0.28)] dark:shadow-[0_24px_60px_-12px_rgba(0,0,0,0.9)] rounded-3xl w-full max-w-[740px] max-h-[84vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 pt-5 pb-4 flex items-center justify-between border-b border-black/[0.06] dark:border-white/[0.08] shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[#142347] dark:bg-white text-white dark:text-black flex items-center justify-center shrink-0">
              <Compass size={20} />
            </div>
            <div>
              <h2 className="text-lg font-extrabold text-[#142347] dark:text-white leading-tight">
                {isRu ? 'Любимые жанры' : 'Favorite Genres'}
              </h2>
              <p className="text-xs text-[#64748B] dark:text-white/55">
                {isRu
                  ? 'Выберите любые жанры — каждую неделю Otofy будет собирать свежие подборки на главном экране'
                  : 'Pick any genres you love — Otofy builds fresh weekly mixes for your Home screen'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full text-[#64748B] dark:text-white/60 hover:text-[#142347] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Search & Category Pills */}
        <div className="px-6 pt-4 pb-3 space-y-2.5 shrink-0">
          <div className="relative">
            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-white/40" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isRu ? 'Поиск жанра...' : 'Search genres...'}
              className="w-full h-9 pl-9 pr-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.06] text-xs text-[#142347] dark:text-white placeholder:text-slate-400 dark:placeholder:text-white/40 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveGroup('all')}
              className={`px-3 py-1 rounded-full text-xs font-bold shrink-0 transition-all cursor-pointer ${
                activeGroup === 'all'
                  ? 'bg-[#142347] text-white dark:bg-white dark:text-black'
                  : 'bg-black/[0.04] dark:bg-white/[0.06] text-[#475569] dark:text-white/70 hover:bg-black/[0.08] dark:hover:bg-white/[0.12]'
              }`}
            >
              {isRu ? 'Все' : 'All'}
            </button>
            {ORDERED_GENRE_CATEGORIES.map((grp) => (
              <button
                key={grp.id}
                type="button"
                onClick={() => setActiveGroup(grp.id)}
                className={`px-3 py-1 rounded-full text-xs font-bold shrink-0 transition-all cursor-pointer ${
                  activeGroup === grp.id
                    ? 'bg-[#142347] text-white dark:bg-white dark:text-black'
                    : 'bg-black/[0.04] dark:bg-white/[0.06] text-[#475569] dark:text-white/70 hover:bg-black/[0.08] dark:hover:bg-white/[0.12]'
                }`}
              >
                {grp.title}
              </button>
            ))}
          </div>
        </div>

        {/* Grid */}
        <div className="flex-1 overflow-y-auto px-6 pb-4 custom-scrollbar">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {filteredItems.map((item) => {
              const isSelected = selected.includes(item.id);
              const Icon = getGenreIcon(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => toggleGenre(item.id)}
                  className={`flex items-center gap-2.5 p-3 rounded-2xl text-left transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-[#142347] text-white dark:bg-white dark:text-black shadow-sm'
                      : 'bg-black/[0.03] hover:bg-black/[0.06] dark:bg-white/[0.04] dark:hover:bg-white/[0.08] text-[#142347] dark:text-white'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      isSelected ? 'text-white dark:text-black' : 'text-[#142347]/75 dark:text-white/75'
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold truncate leading-tight">{item.name}</div>
                    <div
                      className={`text-[10px] truncate mt-0.5 ${
                        isSelected ? 'text-white/70 dark:text-black/60' : 'text-[#64748B] dark:text-white/45'
                      }`}
                    >
                      {item.category}
                    </div>
                  </div>
                  {isSelected && <Check size={14} className="shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-black/[0.02] dark:bg-white/[0.02] border-t border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between shrink-0">
          <span className="text-xs font-semibold text-[#64748B] dark:text-white/60">
            {isRu ? `Выбрано: ${selected.length}` : `Selected: ${selected.length}`}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-bold text-[#475569] dark:text-white/70 hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
            >
              {isRu ? 'Отмена' : 'Cancel'}
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="px-5 py-2 rounded-xl text-xs font-bold bg-[#142347] dark:bg-white text-white dark:text-black hover:opacity-90 transition-opacity cursor-pointer"
            >
              {isRu ? 'Сохранить' : 'Save Genres'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
