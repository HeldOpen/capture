import { describe, expect, it } from 'vitest';
import {
  forgetReview,
  loadReview,
  newToken,
  PinQueue,
  queueKey,
  REVIEW_IDLE_MS,
  reviewKey,
  saveReview,
} from './queue';
import type { PinDraft } from './types';

const draft = (id: string): PinDraft => ({
  clientId: id,
  kind: 'element',
  comment: 'c ' + id,
  pageUrl: 'http://h/x',
  pageTitle: '',
  viewport: { w: 1, h: 1 },
  colorScheme: 'light',
  atMs: 0,
  anchor: {
    selector: '#x',
    fallbacks: [],
    role: '',
    name: '',
    text: '',
    source: '',
    bbox: { x: 0, y: 0, w: 1, h: 1, scrollX: 0, scrollY: 0, dpr: 1 },
    dom: { ancestors: [], outer: '', prev: '', next: '' },
  },
});

describe('PinQueue', () => {
  it('persists drafts across a reload but never the crops', () => {
    sessionStorage.clear();
    const queue = new PinQueue(queueKey('hoc_1'), 'a@example.com', sessionStorage);
    queue.add(draft('1'));
    queue.setCrop('1', new Blob(['png'], { type: 'image/png' }));
    expect(queue.crops().size).toBe(1);
    expect(sessionStorage.getItem(queueKey('hoc_1'))).not.toContain('png');
    const reloadedQueue = new PinQueue(queueKey('hoc_1'), 'a@example.com', sessionStorage);
    expect(reloadedQueue.list().map((draft) => draft.clientId)).toEqual(['1']);
    expect(reloadedQueue.crops().size).toBe(0);
  });

  it("drops another person's queue and survives broken storage", () => {
    sessionStorage.clear();
    new PinQueue(queueKey('hoc_1'), 'a@example.com', sessionStorage).add(draft('1'));
    expect(new PinQueue(queueKey('hoc_1'), 'b@example.com', sessionStorage).size).toBe(0);
    expect(sessionStorage.getItem(queueKey('hoc_1'))).toBeNull();
    const blockedStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('full');
      },
      removeItem: () => {},
    } as unknown as Storage;
    const queue = new PinQueue(queueKey('hoc_1'), 'a@example.com', blockedStorage);
    expect(() => queue.add(draft('2'))).not.toThrow();
    expect(queue.size).toBe(1);
  });

  it('update, remove and clear', () => {
    const queue = new PinQueue(queueKey('hoc_2'), 'a@example.com', null);
    queue.add(draft('1'));
    queue.add(draft('2'));
    queue.setCrop('2', new Blob(['png']));
    queue.update('1', 'new words');
    queue.remove(['2']);
    expect(queue.list()).toMatchObject([{ clientId: '1', comment: 'new words' }]);
    expect(queue.crops().size).toBe(0);
    queue.clear();
    expect(queue.size).toBe(0);
  });
});

describe('review state', () => {
  it('mints a 32-byte base64url token and a clientRef, and keeps them for the same person', () => {
    localStorage.clear();
    const review = loadReview(localStorage, 'hoc_1', 'a@example.com', 1000);
    expect(review.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(review.clientRef).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    saveReview(localStorage, 'hoc_1', { ...review, reviewId: 'rev-1' });
    expect(loadReview(localStorage, 'hoc_1', 'a@example.com', 2000)).toMatchObject({
      reviewId: 'rev-1',
      token: review.token,
    });
    expect(loadReview(localStorage, 'hoc_1', 'b@example.com', 2000).reviewId).toBeUndefined();
    expect(
      loadReview(localStorage, 'hoc_1', 'a@example.com', 1000 + REVIEW_IDLE_MS + 1).reviewId,
    ).toBeUndefined();
    expect(localStorage.getItem(reviewKey('hoc_1'))).toContain('rev-1');
    forgetReview(localStorage, 'hoc_1');
    expect(localStorage.getItem(reviewKey('hoc_1'))).toBeNull();
    expect(newToken()).not.toBe(newToken());
  });
});
