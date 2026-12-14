import React, { useEffect, useMemo, useRef } from 'react';
import { audioEngine } from '../audio/AudioEngine';
import { usePlayerStore } from '../store/playerStore';
import type { LrcLine, LrcWord } from '../services/lyricsService';
import { shouldAnimateVisuals, subscribeVisualActivity } from '../utils/windowVisibility';

export interface LiquidWordLineProps {
  line: LrcLine;
  isActive: boolean;
  isPlaying?: boolean;
  themeMode?: 'dark' | 'light';
  hasWordSync?: boolean;
  enableWordGlow?: boolean;
  nextLineTime?: number;
  lineDurationSec?: number;
}

/**
 * Splits a line-synced lyric line into synthetic word timings across
 * [line.time, line.time + clampedDuration] so long instrumental gaps don't crawl.
 */
function buildLineSyncedWords(
  line: LrcLine,
  nextLineTime?: number,
  lineDurationSec?: number
): LrcWord[] {
  const trimmed = line.text.trim();
  if (!trimmed) return [];
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];

  const startSec = line.time;
  let totalDuration: number;

  if (typeof nextLineTime === 'number' && Number.isFinite(nextLineTime) && nextLineTime > startSec) {
    const rawDuration = nextLineTime - startSec;
    totalDuration = Math.max(0.2, Math.min(rawDuration, Math.max(2.5, tokens.length * 0.55), 7.0));
  } else if (typeof lineDurationSec === 'number' && Number.isFinite(lineDurationSec) && lineDurationSec > 0) {
    totalDuration = Math.max(0.2, Math.min(lineDurationSec, Math.max(2.5, tokens.length * 0.55), 7.0));
  } else {
    totalDuration = Math.min(Math.max(2.5, tokens.length * 0.52), 7.0);
  }

  const endSec = startSec + totalDuration;
  let totalWeight = 0;
  const weights = tokens.map((token) => {
    const weight = Math.max(2, token.length);
    totalWeight += weight;
    return weight;
  });

  let cursor = startSec;
  return tokens.map((text, idx) => {
    const slice = totalDuration * (weights[idx] / totalWeight);
    const begin = cursor;
    const end = idx === tokens.length - 1 ? endSec : begin + slice;
    cursor = end;
    return { text, begin, end };
  });
}

