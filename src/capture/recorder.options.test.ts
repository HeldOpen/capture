import { beforeEach, describe, expect, it, vi } from 'vitest';

// Separate file: this mocks @rrweb/record to see the options the adapter passes,
// which recorder.test.ts (real rrweb) cannot observe.
const captured = vi.hoisted(() => ({
  options: null as Record<string, unknown> | null,
  failStart: false,
  starts: 0,
  stops: 0,
}));
vi.mock('@rrweb/record', () => {
  const record = Object.assign(
    (options: Record<string, unknown>) => {
      captured.options = options;
      captured.starts++;
      return captured.failStart ? undefined : () => void captured.stops++;
    },
    { addCustomEvent: () => {}, takeFullSnapshot: () => {} },
  );
  return { record };
});

import { CHECKOUT_EVERY_NTH, startRecorder, type RecorderHooks } from './recorder';

const hooks: RecorderHooks = {
  onEvent() {},
  onConsole() {},
  onNetwork() {},
  ignoreUrl: () => false,
};

describe('startRecorder options', () => {
  beforeEach(() => {
    captured.options = null;
    captured.failStart = false;
    captured.starts = 0;
    captured.stops = 0;
  });

  it('slims snapshots and samples inputs to their last value', () => {
    const rec = startRecorder(hooks);
    rec.stop();
    expect(captured.options).toMatchObject({
      sampling: { mousemove: 50, scroll: 150, input: 'last' },
      slimDOMOptions: {
        script: true,
        comment: true,
        headFavicon: true,
        headWhitespace: true,
      },
    });
    // Title changes stay: they name the page in the replay.
    expect(
      (captured.options!.slimDOMOptions as Record<string, unknown>).headTitleMutations,
    ).toBeUndefined();
  });

  it('stops rrweb while the tab is hidden and restarts it on return', () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    const rec = startRecorder(hooks);
    expect([captured.starts, captured.stops]).toEqual([1, 0]);
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect([captured.starts, captured.stops]).toEqual([1, 1]);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect([captured.starts, captured.stops]).toEqual([2, 1]);
    rec.stop();
    expect([captured.starts, captured.stops]).toEqual([2, 2]);
    hidden.mockRestore();
  });

  it('checks out on time AND on event count, and keeps the privacy options', () => {
    const rec = startRecorder(hooks);
    rec.stop();
    expect(captured.options).toMatchObject({
      checkoutEveryNms: 30_000,
      checkoutEveryNth: CHECKOUT_EVERY_NTH,
      maskAllInputs: true,
      blockSelector: '[data-ho-block]',
      maskTextSelector: '[data-ho-mask]',
      recordCanvas: false,
      inlineImages: false,
    });
    expect(CHECKOUT_EVERY_NTH).toBe(5000);
  });

  it('reports whether rrweb actually started, so core does not pretend a replay exists', () => {
    const ok = startRecorder(hooks);
    expect(ok.replaying).toBe(true);
    ok.stop();

    captured.failStart = true; // rrweb's record() swallows its startup errors and returns undefined
    const failed = startRecorder(hooks);
    expect(failed.replaying).toBe(false);
    expect(() => failed.snapshot()).not.toThrow();
    expect(() => failed.stop()).not.toThrow();
  });
});
