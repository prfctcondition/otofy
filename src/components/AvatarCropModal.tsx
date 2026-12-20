import React, { useEffect, useRef, useState } from 'react';
import { X, ZoomIn, ZoomOut, RotateCcw, Check, Loader2, Move } from 'lucide-react';
import type { AvatarCropRect } from '../utils/avatarCompression';
import { useSettingsStore } from '../store/settingsStore';

interface AvatarCropModalProps {
  file: File | null;
  isSaving: boolean;
  onCancel: () => void;
  onConfirm: (file: File, crop: AvatarCropRect) => void;
}

const VIEWPORT_SIZE = 280;
const MIN_ZOOM = 1;
const MAX_ZOOM = 3;

export const AvatarCropModal: React.FC<AvatarCropModalProps> = ({
  file,
  isSaving,
  onCancel,
  onConfirm,
}) => {
  const language = useSettingsStore((s) => s.language);
  const isRu = language === 'ru';

  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);

  const dragStartRef = useRef<{ pointerX: number; pointerY: number; startX: number; startY: number } | null>(null);

  useEffect(() => {
    if (!file) {
      setImageUrl(null);
      setNaturalSize(null);
      setZoom(1);
      setOffset({ x: 0, y: 0 });
      return;
    }
    const url = URL.createObjectURL(file);
    setImageUrl(url);
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [file]);

  const baseScale = naturalSize
    ? Math.max(VIEWPORT_SIZE / naturalSize.w, VIEWPORT_SIZE / naturalSize.h)
    : 1;

  const clampOffset = (nextX: number, nextY: number, z: number) => {
    if (!naturalSize) return { x: 0, y: 0 };
    const dispW = naturalSize.w * baseScale * z;
    const dispH = naturalSize.h * baseScale * z;
    const maxX = Math.max(0, (dispW - VIEWPORT_SIZE) / 2);
    const maxY = Math.max(0, (dispH - VIEWPORT_SIZE) / 2);
    return {
      x: Math.max(-maxX, Math.min(maxX, nextX)),
      y: Math.max(-maxY, Math.min(maxY, nextY)),
    };
  };

  const handleZoomChange = (nextZoom: number) => {
    const clampedZ = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom));
    setZoom(clampedZ);
    setOffset((prev) => clampOffset(prev.x, prev.y, clampedZ));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!naturalSize || isSaving) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
    dragStartRef.current = {
      pointerX: e.clientX,
      pointerY: e.clientY,
      startX: offset.x,
      startY: offset.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging || !dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.pointerX;
    const dy = e.clientY - dragStartRef.current.pointerY;
    setOffset(clampOffset(dragStartRef.current.startX + dx, dragStartRef.current.startY + dy, zoom));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isDragging) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {}
    }
    setIsDragging(false);
    dragStartRef.current = null;
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.12 : -0.12;
    handleZoomChange(zoom + delta);
  };

  const handleConfirm = () => {
    if (!file || !naturalSize || isSaving) return;
    const scale = baseScale * zoom;
    const cropSize = VIEWPORT_SIZE / scale;
    const centerX = naturalSize.w / 2 - offset.x / scale;
    const centerY = naturalSize.h / 2 - offset.y / scale;
    const crop: AvatarCropRect = {
      x: Math.max(0, Math.min(naturalSize.w - cropSize, centerX - cropSize / 2)),
      y: Math.max(0, Math.min(naturalSize.h - cropSize, centerY - cropSize / 2)),
      size: cropSize,
    };
    onConfirm(file, crop);
  };

  if (!file || !imageUrl) return null;

  const dispW = naturalSize ? naturalSize.w * baseScale * zoom : VIEWPORT_SIZE;
  const dispH = naturalSize ? naturalSize.h * baseScale * zoom : VIEWPORT_SIZE;

  return (
    <div
      className="fixed inset-0 z-[130] flex items-center justify-center p-4 bg-black/55 dark:bg-black/80 backdrop-blur-sm animate-in fade-in duration-150"
      onClick={() => {
        if (!isSaving) onCancel();
      }}
    >
      <div
        className="w-full max-w-[390px] rounded-3xl bg-white/95 dark:bg-[#0B0B0D]/95 border border-black/[0.08] dark:border-white/[0.12] shadow-[0_24px_70px_rgba(15,23,42,0.22)] dark:shadow-[0_24px_70px_rgba(0,0,0,0.85)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 flex items-center justify-between border-b border-black/[0.06] dark:border-white/[0.08]">
          <div>
            <h3 className="text-[15px] font-bold text-[#142347] dark:text-white">
              {isRu ? 'Настройка аватарки' : 'Crop Avatar'}
            </h3>
            <p className="text-[11px] text-[#64748B] dark:text-white/50 mt-0.5 flex items-center gap-1">
              <Move size={11} />
              {isRu ? 'Перетащите и масштабируйте (512×512 WebP)' : 'Drag to position & zoom (512×512 WebP)'}
            </p>
          </div>
          <button
            type="button"
            disabled={isSaving}
            onClick={onCancel}
            className="w-8 h-8 rounded-full flex items-center justify-center text-[#64748B] dark:text-white/60 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors disabled:opacity-40"
          >
            <X size={16} />
          </button>
        </div>

        {/* Interactive Crop Area */}
        <div className="px-5 pt-5 pb-4 flex flex-col items-center">
          <div
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onWheel={handleWheel}
            style={{ width: VIEWPORT_SIZE, height: VIEWPORT_SIZE }}
            className={`relative rounded-2xl overflow-hidden bg-slate-100 dark:bg-[#141418] border border-black/[0.08] dark:border-white/[0.1] select-none touch-none ${
              isDragging ? 'cursor-grabbing' : 'cursor-grab'
            }`}
          >
            <img
              src={imageUrl}
              alt="Crop preview"
              draggable={false}
              onLoad={(e) => {
                const img = e.currentTarget;
                setNaturalSize({ w: img.naturalWidth || img.width, h: img.naturalHeight || img.height });
              }}
              style={{
                width: `${dispW}px`,
                height: `${dispH}px`,
                left: '50%',
                top: '50%',
                transform: `translate(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px))`,
              }}
              className="absolute max-w-none pointer-events-none select-none"
            />

            {/* Circular cutout shadow mask */}
            <div
              className="pointer-events-none absolute inset-0"
              style={{
                boxShadow: 'inset 0 0 0 9999px rgba(0, 0, 0, 0)',
              }}
            >
              <svg
                width={VIEWPORT_SIZE}
                height={VIEWPORT_SIZE}
                viewBox={`0 0 ${VIEWPORT_SIZE} ${VIEWPORT_SIZE}`}
                className="w-full h-full"
              >
                <defs>
                  <mask id="otofy-avatar-crop-mask">
                    <rect width={VIEWPORT_SIZE} height={VIEWPORT_SIZE} fill="white" />
                    <circle
                      cx={VIEWPORT_SIZE / 2}
                      cy={VIEWPORT_SIZE / 2}
                      r={VIEWPORT_SIZE / 2 - 4}
                      fill="black"
                    />
                  </mask>
                </defs>
                <rect
                  width={VIEWPORT_SIZE}
                  height={VIEWPORT_SIZE}
                  fill="rgba(0,0,0,0.52)"
                  mask="url(#otofy-avatar-crop-mask)"
                />
                <circle
                  cx={VIEWPORT_SIZE / 2}
                  cy={VIEWPORT_SIZE / 2}
                  r={VIEWPORT_SIZE / 2 - 4}
                  fill="none"
                  stroke="rgba(255,255,255,0.85)"
                  strokeWidth="1.5"
                />
              </svg>
            </div>
          </div>

          {/* Zoom Slider */}
          <div className="w-full mt-4 flex items-center gap-2.5">
            <button
              type="button"
              disabled={isSaving || zoom <= MIN_ZOOM}
              onClick={() => handleZoomChange(zoom - 0.15)}
              className="p-1.5 rounded-lg text-[#64748B] dark:text-white/60 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] disabled:opacity-35 transition-colors"
            >
              <ZoomOut size={15} />
            </button>
            <input
              type="range"
              min={MIN_ZOOM}
              max={MAX_ZOOM}
              step={0.02}
              value={zoom}
              disabled={isSaving}
              onChange={(e) => handleZoomChange(parseFloat(e.target.value))}
              className="flex-1 accent-[#142347] dark:accent-white h-1.5 cursor-pointer"
            />
            <button
              type="button"
              disabled={isSaving || zoom >= MAX_ZOOM}
              onClick={() => handleZoomChange(zoom + 0.15)}
              className="p-1.5 rounded-lg text-[#64748B] dark:text-white/60 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] disabled:opacity-35 transition-colors"
            >
              <ZoomIn size={15} />
            </button>
            <button
              type="button"
              disabled={isSaving || (zoom === 1 && offset.x === 0 && offset.y === 0)}
              onClick={() => {
                setZoom(1);
                setOffset({ x: 0, y: 0 });
              }}
              title={isRu ? 'Сбросить' : 'Reset'}
              className="p-1.5 rounded-lg text-[#64748B] dark:text-white/60 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] disabled:opacity-35 transition-colors"
            >
              <RotateCcw size={14} />
            </button>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-black/[0.06] dark:border-white/[0.08] flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={isSaving}
            onClick={onCancel}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-[#64748B] dark:text-white/70 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors disabled:opacity-40"
          >
            {isRu ? 'Отмена' : 'Cancel'}
          </button>
          <button
            type="button"
            disabled={isSaving || !naturalSize}
            onClick={handleConfirm}
            className="px-4 py-2 rounded-xl text-xs font-semibold bg-[#142347] hover:bg-[#1E3363] text-white dark:bg-white dark:hover:bg-white/90 dark:text-black transition-all flex items-center gap-1.5 disabled:opacity-50"
          >
            {isSaving ? (
              <>
                <Loader2 size={14} className="animate-spin" />
                {isRu ? 'Сохранение...' : 'Saving...'}
              </>
            ) : (
              <>
                <Check size={14} />
                {isRu ? 'Сохранить' : 'Save Avatar'}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
