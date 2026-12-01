import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLOSED_MS, OPEN_MS, StatusPoller } from './status';

const setHidden = (hidden: boolean) =>
  Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  setHidden(false);
});

describe('StatusPoller', () => {
  it.each(['terminal', 'aborted'])(
    'resumes after an old %s request settles without overlapping requests',
    async (result) => {
      let resolve!: (keepGoing: boolean) => void;
      let reject!: (error: Error) => void;
      const pending = new Promise<boolean>((resolvePoll, rejectPoll) => {
        resolve = resolvePoll;
        reject = rejectPoll;
      });
      const tick = vi.fn(async () => true).mockImplementationOnce(() => pending);
      const poller = new StatusPoller(tick, document);
      try {
        poller.start();
        poller.stop();
        poller.start();
        poller.poke();
        await vi.advanceTimersByTimeAsync(2 * CLOSED_MS);
        expect(tick).toHaveBeenCalledTimes(1);

        if (result === 'terminal') {
          resolve(false);
        } else {
          reject(new DOMException('Suspended', 'AbortError'));
        }
        await vi.advanceTimersByTimeAsync(0);
        expect(tick).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(CLOSED_MS);
        expect(tick).toHaveBeenCalledTimes(3);
      } finally {
        poller.stop();
      }
    },
  );

  it('polls at once, then every 10 s with the panel open and every 60 s closed', async () => {
    const tick = vi.fn(async () => true);
    const poller = new StatusPoller(tick, document);
    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(tick).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(CLOSED_MS);
    expect(tick).toHaveBeenCalledTimes(2);
    poller.setPanelOpen(true); // opening polls now
    await vi.advanceTimersByTimeAsync(0);
    expect(tick).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(OPEN_MS);
    expect(tick).toHaveBeenCalledTimes(4);
    poller.stop();
    await vi.advanceTimersByTimeAsync(5 * CLOSED_MS);
    expect(tick).toHaveBeenCalledTimes(4);
  });

  it('pauses while the tab is hidden and stops when every pin is terminal', async () => {
    const tick = vi.fn(async () => true);
    const poller = new StatusPoller(tick, document);
    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    setHidden(true);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(5 * CLOSED_MS);
    expect(tick).toHaveBeenCalledTimes(1);
    setHidden(false);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(tick).toHaveBeenCalledTimes(2);
    tick.mockResolvedValue(false);
    await vi.advanceTimersByTimeAsync(CLOSED_MS);
    await vi.advanceTimersByTimeAsync(5 * CLOSED_MS);
    expect(tick).toHaveBeenCalledTimes(3);
  });

  it('a failed poll is retried at the next interval', async () => {
    const tick = vi.fn(async () => {
      throw new Error('offline');
    });
    const poller = new StatusPoller(tick, document);
    poller.start();
    await vi.advanceTimersByTimeAsync(CLOSED_MS);
    expect(tick).toHaveBeenCalledTimes(2);
    poller.stop();
  });
});
