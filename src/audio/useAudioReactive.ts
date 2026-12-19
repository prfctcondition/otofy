import { useEffect, useRef, type RefObject } from 'react';
import { audioEngine } from './AudioEngine';
import { usePlayerStore } from '../store/playerStore';
import { isUnfocusedVisible, shouldAnimateVisuals, subscribeVisualActivity } from '../utils/windowVisibility';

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
    beatEnvelope: 0,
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
    let lastNow = 0;
    const state = stateRef.current;

    const resetVisualState = () => {
      state.bassFollower = 0;
      state.midFollower = 0;
      state.beatImpulse = 0;
      state.beatEnvelope = 0;
      state.smoothScale = 1.0;
      state.smoothOpacity = 0.9;
      lastNow = 0;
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

    const tick = (now: number) => {
      if (!isRunning) return;
      if (!shouldAnimateVisuals() || audioEngine.paused) {
        stopLoop();
        return;
      }

      if (isUnfocusedVisible() && lastNow > 0 && now - lastNow < 32) {
        rafId = requestAnimationFrame(tick);
        return;
      }

      const dt = lastNow > 0 ? Math.min(Math.max((now - lastNow) / 1000, 0.001), 0.1) : 1 / 60;
      lastNow = now;

      const { bass, mid, high } = audioEngine.getAudioEnergy();

      // Framerate-independent exponential smoothing (calibrated to feel identical from 60 to 240+ Hz)
      const alphaBass = 1 - Math.exp(-19.5 * dt);
      const alphaMid = 1 - Math.exp(-16.4 * dt);
      const alphaBeatDecay = 1 - Math.exp(-13.4 * dt);
      const alphaBeatEnv = 1 - Math.exp(-12.0 * dt);
      const alphaSmooth = 1 - Math.exp(-36.4 * dt);

      state.bassFollower += (bass - state.bassFollower) * alphaBass;
      state.midFollower += (mid - state.midFollower) * alphaMid;

      const beatSignal = bass / 0.6 + mid / 0.4;
      const delta = beatSignal - state.beatEnvelope;
      state.beatEnvelope += delta * alphaBeatEnv;

      if (delta > 0.03) {
        state.beatImpulse = Math.max(state.beatImpulse, Math.min(1.0, delta / 0.15));
      }

      state.beatImpulse += (0 - state.beatImpulse) * alphaBeatDecay;

      // Pure GPU-composited transform + opacity (zero CSS filter passes on full-screen layer)
      const targetScale = 1.0 + state.bassFollower / 22.0 + state.beatImpulse / 16.0;
      const targetOpacity = Math.min(1.0, 0.85 + state.bassFollower / 8.0 + state.beatImpulse / 6.0 + high / 14.0);

      state.smoothScale += (targetScale - state.smoothScale) * alphaSmooth;
      state.smoothOpacity += (targetOpacity - state.smoothOpacity) * alphaSmooth;

      el.style.transform = `scale3d(${state.smoothScale.toFixed(4)}, ${state.smoothScale.toFixed(4)}, 1)`;
      el.style.opacity = state.smoothOpacity.toFixed(3);

      rafId = requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (isRunning || !shouldAnimateVisuals()) return;
      isRunning = true;
      lastNow = 0;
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
