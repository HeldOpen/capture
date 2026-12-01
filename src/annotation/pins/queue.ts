import { reviewKey } from '../storage';
import { newClientId } from './capture';
import type { PinDraft, ReviewState } from './types';

/** A review ends after this long without a Send. */
export const REVIEW_IDLE_MS = 12 * 60 * 60 * 1000;

export { queueKey, reviewKey } from '../storage';

type StoredQueue = { email: string; drafts: PinDraft[] };

/**
 * Queued pins. Drafts persist in sessionStorage so a reload or route change
 * keeps them; crops stay in memory only so screenshots of possibly
 * sensitive pages never enter persistent browser storage. Storage that throws
 * (private mode, quota) degrades to memory.
 */
export class PinQueue {
  private drafts: PinDraft[] = [];
  private readonly cropMap = new Map<string, Blob>();

  constructor(
    private readonly key: string,
    private readonly email: string,
    private readonly storage: Storage | null,
  ) {
    this.load();
  }

  list(): readonly PinDraft[] {
    return this.drafts;
  }

  get size(): number {
    return this.drafts.length;
  }

  crops(): ReadonlyMap<string, Blob> {
    return this.cropMap;
  }

  add(draft: PinDraft): void {
    this.drafts.push(draft);
    this.persist();
  }

  setCrop(clientId: string, blob: Blob): void {
    if (this.drafts.some((draft) => draft.clientId === clientId)) {
      this.cropMap.set(clientId, blob);
    }
  }

  update(clientId: string, comment: string): void {
    const draft = this.drafts.find((candidate) => candidate.clientId === clientId);
    if (!draft) {
      return;
    }
    draft.comment = comment;
    this.persist();
  }

  remove(clientIds: Iterable<string>): void {
    const removedIds = new Set(clientIds);
    this.drafts = this.drafts.filter((draft) => !removedIds.has(draft.clientId));
    for (const id of removedIds) {
      this.cropMap.delete(id);
    }
    this.persist();
  }

  clear(): void {
    this.drafts = [];
    this.cropMap.clear();
    this.persist();
  }

  private persist(): void {
    try {
      if (this.drafts.length === 0) {
        this.storage?.removeItem(this.key);
      } else {
        this.storage?.setItem(
          this.key,
          JSON.stringify({
            email: this.email,
            drafts: this.drafts,
          } satisfies StoredQueue),
        );
      }
    } catch {
      // full or blocked: memory only
    }
  }

  private load(): void {
    try {
      const raw = this.storage?.getItem(this.key);
      if (!raw) {
        return;
      }
      const storedQueue = JSON.parse(raw) as StoredQueue;
      if (storedQueue.email !== this.email || !Array.isArray(storedQueue.drafts)) {
        this.storage?.removeItem(this.key); // another person's queue never comes back
        return;
      }
      this.drafts = storedQueue.drafts;
    } catch {
      // corrupt or blocked: start empty
    }
  }
}

function base64url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The review capability: 32 random bytes, minted here. */
export function newToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return base64url(bytes);
}

/** The current review for this person on this site, or a fresh one. */
export function loadReview(
  storage: Storage | null,
  siteKey: string,
  email: string,
  now: number,
): ReviewState {
  try {
    const raw = storage?.getItem(reviewKey(siteKey));
    if (raw) {
      const review = JSON.parse(raw) as ReviewState;
      const lastActivityAt = review.lastSendAt ?? review.startedAt;
      if (
        review.email === email &&
        typeof review.token === 'string' &&
        typeof review.clientRef === 'string' &&
        now - lastActivityAt < REVIEW_IDLE_MS
      ) {
        return review;
      }
    }
  } catch {
    // corrupt or blocked
  }
  return { email, clientRef: newClientId(), token: newToken(), startedAt: now };
}

export function saveReview(storage: Storage | null, siteKey: string, review: ReviewState): void {
  try {
    storage?.setItem(reviewKey(siteKey), JSON.stringify(review));
  } catch {
    // memory only: a reload starts a new review
  }
}

export function forgetReview(storage: Storage | null, siteKey: string): void {
  try {
    storage?.removeItem(reviewKey(siteKey));
  } catch {
    // nothing to forget
  }
}
