// Subtle synthesized Web Audio API notification sounds (zero external asset weight).
// Variant #3: Soft Marimba Double-Pluck at ~30% volume.

let notifAudioCtx: AudioContext | null = null;

function getNotifAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    if (!notifAudioCtx || notifAudioCtx.state === 'closed') {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return null;
      notifAudioCtx = new AudioCtx();
    }
    if (notifAudioCtx.state === 'suspended') {
      void notifAudioCtx.resume().catch(() => {});
    }
    return notifAudioCtx;
  } catch {
    return null;
  }
}

/**
 * Plays a gentle, non-intrusive wooden marimba double-pluck (~30% volume)
 * when someone requests to join the user's Listen Together room.
 */
export function playJoinRequestSound(): void {
  const c = getNotifAudioContext();
  if (!c) return;

  try {
    const now = c.currentTime + 0.015;
    const master = c.createGain();
    // ~30% of original reference level so it never startles over music
    master.gain.setValueAtTime(0.25, now);
    master.connect(c.destination);

    const notes = [
      { t: 0, f: 523.25, dur: 0.13, amp: 0.72 },
      { t: 0.085, f: 783.99, dur: 0.16, amp: 0.82 },
    ];

    for (const n of notes) {
      const st = now + n.t;

      const osc = c.createOscillator();
      const g = c.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.f * 1.03, st);
      osc.frequency.exponentialRampToValueAtTime(n.f, st + 0.015);
      g.gain.setValueAtTime(0.0001, st);
      g.gain.linearRampToValueAtTime(n.amp, st + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, st + n.dur);
      osc.connect(g).connect(master);
      osc.start(st);
      osc.stop(st + n.dur + 0.02);

      const over = c.createOscillator();
      const og = c.createGain();
      over.type = 'triangle';
      over.frequency.setValueAtTime(n.f * 3.98, st);
      og.gain.setValueAtTime(0.0001, st);
      og.gain.linearRampToValueAtTime(n.amp * 0.18, st + 0.002);
      og.gain.exponentialRampToValueAtTime(0.0001, st + 0.032);
      over.connect(og).connect(master);
      over.start(st);
      over.stop(st + 0.04);
    }
  } catch {}
}
