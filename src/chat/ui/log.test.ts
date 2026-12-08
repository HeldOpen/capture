import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Line } from '../session/state';
import { MessageLog } from './log';
import { chatStrings } from './strings';

const line = (seq: number, at = new Date()): Line => ({
  seq: BigInt(seq),
  body: 'hi',
  from: 'agent',
  name: 'Ada',
  at,
});

let log: MessageLog;
/** jsdom has no layout: the log's box and scroll position are scripted. */
let box: { height: number; content: number; top: number };
let resized: () => void;

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe() {}
    },
  );
  log = new MessageLog(chatStrings('en'));
  box = { height: 100, content: 300, top: 0 };
  Object.defineProperties(log.root, {
    clientHeight: { get: () => box.height },
    scrollHeight: { get: () => box.content },
    scrollTop: {
      get: () => box.top,
      set: (top: number) => {
        box.top = Math.max(0, Math.min(top, box.content - box.height));
      },
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const scrolled = () => log.root.dispatchEvent(new Event('scroll'));
const resize = (height: number) => {
  box.height = height;
  resized();
};
const scrollTo = (top: number) => {
  box.top = top;
  scrolled();
};

describe('the newest bubble', () => {
  it('stays in view when the log shrinks', () => {
    log.show([line(1)]);
    resize(60);
    expect(box.top).toBe(240);
  });

  it('stays in view when its own scroll is reported after the log shrank', () => {
    log.show([line(1)]);
    box.height = 60;
    scrolled();
    resized();
    expect(box.top).toBe(240);
  });

  it('stays in view when it grows without a new line', () => {
    log.show([line(1)]);
    box.content = 320;
    log.show([{ ...line(1), failed: true }]);
    expect(box.top).toBe(220);
  });

  it('is not forced on a reader who scrolled up, until they return', () => {
    log.show([line(1)]);
    scrollTo(50);
    resize(60);
    log.show([line(1)]);
    expect(box.top).toBe(50);
    scrollTo(240);
    resize(40);
    expect(box.top).toBe(260);
  });
});

describe('the time of a line', () => {
  const time = () => log.root.querySelector('time')!;
  const clock = { hour: '2-digit', minute: '2-digit' } as const;

  it('follows the server’s line when it replaces the optimistic one', () => {
    vi.useFakeTimers({ now: new Date(2026, 4, 5, 12, 0) });
    const optimistic = { ...line(1, new Date(2026, 4, 5, 11, 0)), clientId: 'a' };
    const confirmed = { ...optimistic, at: new Date(2026, 4, 5, 11, 7) };
    log.show([optimistic]);
    log.show([confirmed]);
    expect(time().dateTime).toBe(confirmed.at.toISOString());
    expect(time().textContent).toBe(confirmed.at.toLocaleTimeString([], clock));
  });

  it('names the day of a line from before today', () => {
    vi.useFakeTimers({ now: new Date(2026, 4, 5, 12, 0) });
    const at = new Date(2026, 4, 3, 11, 0);
    log.show([line(1, at)]);
    expect(time().textContent).toBe(
      at.toLocaleString([], { month: 'short', day: 'numeric', ...clock }),
    );
  });
});

describe('a bubble popping in', () => {
  const popping = () => log.root.querySelectorAll('[data-pop]').length;

  it('is only a new line, and only once', () => {
    log.show([line(1)]);
    expect(popping()).toBe(0);
    const pending: Line = { ...line(2), seq: undefined, clientId: 'a', fresh: true };
    log.show([line(1), pending]);
    expect(popping()).toBe(1);
    log.root.querySelector('[data-pop]')!.dispatchEvent(new Event('animationend'));
    log.show([line(1), { ...pending, seq: 2n }]);
    expect(popping()).toBe(0);
  });

  it('is not saved up for a closed panel', () => {
    log.root.hidden = true;
    log.show([{ ...line(1), fresh: true }]);
    expect(popping()).toBe(0);
  });
});
