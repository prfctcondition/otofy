let electronVisible = true;
let windowFocused = true;
let pauseAnimationsOnBlur = false;

const visibilityListeners = new Set<(visible: boolean) => void>();
const visualListeners = new Set<(active: boolean) => void>();
let initialized = false;
let lastNotifiedVisible = true;
let lastNotifiedVisualActive = true;

function syncPausedClass(visualActive: boolean) {
  if (typeof document !== 'undefined') {
    const sleep = !visualActive;
    document.documentElement?.classList.toggle('otofy-visuals-paused', sleep);
    document.body?.classList.toggle('visual-sleep', sleep);
  }
}

function computeIsHidden(): boolean {
  if (typeof document !== 'undefined' && document.hidden) {
    return true;
  }
  return !electronVisible;
}

function notify() {
  const visible = !computeIsHidden();
  const visualActive = visible && (windowFocused || !pauseAnimationsOnBlur);
  syncPausedClass(visualActive);

  if (visible !== lastNotifiedVisible) {
    lastNotifiedVisible = visible;
    for (const cb of visibilityListeners) {
      try {
        cb(visible);
      } catch {}
    }
  }

  if (visualActive !== lastNotifiedVisualActive) {
    lastNotifiedVisualActive = visualActive;
    for (const cb of visualListeners) {
      try {
        cb(visualActive);
      } catch {}
    }
  }
}

function ensureInit() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  if (typeof document !== 'undefined') {
    windowFocused = typeof document.hasFocus === 'function' ? document.hasFocus() : true;
    document.addEventListener('visibilitychange', notify);
    if (!document.body) {
      document.addEventListener('DOMContentLoaded', () => syncPausedClass(shouldAnimateVisuals()), {
        once: true,
      });
    }
  }

  window.addEventListener('focus', () => {
    windowFocused = true;
    notify();
  });

  window.addEventListener('blur', () => {
    windowFocused = false;
    notify();
  });

  if (window.electronAPI?.onWindowVisibility) {
    window.electronAPI.onWindowVisibility((visible: boolean) => {
      electronVisible = visible;
      notify();
    });
  }

  const electronApiWithFocus = window.electronAPI as
    | (typeof window.electronAPI & { onWindowFocus?: (cb: (focused: boolean) => void) => () => void })
    | undefined;
  if (electronApiWithFocus?.onWindowFocus) {
    electronApiWithFocus.onWindowFocus((focused: boolean) => {
      windowFocused = focused;
      notify();
    });
  }

  lastNotifiedVisible = !computeIsHidden();
  lastNotifiedVisualActive = lastNotifiedVisible && (windowFocused || !pauseAnimationsOnBlur);
  syncPausedClass(lastNotifiedVisualActive);
}

export function isAppVisible(): boolean {
  ensureInit();
  return !computeIsHidden();
}

export function isAppFocused(): boolean {
  ensureInit();
  return windowFocused;
}

export function shouldAnimateVisuals(): boolean {
  ensureInit();
  return !computeIsHidden() && (windowFocused || !pauseAnimationsOnBlur);
}

/**
 * Returns true when the window is open & visible (e.g. on a second monitor) while unfocused
 * and blur-freeze is disabled — allows hot rAF loops to apply gentle eco-throttling without freezing.
 */
export function isUnfocusedVisible(): boolean {
  ensureInit();
  return !computeIsHidden() && !windowFocused && !pauseAnimationsOnBlur;
}

/**
 * Returns true when the window is minimized/hidden OR blurred with pauseAnimationsOnBlur enabled.
 * Reliable even when Chromium occlusion detection (CalculateNativeWinOcclusion) is disabled.
 */
export function isVisualSleep(): boolean {
  return !shouldAnimateVisuals();
}

export function setPauseAnimationsOnBlurState(enabled: boolean): void {
  ensureInit();
  pauseAnimationsOnBlur = enabled;
  notify();
}

export function subscribeAppVisibility(cb: (visible: boolean) => void): () => void {
  ensureInit();
  visibilityListeners.add(cb);
  return () => {
    visibilityListeners.delete(cb);
  };
}

export function subscribeVisualActivity(cb: (active: boolean) => void): () => void {
  ensureInit();
  visualListeners.add(cb);
  return () => {
    visualListeners.delete(cb);
  };
}
