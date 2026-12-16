import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Copy, Download } from 'lucide-react';
import { useSettingsStore } from '../store/settingsStore';
import { useToastStore } from '../store/toastStore';

interface CoverContextMenuProps {
  isOpen: boolean;
  x: number;
  y: number;
  imageUrl?: string;
  suggestedName?: string;
  forceDark?: boolean;
  onClose: () => void;
}

const COVER_MENU_LABELS: Record<
  string,
  {
    copy: string;
    download: string;
    copiedTitle: string;
    copiedDesc: string;
    savedTitle: string;
    failedTitle: string;
  }
> = {
  en: {
    copy: 'Copy Cover Image',
    download: 'Download Cover',
    copiedTitle: 'Cover Copied',
    copiedDesc: 'Cover artwork copied to clipboard.',
    savedTitle: 'Cover Saved',
    failedTitle: 'Cover Action Failed',
  },
  ru: {
    copy: 'Скопировать обложку',
    download: 'Скачать обложку',
    copiedTitle: 'Обложка скопирована',
    copiedDesc: 'Изображение скопировано в буфер обмена.',
    savedTitle: 'Обложка сохранена',
    failedTitle: 'Не удалось обработать обложку',
  },
  es: {
    copy: 'Copiar portada',
    download: 'Descargar portada',
    copiedTitle: 'Portada copiada',
    copiedDesc: 'La portada se copió al portapapeles.',
    savedTitle: 'Portada guardada',
    failedTitle: 'Error con la portada',
  },
  zh: {
    copy: '复制封面图片',
    download: '下载封面',
    copiedTitle: '已复制封面',
    copiedDesc: '封面图片已复制到剪贴板。',
    savedTitle: '封面已保存',
    failedTitle: '封面操作失败',
  },
  fr: {
    copy: 'Copier la pochette',
    download: 'Télécharger la pochette',
    copiedTitle: 'Pochette copiée',
    copiedDesc: 'La pochette a été copiée dans le presse-papiers.',
    savedTitle: 'Pochette enregistrée',
    failedTitle: 'Échec de l’opération',
  },
  ja: {
    copy: 'ジャケットをコピー',
    download: 'ジャケットを保存',
    copiedTitle: 'コピーしました',
    copiedDesc: 'ジャケット画像をクリップボードにコピーしました。',
    savedTitle: '保存しました',
    failedTitle: '処理に失敗しました',
  },
  de: {
    copy: 'Cover kopieren',
    download: 'Cover herunterladen',
    copiedTitle: 'Cover kopiert',
    copiedDesc: 'Das Cover wurde in die Zwischenablage kopiert.',
    savedTitle: 'Cover gespeichert',
    failedTitle: 'Cover-Aktion fehlgeschlagen',
  },
  pt: {
    copy: 'Copiar capa',
    download: 'Baixar capa',
    copiedTitle: 'Capa copiada',
    copiedDesc: 'A imagem da capa foi copiada para a área de transferência.',
    savedTitle: 'Capa salva',
    failedTitle: 'Falha na ação da capa',
  },
};

