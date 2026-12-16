import React, { useRef, useCallback } from 'react';
import { Maximize2 } from 'lucide-react';
import { CoverImage } from './CoverImage';
import { PlaceholderArtwork } from './PlaceholderArtwork';
import { useAudioReactive } from '../audio/useAudioReactive';
import type { ExtractedColors } from '../utils/colorExtractor';
import type { IconType, SourceType } from '../types';

interface LivingCoverStageProps {
  artworkUrl?: string;
  title?: string;
  artist?: string;
  iconName?: IconType;
  source?: SourceType;
  sourceId?: string;
  gradientFrom?: string;
  gradientTo?: string;
  extractedColors: ExtractedColors;
  isPlaying: boolean;
  isActiveStage: boolean;
  sizeClassName?: string;
  onOpenLightbox: () => void;
  onOpenContextMenu: (e: React.MouseEvent) => void;
}

function hexOrColorAlpha(color: string, alpha: number): string {
  const hex = (color || '').trim();
  if (hex.startsWith('#')) {
    const clean = hex.slice(1);
    if (clean.length === 3) {
      const r = parseInt(clean[0] + clean[0], 16);
      const g = parseInt(clean[1] + clean[1], 16);
      const b = parseInt(clean[2] + clean[2], 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
      }
    } else if (clean.length === 6) {
      const r = parseInt(clean.slice(0, 2), 16);
      const g = parseInt(clean.slice(2, 4), 16);
      const b = parseInt(clean.slice(4, 6), 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
      }
    }
  }
  return `color-mix(in srgb, ${color || '#ffffff'} ${Math.round(alpha * 100)}%, transparent)`;
}

