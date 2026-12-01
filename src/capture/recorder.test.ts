import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SegmentBuffer } from './buffer';
import { startRecorder, type Recorder, type RecorderHooks } from './recorder';
import type { NetworkEvent } from '../shared/network';
import type { ReplayEvent } from './types';

// Runs the REAL rrweb in jsdom: this file pins the assumptions the adapter
// (and SegmentBuffer) make about rrweb's actual output.
const META = 4;
const FULL = 2;
const CUSTOM = 5;

const waitForRecorder = (ms = 20) => new Promise((r) => setTimeout(r, ms));

function collectRecorderOutput() {
  const events: { event: ReplayEvent; checkout: boolean }[] = [];
  const consoleMessages: { level: string; message: string }[] = [];
  const network: NetworkEvent[] = [];
  const hooks: RecorderHooks = {
    onEvent: (event, checkout) => events.push({ event, checkout }),
    onConsole: (level, message) => consoleMessages.push({ level, message }),
    onNetwork: (e) => network.push(e),
    ignoreUrl: (url) => url.endsWith('/ignored'),
  };
  return { hooks, events, consoleMessages, network };
}

describe('startRecorder (real rrweb)', () => {
  let recorder: Recorder | null = null;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    document.body.innerHTML = '';
    globalThis.fetch = vi.fn(
      async () => new Response('ok', { status: 500 }),
    ) as unknown as typeof fetch;
  });
  afterEach(() => {
    recorder?.stop();
    recorder = null;
    globalThis.fetch = originalFetch;
  });

  it('emits an initial Meta + FullSnapshot that are not checkouts', async () => {
    const { hooks, events } = collectRecorderOutput();
    recorder = startRecorder(hooks);
    await waitForRecorder();
    expect(events.slice(0, 2).map((x) => x.event.type)).toEqual([META, FULL]);
    expect(events.slice(0, 2).map((x) => x.checkout)).toEqual([false, false]);
  });

  it('snapshot() emits Meta + FullSnapshot both flagged as checkout', async () => {
    const { hooks, events } = collectRecorderOutput();
    recorder = startRecorder(hooks);
    await waitForRecorder();
    events.length = 0;
    recorder.snapshot();
    expect(events.map((x) => [x.event.type, x.checkout])).toEqual([
      [META, true],
      [FULL, true],
    ]);
  });

  it('masks input values, blocks data-ho-block subtrees and masks data-ho-mask text', async () => {
    document.body.innerHTML = `
      <input id="pw" value="hunter2">
      <div data-ho-block><span>SECRET-BLOCKED</span></div>
      <p data-ho-mask>SECRET-MASKED</p>
      <p>visible text</p>`;
    const { hooks, events } = collectRecorderOutput();
    recorder = startRecorder(hooks);
    await waitForRecorder();
    const dump = JSON.stringify(events.map((x) => x.event));
    expect(dump).not.toContain('hunter2');
    expect(dump).not.toContain('SECRET-BLOCKED');
    expect(dump).not.toContain('SECRET-MASKED');
    expect(dump).toContain('visible text');
  });

  it("never records the widget's own shadow host", async () => {
    const host = document.createElement('div');
    host.setAttribute('data-ho-block', '');
    host.setAttribute('data-ho-capture-root', '');
    host.attachShadow({ mode: 'open' }).innerHTML = '<textarea>PRIVATE-NOTE</textarea>';
    document.body.append(host);
    const { hooks, events } = collectRecorderOutput();
    recorder = startRecorder(hooks);
    await waitForRecorder();
    expect(JSON.stringify(events.map((x) => x.event))).not.toContain('PRIVATE-NOTE');
  });

  it('forwards console output to onConsole and keeps it in the replay', async () => {
    const { hooks, events, consoleMessages } = collectRecorderOutput();
    recorder = startRecorder(hooks);
    await waitForRecorder();
    console.warn('boom', { a: 1 });
    await waitForRecorder();
    expect(consoleMessages.some((c) => c.level === 'warn' && c.message.includes('boom'))).toBe(
      true,
    );
    expect(events.some((x) => x.event.type === 6)).toBe(true);
  });

  it('does not stop logging after a few hundred console calls', async () => {
    const { hooks, consoleMessages } = collectRecorderOutput();
    recorder = startRecorder(hooks);
    await waitForRecorder();
    for (let i = 0; i < 1100; i++) {
      console.info(`line ${i}`);
    }
    await waitForRecorder();
    expect(consoleMessages.filter((c) => c.level === 'info')).toHaveLength(1100);
    expect(consoleMessages.some((c) => c.level === 'warn' && c.message.includes('threshold'))).toBe(
      false,
    );
  });

  it('records fetches as ho.network custom events and reports them, minus ignored URLs', async () => {
    const { hooks, events, network } = collectRecorderOutput();
    recorder = startRecorder(hooks);
    await waitForRecorder();
    await fetch('/api/save?token=abc');
    await fetch('/ignored');
    const custom = events
      .filter((x) => x.event.type === CUSTOM)
      .map((x) => x.event.data as { tag: string; payload: NetworkEvent });
    expect(custom).toHaveLength(1);
    expect(custom[0]!.tag).toBe('ho.network');
    expect(custom[0]!.payload).toMatchObject({
      method: 'GET',
      status: 500,
      failed: true,
    });
    expect(custom[0]!.payload.url).toMatch(/\/api\/save$/);
    expect(network).toHaveLength(1);
  });

  it('drops events while the tab is hidden and re-snapshots on return', async () => {
    const { hooks, events } = collectRecorderOutput();
    recorder = startRecorder(hooks);
    await waitForRecorder();
    const hiddenSpy = vi.spyOn(document, 'hidden', 'get');
    hiddenSpy.mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    events.length = 0;
    document.body.append(
      Object.assign(document.createElement('p'), {
        textContent: 'while hidden',
      }),
    );
    await waitForRecorder(50);
    expect(events).toHaveLength(0);

    hiddenSpy.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(events.map((x) => [x.event.type, x.checkout]).slice(0, 2)).toEqual([
      [META, true],
      [FULL, true],
    ]);
    expect(JSON.stringify(events.map((x) => x.event))).toContain('while hidden');
    hiddenSpy.mockRestore();
  });

  it('stop() detaches: no more events, fetch restored, snapshot() is a harmless no-op', async () => {
    const { hooks, events } = collectRecorderOutput();
    const before = globalThis.fetch;
    recorder = startRecorder(hooks);
    await waitForRecorder();
    expect(globalThis.fetch).not.toBe(before);
    recorder.stop();
    expect(globalThis.fetch).toBe(before);
    events.length = 0;
    expect(() => recorder!.snapshot()).not.toThrow();
    document.body.append(document.createElement('div'));
    await waitForRecorder(50);
    expect(events).toHaveLength(0);
    recorder.stop(); // idempotent
  });

  it('does not serialise events on the emit path (no per-event JSON.stringify on the host page)', async () => {
    const { hooks, events } = collectRecorderOutput();
    recorder = startRecorder(hooks);
    await waitForRecorder();
    events.length = 0;
    const stringify = vi.spyOn(JSON, 'stringify');
    const big = 'x'.repeat(512 * 1024);
    document.body.append(Object.assign(document.createElement('p'), { textContent: big }));
    await waitForRecorder(50);
    await fetch('/api/x');
    const calls = stringify.mock.calls.map((c) => c[0]);
    stringify.mockRestore();
    // A large mutation and a custom event were emitted...
    expect(events.length).toBeGreaterThanOrEqual(2);
    // ...and none of them was handed to JSON.stringify by the recorder.
    const emitted = new Set<unknown>(events.map((x) => x.event));
    expect(calls.some((c) => emitted.has(c))).toBe(false);
  });

  it('feeds SegmentBuffer one segment per checkout, each starting Meta + FullSnapshot', async () => {
    const buffer = new SegmentBuffer<ReplayEvent>(2);
    const { hooks } = collectRecorderOutput();
    recorder = startRecorder({
      ...hooks,
      onEvent: (e, checkout) => buffer.push(e, checkout),
    });
    await waitForRecorder();
    recorder.snapshot();
    recorder.snapshot();
    const all = buffer.events(true);
    // 3 snapshots pushed, 2 segments kept: the initial one was trimmed.
    expect(all.filter((e) => e.type === FULL)).toHaveLength(2);
    expect(all.slice(0, 2).map((e) => e.type)).toEqual([META, FULL]);
    // dropOldest never strips the Meta from the survivor, and never drops the last segment.
    expect(buffer.dropOldest()).toBe(true);
    expect(
      buffer
        .events(true)
        .slice(0, 2)
        .map((e) => e.type),
    ).toEqual([META, FULL]);
    expect(buffer.dropOldest()).toBe(false);
  });
});
