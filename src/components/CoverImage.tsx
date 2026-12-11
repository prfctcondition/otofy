import React, { useState } from 'react';
import { CoverTier, toCoverProtocolUrl } from '../utils/coverUrl';
export type { CoverTier };

export interface CoverImageProps {
  src?: string | null;
  alt?: string;
  tier?: CoverTier;
  className?: string;
  style?: React.CSSProperties;
  loading?: 'lazy' | 'eager';
  fallback?: React.ReactNode;
  onClick?: React.MouseEventHandler<HTMLImageElement>;
}

interface ErrorState {
  forSrc: string;
  stage: 1 | 2;
}

function getNextFallbackUrl(originalSrc: string, currentStage: number): string | null {
  if (
    currentStage === 0 &&
    originalSrc.includes('i.ytimg.com/vi/') &&
    originalSrc.includes('maxresdefault.jpg')
  ) {
    return originalSrc.replace('maxresdefault.jpg', 'hqdefault.jpg');
  }
  return null;
}

export const CoverImage: React.FC<CoverImageProps> = React.memo(
  ({
    src,
    alt = '',
    tier = 'thumb' as CoverTier,
    className = 'w-full h-full object-cover',
    style,
    loading = 'lazy',
    fallback = null,
    onClick,
  }) => {
    const [errState, setErrState] = useState<ErrorState | null>(null);

    const normalizedSrc = src?.trim() || '';
    if (!normalizedSrc) {
      return <>{fallback}</>;
    }

    // Track error stage per exact source string so virtualizer row recycling never shows stale fallback
    const stage = errState && errState.forSrc === normalizedSrc ? errState.stage : 0;

    if (stage >= 2) {
      return <>{fallback}</>;
    }

    let upstreamCandidate = normalizedSrc;
    if (stage === 1) {
      const altUrl = getNextFallbackUrl(normalizedSrc, 0);
      if (!altUrl) {
        return <>{fallback}</>;
      }
      upstreamCandidate = altUrl;
    }

    const finalUrl = toCoverProtocolUrl(upstreamCandidate, tier);
    if (!finalUrl) {
      return <>{fallback}</>;
    }

    const handleError = () => {
      if (stage === 0 && getNextFallbackUrl(normalizedSrc, 0)) {
        setErrState({ forSrc: normalizedSrc, stage: 1 });
      } else {
        setErrState({ forSrc: normalizedSrc, stage: 2 });
      }
    };

    return (
      <img
        src={finalUrl}
        alt={alt}
        className={className}
        style={style}
        loading={loading}
        decoding="async"
        draggable={false}
        referrerPolicy="no-referrer"
        onError={handleError}
        onClick={onClick}
      />
    );
  }
);

CoverImage.displayName = 'CoverImage';
