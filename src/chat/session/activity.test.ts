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
const start = () =>
  reportActivity(
    client,
    () => open,
    () => latest,
  );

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
    activity.resend();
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
