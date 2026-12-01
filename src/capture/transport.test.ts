import { describe, expect, it, vi } from 'vitest';
import { buildForm, submitCapture, type CapturePayload } from './transport';

const payload = (overrides: Partial<CapturePayload> = {}): CapturePayload => ({
  note: 'Save does nothing',
  user: { email: 'ada@example.com', name: 'Ada Lovelace' },
  pageUrl: 'https://app.example.com/settings?tab=2',
  userAgent: 'UA',
  viewport: { w: 1280, h: 800 },
  locale: 'en',
  hostContext: { appVersion: '2.14.0' },
  summary: { console: [], requests: [] },
  replay: new Blob([new Uint8Array([0x1f, 0x8b])]),
  replayDurationMs: 42000,
  screenshot: new Blob([new Uint8Array([0x89, 0x50])], { type: 'image/png' }),
  ...overrides,
});

describe('buildForm', () => {
  it('emits exactly the parts the ingest endpoint reads', () => {
    const form = buildForm(payload());
    expect([...form.keys()].sort()).toEqual(
      ['context', 'identity', 'note', 'replay', 'replayDurationMs', 'screenshot', 'summary'].sort(),
    );
    expect(JSON.parse(form.get('identity') as string)).toEqual({
      email: 'ada@example.com',
      name: 'Ada Lovelace',
    });
    expect(JSON.parse(form.get('context') as string)).toEqual({
      pageUrl: 'https://app.example.com/settings?tab=2',
      userAgent: 'UA',
      viewport: { w: 1280, h: 800 },
      locale: 'en',
      hostContext: { appVersion: '2.14.0' },
    });
    expect(form.get('replayDurationMs')).toBe('42000');
    expect((form.get('replay') as File).name).toBe('replay.json.gz');
    expect((form.get('screenshot') as File).name).toBe('screenshot.png');
  });

  it('sends an empty name when the host gave none', () => {
    const form = buildForm(payload({ user: { email: 'a@b.co' } }));
    expect(JSON.parse(form.get('identity') as string)).toEqual({
      email: 'a@b.co',
      name: '',
    });
  });

  it('omits replay and screenshot parts when absent', () => {
    const form = buildForm(payload({ replay: null, screenshot: null }));
    expect(form.has('replay')).toBe(false);
    expect(form.has('replayDurationMs')).toBe(false);
    expect(form.has('screenshot')).toBe(false);
  });

  it('drops host context that would exceed 4 KB rather than fail the upload', () => {
    const form = buildForm(payload({ hostContext: { big: 'x'.repeat(5000) } }));
    expect(JSON.parse(form.get('context') as string).hostContext).toEqual({});
  });

  it('measures host context the way the server does: Go escapes <, > and & as 6-byte sequences', () => {
    // 900 x "<" is ~900 bytes as JS JSON but 5400 once Go re-marshals it (> 4096).
    const form = buildForm(payload({ hostContext: { k: '<'.repeat(900) } }));
    expect(JSON.parse(form.get('context') as string).hostContext).toEqual({});
    const ok = buildForm(payload({ hostContext: { k: '<'.repeat(100) } }));
    expect(JSON.parse(ok.get('context') as string).hostContext).toEqual({
      k: '<'.repeat(100),
    });
  });

  it('coerces non-string host context values and integer-rounds the viewport, since the server parses strict types', () => {
    const form = buildForm(
      payload({
        hostContext: {
          n: 3,
          b: true,
          o: { a: 1 },
          u: undefined,
          s: 'ok',
        } as unknown as Record<string, string>,
        viewport: { w: 1280.5, h: Number.NaN },
      }),
    );
    const context = JSON.parse(form.get('context') as string);
    expect(context.hostContext).toEqual({ n: '3', b: 'true', s: 'ok' });
    expect(context.viewport).toEqual({ w: 1281, h: 0 });
  });

  it('sends a non-negative integer replayDurationMs', () => {
    expect(buildForm(payload({ replayDurationMs: 1234.6 })).get('replayDurationMs')).toBe('1235');
    expect(buildForm(payload({ replayDurationMs: -5 })).get('replayDurationMs')).toBe('0');
  });
});

describe('submitCapture', () => {
  it('posts to the keyed ingest URL without credentials', async () => {
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ captureId: 'c1' }), { status: 201 }),
    );
    const result = await submitCapture(
      'https://help.example.com/',
      'hoc_abc',
      new FormData(),
      fetchImpl as unknown as typeof fetch,
    );
    expect(result).toEqual({ ok: true, captureId: 'c1' });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://help.example.com/capture/v1/hoc_abc');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('omit');
    expect(init.headers).toBeUndefined();
  });

  it('reports the status on rejection and 0 on a network error', async () => {
    const limited = vi.fn(async () => new Response('{}', { status: 429 }));
    expect(
      await submitCapture(
        'https://h.test',
        'k',
        new FormData(),
        limited as unknown as typeof fetch,
      ),
    ).toEqual({ ok: false, status: 429 });
    const down = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(
      await submitCapture('https://h.test', 'k', new FormData(), down as unknown as typeof fetch),
    ).toEqual({ ok: false, status: 0 });
  });

  it('still reports success when a 201 body is unreadable, so the reporter is not told to retry (and duplicate)', async () => {
    const unreadableResponse = vi.fn(async () => new Response('not json', { status: 201 }));
    expect(
      await submitCapture(
        'https://h.test',
        'k',
        new FormData(),
        unreadableResponse as unknown as typeof fetch,
      ),
    ).toEqual({ ok: true, captureId: '' });
  });
});
