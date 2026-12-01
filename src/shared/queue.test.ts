import { describe, expect, it, vi } from 'vitest';
import { drain, type QueuedCall } from './queue';

function fakeApi() {
  return {
    identify: vi.fn(),
    setContext: vi.fn(),
    open: vi.fn(),
    close: vi.fn(),
    destroy: vi.fn(),
  };
}

describe('loader call queue', () => {
  it('replays every mutation in order and empties the queue', () => {
    const api = fakeApi();
    const calls: QueuedCall[] = [
      ['identify', [{ email: 'ada@example.com' }]],
      ['setContext', [{ appVersion: '1' }]],
      ['open', ['annotation']],
      ['close', []],
      ['destroy', []],
    ];
    drain(calls, api);
    expect(api.identify).toHaveBeenCalledWith({ email: 'ada@example.com' });
    expect(api.setContext).toHaveBeenCalledWith({ appVersion: '1' });
    expect(api.open).toHaveBeenCalledWith('annotation');
    expect(api.close).toHaveBeenCalledOnce();
    expect(api.destroy).toHaveBeenCalledOnce();
    const order = [api.identify, api.setContext, api.open, api.close, api.destroy].map(
      (method) => method.mock.invocationCallOrder[0]!,
    );
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(calls).toEqual([]);
  });

  it('accepts array-like arguments used by the pre-load snippet', () => {
    const api = fakeApi();
    const args = (function (..._args: unknown[]) {
      return arguments;
    })({ email: 'ada@example.com' });
    drain([['identify', args]], api);
    expect(api.identify).toHaveBeenCalledWith({ email: 'ada@example.com' });
  });

  it('does not invoke arbitrary names, inherited methods, reads or subscriptions', () => {
    const forbidden = vi.fn();
    const api = {
      ...fakeApi(),
      constructor: forbidden,
      toString: forbidden,
      init: forbidden,
      getState: forbidden,
      subscribe: forbidden,
      shutdown: forbidden,
    };
    drain(
      ['constructor', 'toString', 'init', 'getState', 'subscribe', 'shutdown', '__proto__'].map(
        (name) => [name, []],
      ),
      api,
    );
    expect(forbidden).not.toHaveBeenCalled();
  });

  it('continues after a throwing mutation without throwing into the host', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const api = fakeApi();
    api.identify.mockImplementation(() => {
      throw new Error('boom');
    });
    expect(() =>
      drain(
        [
          ['identify', []],
          ['open', []],
        ],
        api,
      ),
    ).not.toThrow();
    expect(api.open).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('tolerates malformed entries and absent methods', () => {
    const api = fakeApi();
    const calls = [null, {}, 1, ['open'], ['close', []], ['open', []]] as unknown as QueuedCall[];
    expect(() => drain(calls, { open: api.open })).not.toThrow();
    expect(api.open).toHaveBeenCalledTimes(2);
  });
});
