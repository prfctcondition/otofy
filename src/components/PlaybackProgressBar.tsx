import React, { useEffect, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { usePlayerStore, parseDurationToSeconds } from '../store/playerStore';
import { useCloudAccountStore } from '../store/cloudAccountStore';
import { useConnectStore } from '../store/connectStore';
import { useTranslation } from '../i18n';
import { audioEngine } from '../audio/AudioEngine';
import {
  isUnfocusedVisible,
  isVisualSleep,
  shouldAnimateVisuals,
  subscribeVisualActivity,
} from '../utils/windowVisibility';

interface PlaybackProgressBarProps {
  variant?: 'dock' | 'fullscreen';
}

export function formatPlaybackTime(secs: number): string {
  if (!Number.isFinite(secs) || secs < 0 || Number.isNaN(secs)) return '0:00';
  const mins = Math.floor(secs / 60);
  const remainingSecs = Math.floor(secs % 60);
  return `${mins}:${remainingSecs < 10 ? '0' : ''}${remainingSecs}`;
}

export const PlaybackProgressBar: React.FC<PlaybackProgressBarProps> = ({ variant = 'dock' }) => {
  const { t } = useTranslation();
  const isLtGuest = useCloudAccountStore((s) => s.ltRole === 'guest');
  const connectSnapshot = useConnectStore((s) => s.snapshot);
  const sendConnectCommand = useConnectStore((s) => s.sendCommand);
  const remoteDevice =
    connectSnapshot && connectSnapshot.activeDeviceId !== connectSnapshot.localDeviceId
      ? connectSnapshot.devices.find((d) => d.deviceId === connectSnapshot.activeDeviceId) || null
      : null;
  const remoteState = remoteDevice?.state || null;
  const isRemoteActive = Boolean(remoteDevice && remoteState);
  const {
    trackId,
    durationSec,
    durationStr,
    duration,
    isPlaying,
    seek,
    setIsSeeking,
  } = usePlayerStore(
    useShallow((s) => ({
      trackId: s.activeTrack?.id ?? null,
      durationSec: s.activeTrack?.durationSec ?? 0,
      durationStr: s.activeTrack?.duration ?? '',
      duration: s.duration,
      isPlaying: s.isPlaying,
      seek: s.seek,
      setIsSeeking: s.setIsSeeking,
    }))
  );

  const safeDuration = isRemoteActive
    ? Math.max(0, remoteState?.durationSec || remoteState?.track?.durationSec || 0)
    : Number.isFinite(duration) && duration > 0
      ? duration
      : durationSec || (durationStr ? parseDurationToSeconds(durationStr) : 0) || 0;

  const trackRef = useRef<HTMLDivElement>(null);
  const fillRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const timeTextRef = useRef<HTMLSpanElement>(null);

  const trackWidthRef = useRef<number>(0);
  const lastRatioRef = useRef<number>(-1);
  const lastSecRef = useRef<number>(-1);
  const isSeekingRef = useRef<boolean>(false);
  const scrubFractionRef = useRef<number>(0);
  const safeDurationRef = useRef<number>(safeDuration);
  safeDurationRef.current = safeDuration;

  const applyDomProgress = (timeSec: number, durSec: number, force = false) => {
    const ratio = durSec > 0 ? Math.min(1, Math.max(0, timeSec / durSec)) : 0;
    if (force || Math.abs(ratio - lastRatioRef.current) >= 0.0002) {
      lastRatioRef.current = ratio;
      if (fillRef.current) {
        fillRef.current.style.transform = `scaleX(${ratio})`;
      }
      if (thumbRef.current) {
        const px = ratio * trackWidthRef.current;
        thumbRef.current.style.transform = `translate3d(${px}px, -50%, 0) translateX(-50%)`;
      }
    }
    const secInt = Math.max(0, Math.floor(Number.isFinite(timeSec) ? timeSec : 0));
    if (secInt !== lastSecRef.current && timeTextRef.current) {
      lastSecRef.current = secInt;
      timeTextRef.current.textContent = formatPlaybackTime(secInt);
    }
  };

  // Track container width via ResizeObserver to avoid forced layout reads inside rAF
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    trackWidthRef.current = el.clientWidth;

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        trackWidthRef.current = entry.contentRect.width;
      }
      if (!isSeekingRef.current) {
        applyDomProgress(audioEngine.currentTime || 0, safeDurationRef.current, true);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Sync remote device progress when controlling Phone from Desktop
  useEffect(() => {
    if (!isRemoteActive || !remoteState || isSeekingRef.current) return;
    applyDomProgress(remoteState.positionSec || 0, safeDurationRef.current, true);
  }, [isRemoteActive, remoteState?.positionSec, remoteState?.updatedAtMs, remoteState?.track?.id]);

  // Reset display immediately on track or duration change
  useEffect(() => {
    if (isRemoteActive) return;
    lastRatioRef.current = -1;
    lastSecRef.current = -1;
    if (!isSeekingRef.current) {
      applyDomProgress(audioEngine.currentTime || 0, safeDuration, true);
    }
  }, [trackId, safeDuration, isRemoteActive]);

  // Update when paused via external seek or track reset without triggering React re-renders
  useEffect(() => {
    return usePlayerStore.subscribe((state, prev) => {
      if (!state.isPlaying && !isSeekingRef.current && state.currentTime !== prev.currentTime) {
        applyDomProgress(state.currentTime, safeDurationRef.current);
      }
    });
  }, []);

  // High-frequency DOM rAF while visually active; 1 Hz tick if visible but unfocused; 0 timers when hidden
  useEffect(() => {
    if (!isPlaying) {
      if (!isSeekingRef.current) {
        applyDomProgress(audioEngine.currentTime || 0, safeDurationRef.current);
      }
      return;
    }

    let rafId = 0;
    let running = true;
    let lastTickAt = 0;

    const stopRaf = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      lastTickAt = 0;
    };

    const tick = (now: number) => {
      if (!running || isVisualSleep()) {
        rafId = 0;
        return;
      }
      if (isUnfocusedVisible() && lastTickAt > 0 && now - lastTickAt < 15.5) {
        rafId = requestAnimationFrame(tick);
        return;
      }
      lastTickAt = now;
      if (!isSeekingRef.current) {
        applyDomProgress(audioEngine.currentTime || 0, safeDurationRef.current);
      }
      rafId = requestAnimationFrame(tick);
    };

    const syncScheduling = () => {
      if (!running) return;
      if (shouldAnimateVisuals()) {
        if (!isSeekingRef.current) {
          applyDomProgress(audioEngine.currentTime || 0, safeDurationRef.current);
        }
        if (!rafId) {
          rafId = requestAnimationFrame(tick);
        }
      } else {
        stopRaf();
      }
    };

    syncScheduling();
    const unsubscribeVisuals = subscribeVisualActivity(syncScheduling);

    return () => {
      running = false;
      unsubscribeVisuals();
      stopRaf();
    };
  }, [isPlaying]);

  const computeFraction = (clientX: number): number => {
    const el = trackRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isLtGuest) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const frac = computeFraction(e.clientX);
    scrubFractionRef.current = frac;
    isSeekingRef.current = true;
    setIsSeeking(true);
    applyDomProgress(frac * safeDurationRef.current, safeDurationRef.current);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isLtGuest || !isSeekingRef.current) return;
    const frac = computeFraction(e.clientX);
    scrubFractionRef.current = frac;
    applyDomProgress(frac * safeDurationRef.current, safeDurationRef.current);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isSeekingRef.current) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const dur = safeDurationRef.current;
    const targetTime = scrubFractionRef.current * dur;
    isSeekingRef.current = false;
    setIsSeeking(false);
    if (!isLtGuest && dur > 0 && Number.isFinite(targetTime)) {
      if (isRemoteActive) {
        void sendConnectCommand({ action: 'seek', positionSec: targetTime });
      } else {
        seek(targetTime);
      }
      applyDomProgress(targetTime, dur);
    }
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isSeekingRef.current) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    isSeekingRef.current = false;
    setIsSeeking(false);
    applyDomProgress(audioEngine.currentTime || 0, safeDurationRef.current);
  };

  const isFullscreen = variant === 'fullscreen';

  return (
    <div
      className={
        isFullscreen
          ? 'w-full flex items-center gap-3 text-xs text-white/50 font-mono select-none'
          : 'w-full flex items-center gap-2.5 text-[11px] text-[#64748B] dark:text-white/80 font-mono select-none'
      }
    >
      <span
        ref={timeTextRef}
        className={
          isFullscreen
            ? 'w-10 text-right tabular-nums'
            : 'w-10 text-right tabular-nums font-medium text-[#475569] dark:text-white/80'
        }
      >
        0:00
      </span>

      <div
        ref={trackRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        role="slider"
        aria-label="Playback progress"
        aria-valuemin={0}
        aria-valuemax={Math.floor(safeDuration)}
        aria-disabled={isLtGuest}
        title={isLtGuest ? t.player.ltGuestLocked : undefined}
        className={`relative flex-1 flex items-center group h-6 touch-none ${
          isLtGuest ? 'cursor-not-allowed' : 'cursor-pointer'
        }`}
      >
        <div
          className={
            isFullscreen
              ? `w-full h-1 bg-white/20 rounded-full overflow-hidden transition-[height] ${
                  isLtGuest ? 'opacity-65' : 'group-hover:h-1.5'
                }`
              : `w-full h-1.5 bg-black/[0.08] dark:bg-white/[0.12] rounded-full overflow-hidden transition-[height] duration-150 shadow-[inset_0_1px_1.5px_rgba(0,0,0,0.06)] ${
                  isLtGuest ? 'opacity-65' : 'group-hover:h-2'
                }`
          }
        >
          <div
            ref={fillRef}
            className={
              isFullscreen
                ? `w-full h-full rounded-full origin-left ${isLtGuest ? 'bg-white/45' : 'bg-white'}`
                : `w-full h-full rounded-full origin-left ${isLtGuest ? 'bg-[#94A3B8] dark:bg-white/35' : 'bg-[#142347] dark:bg-white'}`
            }
            style={{ transform: 'scaleX(0)' }}
          />
        </div>

        {!isFullscreen && !isLtGuest && (
          <div
            ref={thumbRef}
            className="absolute left-0 top-1/2 w-3.5 h-3.5 rounded-full bg-white border-2 border-[#142347] dark:border-white dark:bg-black shadow-md opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none"
            style={{ transform: 'translate3d(0px, -50%, 0) translateX(-50%)' }}
          />
        )}
      </div>

      <span
        className={
          isFullscreen
            ? 'w-10 tabular-nums'
            : 'w-10 tabular-nums font-medium text-[#475569] dark:text-white/80'
        }
      >
        {formatPlaybackTime(safeDuration)}
      </span>
    </div>
  );
};