export const LiquidWordLine: React.FC<LiquidWordLineProps> = React.memo(
  ({
    line,
    isActive,
    isPlaying = true,
    themeMode = 'dark',
    hasWordSync = true,
    enableWordGlow = false,
    nextLineTime,
    lineDurationSec,
  }) => {
    const fillRefs = useRef<Array<HTMLSpanElement | null>>([]);
    const glowRefs = useRef<Array<HTMLSpanElement | null>>([]);
    const lastPctRef = useRef<number[]>([]);
    const lastGlowRef = useRef<number[]>([]);

    const hasNativeWords = Boolean(hasWordSync && line.words && line.words.length > 0);

    const effectiveWords = useMemo<LrcWord[]>(() => {
      if (hasNativeWords && line.words) {
        return line.words;
      }
      if (enableWordGlow) {
        return buildLineSyncedWords(line, nextLineTime, lineDurationSec);
      }
      return [];
    }, [hasNativeWords, line, enableWordGlow, nextLineTime, lineDurationSec]);

    useEffect(() => {
      if (!isActive || effectiveWords.length === 0) return;

      const words = effectiveWords;
      fillRefs.current.length = words.length;
      glowRefs.current.length = words.length;
      lastPctRef.current = new Array(words.length).fill(-1);
      lastGlowRef.current = new Array(words.length).fill(-1);

      const applyWordsAt = (nowSec: number) => {
        for (let i = 0; i < words.length; i++) {
          const fillEl = fillRefs.current[i];
          if (!fillEl) continue;
          const w = words[i];
          const duration = Math.max(0.01, w.end - w.begin);

          let pct: number;
          let glow = 0;

          if (nowSec < w.begin) {
            pct = 0;
            glow = 0;
          } else if (nowSec >= w.begin && nowSec < w.end) {
            const progress = Math.max(0, Math.min(1, (nowSec - w.begin) / duration));
            pct = Math.round(progress * 1000) / 10;

            if (enableWordGlow) {
              const fadeInDuration = Math.min(0.14, duration / 2.5);
              const timeIn = nowSec - w.begin;
              glow = Math.round(Math.min(1, timeIn / Math.max(0.001, fadeInDuration)) * 1000) / 1000;
            }
          } else {
            pct = 100;
            if (enableWordGlow) {
              const fadeOutDuration = Math.min(0.18, Math.max(0.10, duration / 2));
              const timeSinceEnd = nowSec - w.end;
              glow =
                timeSinceEnd < fadeOutDuration
                  ? Math.round(Math.max(0, 1 - timeSinceEnd / fadeOutDuration) * 1000) / 1000
                  : 0;
            }
          }

          const prevPct = lastPctRef.current[i];
          const hitBoundaryPct = (pct <= 0 && prevPct !== 0) || (pct >= 100 && prevPct !== 100);
          if (prevPct === -1 || hitBoundaryPct || Math.abs(pct - prevPct) >= 0.2) {
            lastPctRef.current[i] = pct;
            if (pct <= 0) {
              fillEl.style.setProperty('--wp', '0%');
              fillEl.style.visibility = 'hidden';
              fillEl.style.willChange = 'auto';
            } else if (pct >= 100) {
              fillEl.style.setProperty('--wp', '100%');
              fillEl.style.visibility = 'visible';
              fillEl.style.willChange = 'auto';
            } else {
              fillEl.style.visibility = 'visible';
              fillEl.style.willChange = 'clip-path';
              fillEl.style.setProperty('--wp', `${pct}%`);
            }
          }

          if (enableWordGlow) {
            const prevGlow = lastGlowRef.current[i];
            const hitBoundaryGlow =
              (glow <= 0 && prevGlow !== 0) || (glow >= 1 && prevGlow !== 1);
            if (prevGlow === -1 || hitBoundaryGlow || Math.abs(glow - prevGlow) >= 0.002) {
              lastGlowRef.current[i] = glow;
              const glowEl = glowRefs.current[i];
              if (glowEl) {
                if (glow <= 0) {
                  glowEl.style.setProperty('--wg', '0');
                  glowEl.style.visibility = 'hidden';
                  glowEl.style.willChange = 'auto';
                } else {
                  glowEl.style.visibility = 'visible';
                  glowEl.style.willChange = 'opacity';
                  glowEl.style.setProperty('--wg', `${glow}`);
                }
              }
            }
          }
        }
      };

      applyWordsAt(audioEngine.currentTime || 0);

      if (!isPlaying) {
        const unsubStore = usePlayerStore.subscribe((state, prev) => {
          if (!state.isPlaying && state.currentTime !== prev.currentTime) {
            applyWordsAt(state.currentTime);
          }
        });
        return () => {
          unsubStore();
        };
      }

      let rafId = 0;
      let running = true;

      const tick = () => {
        if (!running || !shouldAnimateVisuals()) {
          rafId = 0;
          return;
        }
        applyWordsAt(audioEngine.currentTime || 0);
        rafId = requestAnimationFrame(tick);
      };

      const handleVisualActivity = (active: boolean) => {
        if (!running) return;
        if (active) {
          applyWordsAt(audioEngine.currentTime || 0);
          if (!rafId) rafId = requestAnimationFrame(tick);
        } else if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      };

      if (shouldAnimateVisuals()) {
        rafId = requestAnimationFrame(tick);
      }
      const unsubVis = subscribeVisualActivity(handleVisualActivity);

      return () => {
        running = false;
        unsubVis();
        if (rafId) cancelAnimationFrame(rafId);
      };
    }, [isActive, isPlaying, enableWordGlow, effectiveWords]);

    if (!isActive || effectiveWords.length === 0) {
      return <span>{line.text}</span>;
    }

    const isLight = themeMode === 'light';
    const solidColor = isLight ? '#142347' : '#FFFFFF';
    const dimmedColor = isLight ? 'rgba(20, 35, 71, 0.35)' : 'rgba(255, 255, 255, 0.38)';
    const glowTextShadow = isLight
      ? '0 0 6px rgba(20, 35, 71, 0.2)'
      : '0 0 14px rgba(255, 255, 255, 0.75), 0 0 24px rgba(255, 255, 255, 0.28)';

    return (
      <span>
        {effectiveWords.map((w, idx) => {
          const separator = idx < effectiveWords.length - 1 ? ' ' : '';
          return (
            <React.Fragment key={idx}>
              <span className="relative inline-block">
                {enableWordGlow && (
                  <span
                    ref={(el) => {
                      glowRefs.current[idx] = el;
                    }}
                    aria-hidden="true"
                    className="pointer-events-none select-none absolute inset-0"
                    style={
                      {
                        '--wg': '0',
                        color: 'transparent',
                        textShadow: glowTextShadow,
                        opacity: 'var(--wg, 0)',
                        visibility: 'hidden',
                      } as React.CSSProperties
                    }
                  >
                    {w.text}
                  </span>
                )}
                <span className="relative" style={{ color: dimmedColor }}>
                  {w.text}
                </span>
                <span
                  ref={(el) => {
                    fillRefs.current[idx] = el;
                  }}
                  aria-hidden="true"
                  className="pointer-events-none select-none absolute inset-0"
                  style={
                    {
                      '--wp': '0%',
                      color: solidColor,
                      clipPath: 'inset(0 calc(100% - var(--wp, 0%)) 0 0)',
                      visibility: 'hidden',
                    } as React.CSSProperties
                  }
                >
                  {w.text}
                </span>
              </span>
              {separator}
            </React.Fragment>
          );
        })}
      </span>
    );
  }
);

LiquidWordLine.displayName = 'LiquidWordLine';