export const LivingCoverStage: React.FC<LivingCoverStageProps> = ({
  artworkUrl,
  title,
  artist,
  iconName,
  source,
  sourceId,
  gradientFrom,
  gradientTo,
  extractedColors,
  isPlaying,
  isActiveStage,
  sizeClassName = 'w-[clamp(230px,25vw,380px)]',
  onOpenLightbox,
  onOpenContextMenu,
}) => {
  const haloRef = useRef<HTMLDivElement | null>(null);
  const tiltRef = useRef<HTMLDivElement | null>(null);
  const glareRef = useRef<HTMLDivElement | null>(null);

  // Pure GPU-composited audio-reactive halo pulse (auto-stops on pause & visual-sleep)
  useAudioReactive(haloRef, { isEnabled: isActiveStage });

  const handlePointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const card = tiltRef.current;
    const glare = glareRef.current;
    if (!card) return;

    const rect = card.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const px = ((e.clientX - rect.left) / rect.width) * 100;
    const py = ((e.clientY - rect.top) / rect.height) * 100;
    const nx = (px - 50) / 50; // -1..1
    const ny = (py - 50) / 50; // -1..1

    const rotX = (-ny * 7.5).toFixed(2);
    const rotY = (nx * 7.5).toFixed(2);

    card.style.transition = 'transform 90ms cubic-bezier(0.22, 1, 0.36, 1)';
    card.style.transform = `perspective(920px) rotateX(${rotX}deg) rotateY(${rotY}deg) scale3d(1.018, 1.018, 1)`;

    if (glare) {
      glare.style.background = `radial-gradient(circle at ${px.toFixed(1)}% ${py.toFixed(
        1
      )}%, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0.06) 34%, transparent 66%)`;
      glare.style.opacity = '1';
    }
  }, []);

  const handlePointerLeave = useCallback(() => {
    const card = tiltRef.current;
    const glare = glareRef.current;
    if (card) {
      card.style.transition = 'transform 460ms cubic-bezier(0.22, 1, 0.36, 1)';
      card.style.transform = 'perspective(920px) rotateX(0deg) rotateY(0deg) scale3d(1, 1, 1)';
    }
    if (glare) {
      glare.style.opacity = '0';
    }
  }, []);

  // True Gaussian-like closest-side falloff so alpha reaches exact 0 well inside bounds (zero hard circle edge)
  const auraGradient = [
    `radial-gradient(closest-side at 46% 45%, ${hexOrColorAlpha(
      extractedColors.primary,
      0.42
    )} 0%, ${hexOrColorAlpha(extractedColors.primary, 0.24)} 28%, ${hexOrColorAlpha(
      extractedColors.primary,
      0.09
    )} 56%, ${hexOrColorAlpha(extractedColors.primary, 0.02)} 78%, transparent 100%)`,
    `radial-gradient(closest-side at 56% 56%, ${hexOrColorAlpha(
      extractedColors.accent || extractedColors.secondary,
      0.32
    )} 0%, ${hexOrColorAlpha(
      extractedColors.accent || extractedColors.secondary,
      0.14
    )} 36%, ${hexOrColorAlpha(
      extractedColors.accent || extractedColors.secondary,
      0.03
    )} 70%, transparent 100%)`,
  ].join(', ');

  return (
    <div className={`relative aspect-square shrink-0 select-none ${sizeClassName}`}>
      {/* Layer 1: Seamless volumetric audio-reactive ambient light (zero blur pass, zero clipped circle edge) */}
      <div
        ref={haloRef}
        aria-hidden="true"
        className={`pointer-events-none absolute -inset-[44%] transition-opacity duration-700 ${
          isPlaying ? 'opacity-95' : 'opacity-45'
        }`}
        style={{ backgroundImage: auraGradient }}
      />

      {/* Layer 2: Play/Pause spring scale physics */}
      <div
        className={`relative w-full h-full transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          isPlaying ? 'scale-100' : 'scale-[0.91]'
        }`}
      >
        {/* Layer 3: Slow cinematic float while playing (auto-paused in body.visual-sleep) */}
        <div className={`w-full h-full ${isPlaying ? 'otofy-cover-floating' : ''}`}>
          {/* Layer 4: Interactive 3D parallax card + specular glare */}
          <div
            ref={tiltRef}
            onPointerMove={handlePointerMove}
            onPointerLeave={handlePointerLeave}
            onClick={() => {
              if (artworkUrl) onOpenLightbox();
            }}
            onContextMenu={(e) => {
              if (!artworkUrl) return;
              e.preventDefault();
              e.stopPropagation();
              onOpenContextMenu(e);
            }}
            style={{
              transform: 'perspective(920px) rotateX(0deg) rotateY(0deg) scale3d(1, 1, 1)',
              transformStyle: 'preserve-3d',
            }}
            className={`group relative w-full h-full rounded-[22px] overflow-hidden ring-1 ring-white/15 bg-[#0A0C12] transition-shadow duration-500 ${
              isPlaying
                ? 'shadow-[0_30px_80px_rgba(0,0,0,0.72),0_0_0_1px_rgba(255,255,255,0.08)]'
                : 'shadow-[0_14px_38px_rgba(0,0,0,0.52)]'
            } ${artworkUrl ? 'cursor-pointer' : 'cursor-default'}`}
          >
            {artworkUrl ? (
              <CoverImage
                src={artworkUrl}
                tier="full"
                alt={title ? `${title}${artist ? ` — ${artist}` : ''}` : 'Cover artwork'}
                className="w-full h-full object-cover select-none"
                draggable={false}
              />
            ) : (
              <PlaceholderArtwork
                icon={iconName}
                imageUrl={artworkUrl}
                source={source}
                sourceId={sourceId}
                gradientFrom={gradientFrom}
                gradientTo={gradientTo}
                size="100%"
                iconSize={88}
                rounded="rounded-[22px]"
                className="w-full h-full"
              />
            )}

            {/* Inner crisp glass rim bevel */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-[22px] ring-1 ring-inset ring-white/15"
            />

            {/* Dynamic specular light reflection following pointer */}
            <div
              ref={glareRef}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300"
            />

            {/* Subtle discoverable zoom indicator on hover */}
            {artworkUrl && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute bottom-3.5 right-3.5 w-8 h-8 rounded-full bg-black/55 backdrop-blur-md border border-white/15 text-white/85 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-200"
              >
                <Maximize2 size={14} />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
