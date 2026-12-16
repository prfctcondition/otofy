import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { CoverImage } from './CoverImage';
import { CoverContextMenu } from './CoverContextMenu';
import { useSettingsStore } from '../store/settingsStore';

interface CoverLightboxModalProps {
  isOpen: boolean;
  imageUrl?: string;
  title?: string;
  subtitle?: string;
  onClose: () => void;
}

const HINT_BY_LANG: Record<string, string> = {
  en: 'Right-click cover to copy or download',
  ru: 'ПКМ по обложке — скопировать или скачать',
  es: 'Clic derecho en la portada para copiar o descargar',
  zh: '右键点击封面以复制或下载',
  fr: 'Clic droit sur la pochette pour copier ou télécharger',
  ja: '右クリックでコピーまたは保存',
  de: 'Rechtsklick zum Kopieren oder Herunterladen',
  pt: 'Clique com o botão direito para copiar ou baixar',
};

export const CoverLightboxModal: React.FC<CoverLightboxModalProps> = ({
  isOpen,
  imageUrl,
  title,
  subtitle,
  onClose,
}) => {
  const language = useSettingsStore((s) => s.language);
  const [menuState, setMenuState] = useState<{ open: boolean; x: number; y: number }>({
    open: false,
    x: 0,
    y: 0,
  });

  useEffect(() => {
    if (!isOpen) {
      setMenuState((prev) => (prev.open ? { ...prev, open: false } : prev));
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (menuState.open) {
          setMenuState((prev) => ({ ...prev, open: false }));
          return;
        }
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose, menuState.open]);

  if (!isOpen || !imageUrl) return null;

  const suggestedName = [subtitle, title].filter(Boolean).join(' - ') || 'cover';
  const hint = HINT_BY_LANG[language] || HINT_BY_LANG.en;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title || 'Cover Preview'}
      onClick={onClose}
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/80 backdrop-blur-md p-6 select-none animate-in fade-in duration-150"
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close cover preview"
        className="fixed top-5 right-5 w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-white flex items-center justify-center transition-colors cursor-pointer"
      >
        <X size={20} />
      </button>

      <div
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setMenuState({ open: true, x: e.clientX, y: e.clientY });
        }}
        className="flex flex-col items-center gap-4 max-w-[min(86vw,560px)]"
      >
        <CoverImage
          src={imageUrl}
          tier="full"
          alt={title || 'Cover artwork'}
          className="w-full max-h-[75vh] aspect-square object-cover rounded-2xl border border-white/15 shadow-[0_24px_80px_rgba(0,0,0,0.75)] bg-black cursor-context-menu"
          draggable={false}
        />
        <div className="text-center max-w-full px-2">
          {title && (
            <div className="text-base font-bold text-white truncate">
              {title}
            </div>
          )}
          {subtitle && (
            <div className="text-xs font-medium text-white/65 truncate mt-0.5">
              {subtitle}
            </div>
          )}
          <div className="text-[11px] font-medium text-white/40 mt-2">
            {hint}
          </div>
        </div>
      </div>

      <CoverContextMenu
        isOpen={menuState.open}
        x={menuState.x}
        y={menuState.y}
        imageUrl={imageUrl}
        suggestedName={suggestedName}
        forceDark
        onClose={() => setMenuState((prev) => ({ ...prev, open: false }))}
      />
    </div>,
    document.body
  );
};
