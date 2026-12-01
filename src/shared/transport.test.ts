import { describe, expect, it, vi } from 'vitest';
import { gzipJson, ingestUrl, isRetryableStatus } from './transport';

describe('gzipJson', () => {
  it('produces a gzip stream (magic 1f 8b) that round-trips', async () => {
    const blob = await gzipJson([{ a: 1 }]);
    expect(blob).not.toBeNull();
    const bytes = new Uint8Array(await (blob as Blob).arrayBuffer());
    expect([bytes[0], bytes[1]]).toEqual([0x1f, 0x8b]);
    const back = new Response(
      new Response(bytes).body!.pipeThrough(new DecompressionStream('gzip')),
    );
    expect(await back.json()).toEqual([{ a: 1 }]);
  });

  it('returns null where CompressionStream is unavailable', async () => {
    vi.stubGlobal('CompressionStream', undefined);
    try {
      expect(await gzipJson([])).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('isRetryableStatus', () => {
  it('treats a dropped connection, rate limiting and server errors as retry-later, not fatal', () => {
    // The server answers 429 before draining a large body, so the browser may
    // see a reset connection (status 0) instead of a readable 429.
    for (const s of [0, 429, 500, 502, 503]) {
      expect(isRetryableStatus(s)).toBe(true);
    }
    for (const s of [400, 403, 404, 413]) {
      expect(isRetryableStatus(s)).toBe(false);
    }
  });
});
describe('ingestUrl', () => {
  it('builds the ingest URL used by the network-capture ignore rule', () => {
    expect(ingestUrl('https://help.example.com', 'hoc_abc')).toBe(
      'https://help.example.com/capture/v1/hoc_abc',
    );
  });
});
