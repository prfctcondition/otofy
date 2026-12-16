import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { audioEngine } from '../audio/AudioEngine';
import { usePlayerStore } from '../store/playerStore';
import { shouldAnimateVisuals, subscribeVisualActivity } from '../utils/windowVisibility';

export interface TimedLyricLine {
  time: number;
}

/**
 * Binary searches the largest line index with line.time <= currentTimeSec.
 */
export function findActiveLyricIndex(lines: TimedLyricLine[], currentTimeSec: number): number {
  if (!lines || lines.length === 0) return -1;
  let low = 0;
  let high = lines.length - 1;
  let result = -1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    if (lines[mid].time <= currentTimeSec) {
      result = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return result;
}

interface UseLyricsSyncOptions {
  enabled: boolean;
  lines: TimedLyricLine[] | undefined;
  isPlaying: boolean;
  trackKey?: string | null;
}

/**
 * Drives synchronized lyrics at native monitor refresh rate (VSync) using requestAnimationFrame
 * only while the lyrics view is active, the app window is visible, and audio is playing.
 * Triggers React state updates ONLY when the integer activeLineIndex changes.
 */
export function useLyricsSync({ enabled, lines, isPlaying, trackKey }: UseLyricsSyncOptions): number {
  const [activeLineIndex, setActiveLineIndex] = useState<number>(-1);
  const lastIdxRef = useRef<number>(-1);
  const linesRef = useRef<TimedLyricLine[] | undefined>(lines);
  linesRef.current = lines;

  useEffect(() => {
    lastIdxRef.current = -1;
    setActiveLineIndex(-1);
  }, [trackKey]);

  useEffect(() => {
    if (!enabled || !lines || lines.length === 0) {
      if (lastIdxRef.current !== -1) {
        lastIdxRef.current = -1;
        setActiveLineIndex(-1);
      }
      return;
    }

    const getSafePlaybackTime = () => {
      const store = usePlayerStore.getState();
      // While a newly selected track is still resolving/buffering at 0:00, ignore stale currentTime from the previous track
      if (store.isBuffering && store.currentTime === 0) {
        return 0;
      }
      return audioEngine.currentTime || 0;
    };

    const syncAt = (timeSec: number) => {
      const currentLines = linesRef.current;
      if (!currentLines || currentLines.length === 0) return;
      const nextIdx = findActiveLyricIndex(currentLines, timeSec);
      if (nextIdx !== lastIdxRef.current) {
        lastIdxRef.current = nextIdx;
        setActiveLineIndex(nextIdx);
      }
    };

    syncAt(getSafePlaybackTime());

    // Sync paused seeks or track resets without polling rAF
    const unsubStore = usePlayerStore.subscribe((state, prev) => {
      if (!state.isPlaying && state.currentTime !== prev.currentTime) {
        syncAt(state.currentTime);
      }
    });

    if (!isPlaying) {
      return () => unsubStore();
    }

    let rafId = 0;
    let running = true;

    const tick = () => {
      if (!running || !shouldAnimateVisuals()) {
        rafId = 0;
        return;
      }
      syncAt(getSafePlaybackTime());
      rafId = requestAnimationFrame(tick);
    };

    const handleVisualActivity = (active: boolean) => {
      if (!running) return;
      if (active) {
        syncAt(getSafePlaybackTime());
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
      unsubStore();
      unsubVis();
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [enabled, lines, isPlaying]);

  return activeLineIndex;
}

interface UseLyricsAutoScrollOptions {
  containerRef: RefObject<HTMLDivElement | null>;
  activeLineRef: RefObject<HTMLDivElement | null>;
  activeLineIndex: number;
  enabled: boolean;
  pauseMs?: number;
}

/**
 * Smoothly scrolls the active lyric line into view and temporarily pauses
 * auto-scroll for `pauseMs` whenever the user manually scrolls the container.
 */
export function useLyricsAutoScroll({
  containerRef,
  activeLineRef,
  activeLineIndex,
  enabled,
  pauseMs = 3500,
}: UseLyricsAutoScrollOptions): { resumeAutoScroll: () => void } {
  const pausedUntilRef = useRef<number>(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!enabled || !el) return;

    const markUserScroll = () => {
      pausedUntilRef.current = Date.now() + pauseMs;
    };

    el.addEventListener('wheel', markUserScroll, { passive: true });
    el.addEventListener('touchstart', markUserScroll, { passive: true });
    return () => {
      el.removeEventListener('wheel', markUserScroll);
      el.removeEventListener('touchstart', markUserScroll);
    };
  }, [containerRef, enabled, pauseMs]);

  const scrollToActive = useCallback(() => {
    if (!enabled || activeLineIndex < 0) return;
    if (!shouldAnimateVisuals()) return;
    if (Date.now() < pausedUntilRef.current) return;

    const container = containerRef.current;
    const lineEl = activeLineRef.current;
    if (!container || !lineEl) return;

    const containerRect = container.getBoundingClientRect();
    const lineRect = lineEl.getBoundingClientRect();
    const relativeTop = lineRect.top - containerRect.top + container.scrollTop;
    const targetTop = relativeTop - container.clientHeight / 2 + lineEl.clientHeight / 2;

    container.scrollTo({
      top: Math.max(0, targetTop),
      behavior: 'smooth',
    });
  }, [containerRef, activeLineRef, activeLineIndex, enabled]);

  useEffect(() => {
    scrollToActive();
  }, [scrollToActive]);

  const resumeAutoScroll = useCallback(() => {
    pausedUntilRef.current = 0;
  }, []);

  return { resumeAutoScroll };
}
