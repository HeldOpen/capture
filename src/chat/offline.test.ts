import { afterEach, describe, expect, it, vi } from 'vitest';
import { leaveMessage } from './offline';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('leaving a message', () => {
  it('files an ordinary report with the visitor, page and context, without recordings', async () => {
    const fetchImpl = vi.fn(
      async (_url: unknown, _init?: RequestInit) =>
        new Response('{"captureId":"c"}', { status: 201 }),
    );
    vi.stubGlobal('fetch', fetchImpl);
    history.replaceState(null, '', '/account?reset=secret#token');
    const entry = { name: 'Sam', email: 's@b.co', message: 'help' };
    await expect(leaveMessage('https://h.example', 'k', entry, { plan: 'pro' })).resolves.toEqual({
      ok: true,
      captureId: 'c',
    });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://h.example/capture/v1/k');
    const form = init!.body as FormData;
    expect(form.get('note')).toBe('help');
    expect(JSON.parse(String(form.get('context'))).pageUrl).toBe(`${location.origin}/account`);
    expect(JSON.parse(String(form.get('identity')))).toEqual({ email: 's@b.co', name: 'Sam' });
    expect(JSON.parse(String(form.get('context'))).hostContext).toEqual({ plan: 'pro' });
    expect(form.has('replay')).toBe(false);
    expect(form.has('screenshot')).toBe(false);
  });
});
