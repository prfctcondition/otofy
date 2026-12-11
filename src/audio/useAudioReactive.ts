import { useEffect, useRef, type RefObject } from 'react';
import { audioEngine } from './AudioEngine';
import { usePlayerStore } from '../store/playerStore';
import { shouldAnimateVisuals, subscribeVisualActivity } from '../utils/windowVisibility';

interface AudioReactiveOptions {
  baseScale?: number;
  maxScaleDelta?: number;
  maxGlowDelta?: number;
  isEnabled?: boolean;
}

export function useAudioReactive(
  targetRef: RefObject<HTMLDivElement | null>,
  options: AudioReactiveOptions = {}
) {
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isEnabled = options.isEnabled ?? true;

  const stateRef = useRef({
    bassFollower: 0,
    midFollower: 0,
    beatImpulse: 0,
    lastBeatSignal: 0,
    smoothScale: 1.0,
    smoothOpacity: 0.9,
  });

  useEffect(() => {
    const el = targetRef.current;
    if (!el || !isEnabled || !isPlaying) {
      if (el) {
        el.style.transform = '';
        el.style.opacity = '';
        el.style.willChange = 'auto';
      }
      return;
    }

    let rafId = 0;
    let isRunning = false;
    const state = stateRef.current;

    const resetVisualState = () => {
      state.bassFollower = 0;
      state.midFollower = 0;
      state.beatImpulse = 0;
      state.smoothScale = 1.0;
      state.smoothOpacity = 0.9;
      el.style.transform = '';
      el.style.opacity = '';
      el.style.willChange = 'auto';
    };

    const stopLoop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      isRunning = false;
      resetVisualState();
    };

    const tick = () => {
      if (!isRunning) return;
      if (!shouldAnimateVisuals() || audioEngine.paused) {
        stopLoop();
        return;
      }

      const { bass, mid, high } = audioEngine.getAudioEnergy();

      state.bassFollower += (bass - state.bassFollower) / 3.6;
      state.midFollower += (mid - state.midFollower) / 4.2;

      const beatSignal = bass / 0.6 + mid / 0.4;
      const delta = beatSignal - state.lastBeatSignal;
      state.lastBeatSignal = beatSignal;

      if (delta > 0.026) {
        state.beatImpulse = Math.min(1.0, state.beatImpulse + delta / 0.15);
      }

      state.beatImpulse += (0 - state.beatImpulse) / 5.0;

      // Pure GPU-composited transform + opacity (zero CSS filter passes on full-screen layer)
      const targetScale = 1.0 + state.bassFollower / 22.0 + state.beatImpulse / 16.0;
      const targetOpacity = Math.min(1.0, 0.85 + state.bassFollower / 8.0 + state.beatImpulse / 6.0 + high / 14.0);

      state.smoothScale += (targetScale - state.smoothScale) / 2.2;
      state.smoothOpacity += (targetOpacity - state.smoothOpacity) / 2.2;

      el.style.transform = `scale3d(${state.smoothScale.toFixed(4)}, ${state.smoothScale.toFixed(4)}, 1)`;
      el.style.opacity = state.smoothOpacity.toFixed(3);

      rafId = requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (isRunning || !shouldAnimateVisuals()) return;
      isRunning = true;
      el.style.transformOrigin = 'center center';
      el.style.willChange = 'transform, opacity';
      rafId = requestAnimationFrame(tick);
    };

    if (shouldAnimateVisuals()) {
      startLoop();
    }

    const unsubVisibility = subscribeVisualActivity((active) => {
      if (active && isPlaying) {
        startLoop();
      } else {
        stopLoop();
      }
    });

    return () => {
      unsubVisibility();
      stopLoop();
    };
  }, [isPlaying, isEnabled, targetRef]);
}
