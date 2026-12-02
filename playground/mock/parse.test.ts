// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildForm } from '../../src/capture/transport';
import { gzipJson } from '../../src/shared/transport';
import { parseCapture } from './parse';

const payload = {
  note: 'Save button does nothing',
  user: { email: 'ada@example.com', name: 'Ada' },
  pageUrl: 'http://localhost/',
  userAgent: 'test',
  viewport: { w: 800, h: 600 },
  locale: 'en',
  hostContext: { plan: 'pro' },
  summary: { console: [{ level: 'error', message: 'boom', atMs: 1 }], requests: [] },
  replay: null,
  replayDurationMs: 0,
  screenshot: null,
};

async function serialize(form: FormData) {
  const response = new Response(form);
  return {
    body: new Uint8Array(await response.arrayBuffer()),
    contentType: response.headers.get('content-type')!,
  };
}

describe('parseCapture', () => {
  it('reads every part of a report, counting replay events', async () => {
    const replay = await gzipJson([{ type: 2 }, { type: 3 }]);
    const { body, contentType } = await serialize(
      buildForm({ ...payload, replay, replayDurationMs: 1200 }),
    );
    const parsed = await parseCapture(body, contentType);
    expect(parsed.note).toBe('Save button does nothing');
    expect(parsed.identity).toEqual({ email: 'ada@example.com', name: 'Ada' });
    expect(parsed.summary).toEqual({ console: 1, requests: 0 });
    expect(parsed.replay).toMatchObject({ events: 2, durationMs: 1200 });
    expect(parsed.parseError).toBeUndefined();
  });

  it('reports absent replay and screenshot as null, not zero', async () => {
    const { body, contentType } = await serialize(buildForm(payload));
    const parsed = await parseCapture(body, contentType);
    expect(parsed.replay).toBeNull();
    expect(parsed.screenshot).toBeNull();
  });

  it('turns a malformed body into parseError instead of throwing', async () => {
    const parsed = await parseCapture(
      new TextEncoder().encode('garbage'),
      'multipart/form-data; boundary=x',
    );
    expect(parsed.parseError).toBeTruthy();
  });
});