export const CoverContextMenu: React.FC<CoverContextMenuProps> = ({
  isOpen,
  x,
  y,
  imageUrl,
  suggestedName,
  forceDark = false,
  onClose,
}) => {
  const language = useSettingsStore((s) => s.language);
  const menuRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;

    const handleMouseDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onCloseRef.current();
      }
    };
    const handleWheel = (e: WheelEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onCloseRef.current();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    const handleDismiss = () => onCloseRef.current();

    document.addEventListener('mousedown', handleMouseDown, true);
    window.addEventListener('wheel', handleWheel, { capture: true, passive: true });
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('resize', handleDismiss);
    window.addEventListener('blur', handleDismiss);

    return () => {
      document.removeEventListener('mousedown', handleMouseDown, true);
      window.removeEventListener('wheel', handleWheel, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('resize', handleDismiss);
      window.removeEventListener('blur', handleDismiss);
    };
  }, [isOpen]);

  if (!isOpen || !imageUrl) return null;

  const labels = COVER_MENU_LABELS[language] || COVER_MENU_LABELS.en;

  const menuWidth = 216;
  const menuHeight = 96;
  const clampedX = Math.max(
    10,
    Math.min(x, (typeof window !== 'undefined' ? window.innerWidth : 1280) - menuWidth - 10)
  );
  const clampedY = Math.max(
    10,
    Math.min(y, (typeof window !== 'undefined' ? window.innerHeight : 800) - menuHeight - 10)
  );

  const handleCopy = async () => {
    onClose();
    try {
      const api = window.electronAPI;
      if (api?.copyCoverToClipboard) {
        const res = await api.copyCoverToClipboard(imageUrl);
        if (res?.success) {
          useToastStore.getState().success(labels.copiedTitle, labels.copiedDesc, 2600);
        } else {
          useToastStore.getState().error(labels.failedTitle, res?.error);
        }
        return;
      }
      // Browser preview fallback
      const resp = await fetch(imageUrl);
      const blob = await resp.blob();
      const pngBlob =
        blob.type === 'image/png'
          ? blob
          : await new Promise<Blob>((resolve, reject) => {
              const img = new Image();
              img.crossOrigin = 'anonymous';
              img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.naturalWidth || img.width;
                canvas.height = img.naturalHeight || img.height;
                canvas.getContext('2d')?.drawImage(img, 0, 0);
                canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encode failed'))), 'image/png');
              };
              img.onerror = () => reject(new Error('Image load failed'));
              img.src = URL.createObjectURL(blob);
            });
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
      useToastStore.getState().success(labels.copiedTitle, labels.copiedDesc, 2600);
    } catch (err: any) {
      useToastStore.getState().error(labels.failedTitle, err?.message);
    }
  };

  const handleDownload = async () => {
    onClose();
    try {
      const api = window.electronAPI;
      if (api?.saveCoverToDisk) {
        const res = await api.saveCoverToDisk(imageUrl, suggestedName || 'cover');
        if (res?.success && !res.canceled) {
          useToastStore.getState().success(
            labels.savedTitle,
            res.filePath ? res.filePath.split(/[\\/]/).pop() : undefined,
            2800
          );
        } else if (res && !res.success && !res.canceled) {
          useToastStore.getState().error(labels.failedTitle, res.error);
        }
        return;
      }
      // Browser preview fallback
      const resp = await fetch(imageUrl);
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(suggestedName || 'cover').replace(/[<>:"/\\|?*]+/g, '_').slice(0, 80)}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      useToastStore.getState().success(labels.savedTitle, undefined, 2600);
    } catch (err: any) {
      useToastStore.getState().error(labels.failedTitle, err?.message);
    }
  };

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      style={{ left: clampedX, top: clampedY, width: menuWidth }}
      className={`fixed z-[10050] py-1.5 rounded-xl backdrop-blur-xl shadow-[0_18px_50px_rgba(0,0,0,0.48)] select-none animate-in fade-in zoom-in-95 duration-100 ${
        forceDark
          ? 'bg-[#0E0E12]/96 border border-white/14 text-white'
          : 'bg-white/95 dark:bg-[#0E0E12]/96 border border-black/10 dark:border-white/14 text-[#142347] dark:text-white'
      }`}
    >
      <button
        type="button"
        role="menuitem"
        onClick={handleCopy}
        className={`w-full px-3.5 py-2 text-left text-xs font-semibold flex items-center gap-2.5 transition-colors cursor-pointer ${
          forceDark
            ? 'hover:bg-white/[0.10]'
            : 'hover:bg-black/[0.06] dark:hover:bg-white/[0.10]'
        }`}
      >
        <Copy size={14} className="opacity-80 shrink-0" />
        <span className="truncate">{labels.copy}</span>
      </button>
      <button
        type="button"
        role="menuitem"
        onClick={handleDownload}
        className={`w-full px-3.5 py-2 text-left text-xs font-semibold flex items-center gap-2.5 transition-colors cursor-pointer ${
          forceDark
            ? 'hover:bg-white/[0.10]'
            : 'hover:bg-black/[0.06] dark:hover:bg-white/[0.10]'
        }`}
      >
        <Download size={14} className="opacity-80 shrink-0" />
        <span className="truncate">{labels.download}</span>
      </button>
    </div>,
    document.body
  );
};
