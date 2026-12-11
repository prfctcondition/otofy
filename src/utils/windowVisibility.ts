let electronVisible = true;
const listeners = new Set<(visible: boolean) => void>();
let initialized = false;

function notify() {
  const current = isAppVisible();
  for (const cb of listeners) {
    try {
      cb(current);
    } catch {}
  }
}

function ensureInit() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', notify);
  }

  if (window.electronAPI?.onWindowVisibility) {
    window.electronAPI.onWindowVisibility((visible: boolean) => {
      electronVisible = visible;
      notify();
    });
  }
}

export function isAppVisible(): boolean {
  if (typeof document !== 'undefined' && document.hidden) {
    return false;
  }
  return electronVisible;
}

export function subscribeAppVisibility(cb: (visible: boolean) => void): () => void {
  ensureInit();
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
