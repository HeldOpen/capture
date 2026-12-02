import { afterEach, describe, expect, it, vi } from 'vitest';
import { probe, probeActive, setProbe } from './debug-probe';

describe('debug probe', () => {
  afterEach(() => setProbe(null));

  it('does nothing while no probe is set', () => {
    expect(probeActive()).toBe(false);
    expect(() => probe({ topic: 'summary', console: 1, requests: 0 })).not.toThrow();
  });

  it('delivers events until the probe is removed', () => {
    const listener = vi.fn();
    setProbe(listener);
    probe({ topic: 'summary', console: 2, requests: 1 });
    setProbe(null);
    probe({ topic: 'summary', console: 3, requests: 1 });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith({ topic: 'summary', console: 2, requests: 1 });
  });
});
