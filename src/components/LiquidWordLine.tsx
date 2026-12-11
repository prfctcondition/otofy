import React, { useEffect, useMemo, useRef } from 'react';
import { audioEngine } from '../audio/AudioEngine';
import { usePlayerStore } from '../store/playerStore';
import type { LrcLine, LrcWord } from '../services/lyricsService';
import { isAppVisible, subscribeAppVisibility } from '../utils/windowVisibility';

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
 * [line.time, nextLineTime || line.time + max(2.2, wordCount * 0.45)].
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
  const fallbackEnd = startSec + Math.max(2.2, tokens.length * 0.45);
  const endSec =
    typeof nextLineTime === 'number' && Number.isFinite(nextLineTime) && nextLineTime > startSec
      ? nextLineTime
      : typeof lineDurationSec === 'number' && Number.isFinite(lineDurationSec) && lineDurationSec > 0
      ? startSec + lineDurationSec
      : fallbackEnd;

  const totalDuration = Math.max(0.2, endSec - startSec);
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
    const wordRefs = useRef<Array<HTMLSpanElement | null>>([]);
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
      wordRefs.current.length = words.length;
      lastPctRef.current = new Array(words.length).fill(-1);
      lastGlowRef.current = new Array(words.length).fill(-1);

      const applyWordsAt = (nowSec: number) => {
        for (let i = 0; i < words.length; i++) {
          const el = wordRefs.current[i];
          if (!el) continue;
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

          if (lastPctRef.current[i] !== pct) {
            lastPctRef.current[i] = pct;
            el.style.setProperty('--wp', `${pct}%`);
          }

          if (enableWordGlow && lastGlowRef.current[i] !== glow) {
            lastGlowRef.current[i] = glow;
            el.style.setProperty('--wg', `${glow}`);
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
        if (!running || !isAppVisible()) {
          rafId = 0;
          return;
        }
        applyWordsAt(audioEngine.currentTime || 0);
        rafId = requestAnimationFrame(tick);
      };

      const handleVis = (visible: boolean) => {
        if (!running) return;
        if (visible) {
          applyWordsAt(audioEngine.currentTime || 0);
          if (!rafId) rafId = requestAnimationFrame(tick);
        } else if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      };

      if (isAppVisible()) {
        rafId = requestAnimationFrame(tick);
      }
      const unsubVis = subscribeAppVisibility(handleVis);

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

    if (!enableWordGlow) {
      return (
        <span>
          {effectiveWords.map((w, idx) => {
            const separator = idx < effectiveWords.length - 1 ? ' ' : '';
            return (
              <React.Fragment key={idx}>
                <span
                  ref={(el) => {
                    wordRefs.current[idx] = el;
                  }}
                  style={
                    {
                      '--wp': '0%',
                      backgroundImage: `linear-gradient(to right, ${solidColor} 0%, ${solidColor} var(--wp), ${dimmedColor} var(--wp), ${dimmedColor} 100%)`,
                      WebkitBackgroundClip: 'text',
                      WebkitTextFillColor: 'transparent',
                    } as React.CSSProperties
                  }
                >
                  {w.text}
                </span>
                {separator}
              </React.Fragment>
            );
          })}
        </span>
      );
    }

    const glowTextShadow = isLight
      ? '0 0 6px rgba(20, 35, 71, 0.2)'
      : '0 0 14px rgba(255, 255, 255, 0.75), 0 0 24px rgba(255, 255, 255, 0.28)';

    return (
      <span>
        {effectiveWords.map((w, idx) => {
          const separator = idx < effectiveWords.length - 1 ? ' ' : '';
          return (
            <React.Fragment key={idx}>
              <span
                ref={(el) => {
                  wordRefs.current[idx] = el;
                }}
                className="relative inline-block"
                style={
                  {
                    '--wp': '0%',
                    '--wg': '0',
                  } as React.CSSProperties
                }
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none select-none absolute inset-0"
                  style={{
                    color: 'transparent',
                    textShadow: glowTextShadow,
                    opacity: 'var(--wg, 0)',
                  }}
                >
                  {w.text}
                </span>
                <span
                  className="relative"
                  style={{
                    backgroundImage: `linear-gradient(to right, ${solidColor} 0%, ${solidColor} var(--wp), ${dimmedColor} var(--wp), ${dimmedColor} 100%)`,
                    WebkitBackgroundClip: 'text',
                    WebkitTextFillColor: 'transparent',
                  }}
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
