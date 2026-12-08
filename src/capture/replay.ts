import { gzipJson } from '../shared/transport';
import { MAX_REPLAY_BYTES } from '../shared/report';
import type { ReplayEvent } from './types';

export type ReplayAttachment = {
  replay: Blob | null;
  durationMs: number;
  /** Replay events existed, but compression failed or could not fit the size limit. */
  dropped: boolean;
};

const MAX_COMPRESSION_ATTEMPTS = 4;

/** Size-trim a snapshot, leaving the live buffer intact for another submission. */
export async function compressReplay(segments: ReplayEvent[][]): Promise<ReplayAttachment> {
  const dropped: ReplayAttachment = { replay: null, durationMs: 0, dropped: true };
  for (let attempt = 0; attempt < MAX_COMPRESSION_ATTEMPTS; attempt++) {
    const events = segments.flat();
    if (events.length === 0) {
      return attempt === 0 ? { replay: null, durationMs: 0, dropped: false } : dropped;
    }

    let replay: Blob | null;
    try {
      replay = await gzipJson(events);
    } catch {
      return dropped;
    }
    if (!replay) {
      return dropped;
    }
    if (replay.size <= MAX_REPLAY_BYTES) {
      const durationMs =
        events.length > 1 ? events[events.length - 1]!.timestamp - events[0]!.timestamp : 0;
      return { replay, durationMs, dropped: false };
    }
    if (segments.length <= 1) {
      return dropped;
    }
    segments = segments.slice(1);
  }
  return dropped;
}
