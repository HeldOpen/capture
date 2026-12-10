import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatClient } from '../api/client';
import { reportActivity } from './activity';

let visibility: DocumentVisibilityState;
let open: boolean;
let latest: bigint;
const ackMessages = vi.fn(async (_request: { seq: bigint }) => ({}));
const report = vi.fn(async (_request: object) => ({}));
const client = { ackMessages, reportActivity: report } as unknown as ChatClient;
const show = (state: DocumentVisibilityState) => {
  visibility = state;
  document.dispatchEvent(new Event('visibilitychange'));
};
const onRead = vi.fn();
const start = (readBefore = 0n) =>
  reportActivity(client, {
    tabsKey: 'ho-chat:site',
    isOpen: () => open,
    latestShown: () => latest,
    readBefore,
    onRead,
  });
/** What a second tab's reports look like from here: it is the other one that is looked at. */
const inBackgroundTab = (run: () => void) => {
  const before = visibility;
  visibility = 'hidden';
  run();
  visibility = before;
};

beforeEach(() => {
  vi.useFakeTimers();
  visibility = 'visible';
  open = true;
  latest = 2n;
  vi.clearAllMocks();
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('acks', () => {
  it('confirms only what an open panel on a visible page showed, never going back', () => {
    const activity = start();
    open = false;
    activity.shown();
    open = true;
    visibility = 'hidden';
    activity.shown();
    expect(ackMessages).not.toHaveBeenCalled();
    show('visible');
    expect(ackMessages).toHaveBeenLastCalledWith({ seq: 2n });
    latest = 1n;
    activity.shown();
    expect(ackMessages).toHaveBeenCalledOnce();
    activity.stop();
  });

  it('sends a failed ack again', async () => {
    ackMessages.mockRejectedValueOnce(new Error('offline'));
    const activity = start();
    activity.shown();
    await vi.advanceTimersByTimeAsync(0);
    activity.shown();
    expect(ackMessages).toHaveBeenCalledTimes(2);
    activity.stop();
  });
});

describe('a read reply whose ack failed', () => {
  beforeEach(() => {
    ackMessages.mockRejectedValueOnce(new Error('offline'));
  });

  it('is acked on reconnect, even with the panel closed since', async () => {
    const activity = start();
    activity.shown();
    open = false;
    await vi.advanceTimersByTimeAsync(0);
    activity.reconnected();
    expect(ackMessages).toHaveBeenCalledTimes(2);
    expect(ackMessages).toHaveBeenLastCalledWith({ seq: 2n });
    activity.stop();
  });

  it('is acked again while the stream stays up', async () => {
    const activity = start();
    activity.shown();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(ackMessages).toHaveBeenCalledTimes(2);
    activity.stop();
  });

  it('is acked by the next page load', () => {
    ackMessages.mockReset().mockResolvedValue({});
    open = false;
    const activity = start(7n);
    activity.reconnected();
    expect(ackMessages).toHaveBeenCalledWith({ seq: 7n });
    activity.stop();
  });
});

describe('several tabs', () => {
  it('lets no hidden or idle tab override the one being used', () => {
    const active = start();
    let background!: ReturnType<typeof start>;
    inBackgroundTab(() => {
      background = start();
      background.reconnected();
    });
    expect(report).not.toHaveBeenCalled();
    active.stop();
    inBackgroundTab(() => background.reconnected());
    expect(report).toHaveBeenLastCalledWith({ pageVisible: false, idle: false });
    background.stop();
  });

  it('reports hidden once the last tab in use is left', () => {
    const activity = start();
    show('hidden');
    expect(report).toHaveBeenLastCalledWith({ pageVisible: false, idle: false });
    activity.stop();
  });
});

describe('presence reports', () => {
  it('reports only changes, and once more on request', () => {
    const activity = start();
    window.dispatchEvent(new Event('keydown'));
    expect(report).not.toHaveBeenCalled();
    vi.advanceTimersByTime(120_000);
    expect(report).toHaveBeenLastCalledWith({ pageVisible: true, idle: true });
    window.dispatchEvent(new Event('pointerdown'));
    expect(report).toHaveBeenLastCalledWith({ pageVisible: true, idle: false });
    show('hidden');
    expect(report).toHaveBeenLastCalledWith({ pageVisible: false, idle: false });
    show('hidden');
    expect(report).toHaveBeenCalledTimes(3);
    activity.reconnected();
    expect(report).toHaveBeenCalledTimes(4);
    activity.stop();
  });

  it('leaves no listener or timer behind', () => {
    start().stop();
    for (const type of ['keydown', 'pointerdown', 'scroll']) {
      window.dispatchEvent(new Event(type));
    }
    show('hidden');
    expect(vi.getTimerCount()).toBe(0);
    expect(report).not.toHaveBeenCalled();
    expect(ackMessages).not.toHaveBeenCalled();
  });
});
