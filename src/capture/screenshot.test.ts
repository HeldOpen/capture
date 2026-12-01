import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_SCREENSHOT_BYTES } from './screenshot';

describe('captureScreenshot', () => {
  afterEach(() => {
    vi.doUnmock('modern-screenshot');
    vi.resetModules();
    vi.useRealTimers();
  });

  const loadWithRenderer = async (domToBlob: unknown) => {
    vi.resetModules();
    vi.doMock('modern-screenshot', () => ({ domToBlob }));
    return {
      ...(await import('./screenshot')),
      ...(await import('../shared/screenshot')),
    };
  };

  it('passes the masking hooks to modern-screenshot and returns the PNG', async () => {
    const png = new Blob([new Uint8Array([0x89, 0x50])], { type: 'image/png' });
    const domToBlob = vi.fn(async () => png);
    const screenshot = await loadWithRenderer(domToBlob);
    expect(await screenshot.captureScreenshot(1000)).toBe(png);
    const [node, options] = domToBlob.mock.calls[0] as unknown as [Node, Record<string, unknown>];
    expect(node).toBe(document.documentElement);
    expect(options.filter).toBe(screenshot.shouldInclude);
    expect(options.onCloneEachNode).toBe(screenshot.maskClone);
    expect(options.type).toBe('image/png');
  });

  it('returns null when the library throws', async () => {
    const screenshot = await loadWithRenderer(
      vi.fn(async () => Promise.reject(new Error('tainted canvas'))),
    );
    expect(await screenshot.captureScreenshot(1000)).toBeNull();
  });

  it('returns null on timeout instead of blocking submission', async () => {
    vi.useFakeTimers();
    const screenshot = await loadWithRenderer(vi.fn(() => new Promise(() => {})));
    const pendingScreenshot = screenshot.captureScreenshot(5000);
    await vi.advanceTimersByTimeAsync(5001);
    expect(await pendingScreenshot).toBeNull();
  });

  it('drops a non-PNG result and one the server would reject as too large', async () => {
    const jpeg = new Blob([new Uint8Array([1])], { type: 'image/jpeg' });
    expect(
      await (await loadWithRenderer(vi.fn(async () => jpeg))).captureScreenshot(1000),
    ).toBeNull();
    const huge = new Blob([new Uint8Array(MAX_SCREENSHOT_BYTES + 1)], {
      type: 'image/png',
    });
    expect(
      await (await loadWithRenderer(vi.fn(async () => huge))).captureScreenshot(1000),
    ).toBeNull();
  });
});
