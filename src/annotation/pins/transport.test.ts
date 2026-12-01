import { describe, expect, it, vi } from 'vitest';
import { buildBatchForm, endReview, fetchStatus, MAX_BATCH_PINS, sendBatch } from './transport';
import type { PinDraft } from './types';

const review = {
  email: 'a@example.com',
  clientRef: 'ref1',
  token: 't'.repeat(43),
  startedAt: 0,
};
const context = {
  pageUrl: 'http://h/x',
  userAgent: 'ua',
  viewport: { w: 10.6, h: 20 },
  locale: 'en',
  hostContext: { appVersion: 'dev' },
};
const summary = { console: [], requests: [] };
const draft = (id: string) => ({ clientId: id, comment: 'c' }) as unknown as PinDraft;

describe('buildBatchForm', () => {
  it('has exactly the parts the server reads, one crop part per cropped pin, and no replay', () => {
    const crops = new Map([['a', new Blob(['png'], { type: 'image/png' })]]);
    const form = buildBatchForm({
      review,
      user: { email: 'a@example.com', name: 'A' },
      drafts: [draft('a'), draft('b')],
      crops,
      context: context,
      summary,
    });
    expect([...form.keys()].sort()).toEqual([
      'clientRef',
      'context',
      'crop-a',
      'identity',
      'pins',
      'summary',
      'token',
    ]);
    expect(JSON.parse(form.get('pins') as string)).toHaveLength(2);
    expect(JSON.parse(form.get('context') as string).viewport).toEqual({
      w: 11,
      h: 20,
    });
    expect(JSON.parse(form.get('identity') as string)).toEqual({
      email: 'a@example.com',
      name: 'A',
    });
  });
  it('refuses more than 25 pins and none', () => {
    const many = Array.from({ length: MAX_BATCH_PINS + 1 }, (_, i) => draft(String(i)));
    const build = (drafts: PinDraft[]) => () =>
      buildBatchForm({
        review,
        user: { email: 'a@example.com' },
        drafts,
        crops: new Map(),
        context: context,
        summary,
      });
    expect(build(many)).toThrow();
    expect(build([])).toThrow();
  });
});

describe('sendBatch', () => {
  it('posts the first Send to /reviews and later ones to /reviews/{id}/batches, never with credentials', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            reviewId: 'r1',
            pins: [{ clientId: 'a', id: 'p', number: 1 }],
          }),
          { status: 201 },
        ),
    );
    const first = await sendBatch(
      'https://help.example.com/',
      'hoc_1',
      undefined,
      new FormData(),
      fetchImpl as unknown as typeof fetch,
    );
    expect(first).toEqual({
      ok: true,
      reviewId: 'r1',
      pins: [{ clientId: 'a', id: 'p', number: 1 }],
    });
    await sendBatch(
      'https://help.example.com',
      'hoc_1',
      'r1',
      new FormData(),
      fetchImpl as unknown as typeof fetch,
    );
    const calls = fetchImpl.mock.calls as unknown as [string, RequestInit][];
    expect(calls[0]![0]).toBe('https://help.example.com/capture/v1/hoc_1/reviews');
    expect(calls[1]![0]).toBe('https://help.example.com/capture/v1/hoc_1/reviews/r1/batches');
    expect(calls[0]![1]).toMatchObject({
      method: 'POST',
      credentials: 'omit',
      mode: 'cors',
    });
    expect(calls[0]![1].headers).toBeUndefined(); // a CORS simple request
  });
  it('maps network errors to status 0 and keeps a 201 with an unreadable body a success', async () => {
    expect(
      await sendBatch('https://h', 'k', undefined, new FormData(), (async () => {
        throw new TypeError('x');
      }) as unknown as typeof fetch),
    ).toEqual({ ok: false, status: 0 });
    const broken = await sendBatch(
      'https://h',
      'k',
      'r9',
      new FormData(),
      (async () => new Response('<html>', { status: 201 })) as unknown as typeof fetch,
    );
    expect(broken).toEqual({ ok: true, reviewId: 'r9', pins: [] });
    const rejected = await sendBatch(
      'https://h',
      'k',
      'r9',
      new FormData(),
      (async () => new Response('', { status: 404 })) as unknown as typeof fetch,
    );
    expect(rejected).toEqual({ ok: false, status: 404 });
  });
});

describe('status and end', () => {
  it('posts the token as a form, never in the URL', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ reviewStatus: 'open', pins: [] }), {
          status: 200,
        }),
    );
    const result = await fetchStatus(
      'https://h',
      'k',
      'r1',
      'tok',
      fetchImpl as unknown as typeof fetch,
    );
    expect(result).toEqual({ ok: true, reviewStatus: 'open', pins: [] });
    const [url, init] = (fetchImpl.mock.calls as unknown as [string, RequestInit][])[0]!;
    expect(url).toBe('https://h/capture/v1/k/reviews/r1/status');
    expect((init.body as FormData).get('token')).toBe('tok');
    const endFetch = vi.fn(async () => new Response(null, { status: 204 }));
    expect(
      await endReview('https://h', 'k', 'r1', 'tok', endFetch as unknown as typeof fetch),
    ).toBe(true);
    expect((endFetch.mock.calls as unknown as [string][])[0]![0]).toBe(
      'https://h/capture/v1/k/reviews/r1/end',
    );
  });
});
