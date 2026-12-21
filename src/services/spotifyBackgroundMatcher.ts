import db from '../db/database';
import { usePlayerStore } from '../store/playerStore';
import { enqueueSyncOp, toCanonicalCloudTrack } from './otofyCloudService';

const BACKFILL_FLAG_KEY = 'otofy_sp_cloud_backfill_v1';
const FAILED_IDS_KEY = 'otofy_sp_match_failed_v1';

function loadFailedIds(): Set<string> {
  try {
    const raw = localStorage.getItem(FAILED_IDS_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.filter((x) => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function saveFailedIds(ids: Set<string>): void {
  try {
    localStorage.setItem(FAILED_IDS_KEY, JSON.stringify(Array.from(ids).slice(-5000)));
  } catch {}
}

function normalizeTitleKey(s: string): string {
  return (s || '')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function enqueueMatchedTrackForCloud(trackId: string): Promise<void> {
  try {
    const updated = await db.tracks.get(trackId);
    if (!updated) return;
    const canonical = toCanonicalCloudTrack(updated as any);
    if (!canonical) return;
    const pts = await db.playlistTracks.where('trackId').equals(trackId).toArray();
    for (const pt of pts) {
      await enqueueSyncOp({
        type: 'add_track',
        playlistClientId: pt.playlistId,
        track: canonical,
        position: pt.position,
        addedAt: pt.addedAt,
      });
    }
  } catch {}
}

async function backfillAlreadyMatchedSpotifyTracksToCloud(): Promise<void> {
  try {
    if (localStorage.getItem(BACKFILL_FLAG_KEY) === '1') return;
    const { useCloudAccountStore } = await import('../store/cloudAccountStore');
    const cloud = useCloudAccountStore.getState();
    if (!cloud.user) return;

    const alreadyMatched = await db.tracks
      .filter((t) => Boolean(t.id?.startsWith('sp-')) && Boolean(t.sourceId))
      .toArray();
    if (alreadyMatched.length === 0) {
      localStorage.setItem(BACKFILL_FLAG_KEY, '1');
      return;
    }

    for (const t of alreadyMatched) {
      await enqueueMatchedTrackForCloud(t.id);
    }
    localStorage.setItem(BACKFILL_FLAG_KEY, '1');
    void cloud.syncNow();
  } catch {}
}

export interface SpotifyMatcherProgress {
  active: boolean;
  matched: number;
  total: number;
  currentTrack?: string;
}

let isRunning = false;
let shouldRestart = false;
let progressState: SpotifyMatcherProgress = { active: false, matched: 0, total: 0 };
const listeners = new Set<(state: SpotifyMatcherProgress) => void>();

function emitProgress(next: SpotifyMatcherProgress) {
  progressState = next;
  for (const cb of listeners) {
    try {
      cb(progressState);
    } catch {}
  }
}

export function getSpotifyMatcherProgress(): SpotifyMatcherProgress {
  return progressState;
}

export function subscribeSpotifyMatcherProgress(
  cb: (state: SpotifyMatcherProgress) => void
): () => void {
  listeners.add(cb);
  cb(progressState);
  return () => {
    listeners.delete(cb);
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Quietly resolves unmatched Spotify-imported tracks (`id.startsWith('sp-') && !sourceId`)
 * in tiny background batches so the user gets instant Spotify imports (~2-4s) and
 * zero UI blocking while streams gradually get pinned to permanent YT/SC IDs.
 */
export function startSpotifyBackgroundMatching(): void {
  if (typeof window === 'undefined' || !window.electronAPI?.importAndMatchSpotify) return;
  if (isRunning) {
    shouldRestart = true;
    return;
  }

  isRunning = true;
  void (async () => {
    try {
      // Ensure any previously matched Spotify tracks are also enqueued for Otofy Cloud
      await backfillAlreadyMatchedSpotifyTracksToCloud();

      do {
        shouldRestart = false;
        const failedIds = loadFailedIds();
        const unmatched = await db.tracks
          .filter((t) => Boolean(t.id?.startsWith('sp-')) && !t.sourceId && !failedIds.has(t.id))
          .toArray();

        if (unmatched.length === 0) break;

        const BATCH_SIZE = 6;
        let matchedAny = false;
        let matchedSinceSync = 0;
        let processed = 0;
        const total = unmatched.length;
        emitProgress({
          active: true,
          matched: 0,
          total,
          currentTrack: unmatched[0]?.title,
        });

        for (let i = 0; i < unmatched.length; i += BATCH_SIZE) {
          // Yield while player is actively buffering/resolving a user-selected track
          while (usePlayerStore.getState().isBuffering) {
            await sleep(800);
          }

          const batch = unmatched.slice(i, i + BATCH_SIZE);
          emitProgress({
            active: true,
            matched: processed,
            total,
            currentTrack: batch[0]?.title,
          });
          try {
            const payload = batch.map((t) => ({
              title: t.title,
              artist: t.artist,
              artists: t.artists,
              durationMs: (t.durationSec || 0) * 1000,
              durationSec: t.durationSec || 0,
            }));

            const res = await window.electronAPI!.importAndMatchSpotify!({
              tracks: payload,
              playlistTitle: 'Background Match',
            });
            const results = res?.tracks || [];
            const matchedBatchIds = new Set<string>();

            for (let rIdx = 0; rIdx < results.length; rIdx++) {
              const m = results[rIdx];
              if (!m?.sourceId) continue;
              const rawMatchTitle = ((m as any).matchedTitle as string | undefined) || m.title || '';
              const exactKey = rawMatchTitle.toLowerCase().trim();
              const normKey = normalizeTitleKey(rawMatchTitle);
              const normAltKey = normalizeTitleKey(m.title || '');
              const target =
                batch.find(
                  (b) =>
                    !matchedBatchIds.has(b.id) &&
                    (b.title.toLowerCase().trim() === exactKey ||
                      b.title.toLowerCase().trim() === (m.title || '').toLowerCase().trim() ||
                      (normKey.length >= 2 && normalizeTitleKey(b.title) === normKey) ||
                      (normAltKey.length >= 2 && normalizeTitleKey(b.title) === normAltKey))
                ) ||
                // If result count equals batch count, align by index as last resort
                (results.length === batch.length && !matchedBatchIds.has(batch[rIdx].id) ? batch[rIdx] : undefined);

              if (target) {
                matchedBatchIds.add(target.id);
                await db.tracks.update(target.id, {
                  sourceId: m.sourceId,
                  source: m.source || 'YT',
                  sourceLabel: m.sourceLabel || (m.source === 'SC' ? 'SoundCloud' : 'YouTube Music'),
                  externalUrl: m.externalUrl || target.externalUrl,
                  artworkUrl: target.artworkUrl || m.artworkUrl,
                });
                await enqueueMatchedTrackForCloud(target.id);
                matchedAny = true;
                matchedSinceSync++;
              }
            }

            // Record genuinely unmatchable tracks so they are not retried endlessly on every restart
            let failedAdded = false;
            for (const b of batch) {
              if (!matchedBatchIds.has(b.id)) {
                failedIds.add(b.id);
                failedAdded = true;
              }
            }
            if (failedAdded) saveFailedIds(failedIds);
          } catch {
            // Non-fatal; next launch or on-demand play will resolve remaining tracks
          }

          processed = Math.min(total, i + batch.length);
          emitProgress({
            active: true,
            matched: processed,
            total,
            currentTrack: batch[batch.length - 1]?.title,
          });

          // Periodically sync matched progress to Otofy Cloud so closing mid-way keeps cloud up to date
          if (matchedSinceSync >= 60) {
            matchedSinceSync = 0;
            try {
              const { useCloudAccountStore } = await import('../store/cloudAccountStore');
              const cloud = useCloudAccountStore.getState();
              if (cloud.user) {
                void cloud.syncNow();
              }
            } catch {}
          }

          // Gentle pacing so we never hammer YouTube search limits
          await sleep(1400);
        }

        if (matchedAny) {
          try {
            const { useCloudAccountStore } = await import('../store/cloudAccountStore');
            const cloud = useCloudAccountStore.getState();
            if (cloud.user) {
              void cloud.syncNow();
            }
          } catch {}
        }
      } while (shouldRestart);
    } finally {
      isRunning = false;
      emitProgress({ active: false, matched: 0, total: 0 });
    }
  })();
}
