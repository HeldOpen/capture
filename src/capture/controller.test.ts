import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecorderHooks } from './recorder';

const recorder = { snapshot: vi.fn(), stop: vi.fn(), replaying: true };
let recorderHooks: RecorderHooks | null = null;
const startRecorder = vi.fn((h: RecorderHooks) => {
  recorderHooks = h;
  return recorder;
});
const submitCapture = vi.fn();

vi.mock('./recorder', () => ({ startRecorder }));
vi.mock('./screenshot', async (orig) => ({
  ...(await orig<typeof import('./screenshot')>()),
  captureScreenshot: vi.fn(async () => null),
}));
const gzipJson = vi.fn(async (_events: unknown) => new Blob(['gz']));
vi.mock('../shared/report', async (orig) => ({
  ...(await orig<typeof import('../shared/report')>()),
  submitCapture,
}));

vi.mock('../shared/transport', async (orig) => ({
  ...(await orig<typeof import('../shared/transport')>()),
  gzipJson,
}));

type Core = typeof import('../index');
let core: Core;
const options = { baseUrl: 'https://help.example.com', siteKey: 'hoc_abc' };
/** A rrweb checkout is Meta + FullSnapshot, both flagged isCheckout. */
const checkout = (timestamp: number, data: string) => {
  recorderHooks!.onEvent({ type: 4, timestamp, data: {} }, true);
  recorderHooks!.onEvent({ type: 2, timestamp, data }, true);
};
const compressedSnapshotData = (callIndex: number) =>
  (gzipJson.mock.calls[callIndex]![0] as { type: number; data: unknown }[])
    .filter((e) => e.type === 2)
    .map((e) => e.data);
const fillNote = (note: string) =>
  ((host()!.shadowRoot!.querySelector('[data-role=note]') as HTMLTextAreaElement).value = note);
const statusElement = () => host()!.shadowRoot!.querySelector('[data-role=status]') as HTMLElement;
const flush = async () => {
  await vi.dynamicImportSettled();
  await new Promise((r) => setTimeout(r, 0));
};
const host = () => document.querySelector('[data-ho-capture-root]') as HTMLElement | null;
const click = (role: string) =>
  (host()!.shadowRoot!.querySelector(`[data-role=${role}]`) as HTMLElement).click();

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  recorderHooks = null;
  core = await import('../index');
});
afterEach(() => core.destroy());

describe('styling hooks', () => {
  it('exposes the report panel as a shadow part hosts can restyle', async () => {
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    await flush();
    expect(host()!.shadowRoot!.querySelector('[data-role=panel]')!.getAttribute('part')).toBe(
      'panel',
    );
  });
});

describe('debug probe', () => {
  it('reports buffer and summary stats once the recorder runs, and is silent with no probe', async () => {
    const { setProbe } = await import('../debug-probe');
    const events: unknown[] = [];
    setProbe((event) => events.push(event));
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    await flush();
    checkout(1, 'snap');
    recorderHooks!.onConsole('error', 'boom', 2);
    await new Promise((resolve) => setTimeout(resolve, 600));
    setProbe(null);
    expect(events).toContainEqual(expect.objectContaining({ topic: 'buffer', events: 2 }));
    expect(events).toContainEqual({ topic: 'summary', console: 1, requests: 0 });
  });
});

describe('lifecycle', () => {
  it('stays disabled until both init and identify have been called, in either order', async () => {
    core.identify({ email: 'ada@example.com' });
    await flush();
    expect(startRecorder).not.toHaveBeenCalled();
    expect(core.getState().status).toBe('disabled');

    core.init(options);
    await flush();
    expect(startRecorder).toHaveBeenCalledOnce();
    expect(core.getState().status).toBe('idle');
    expect(host()).not.toBeNull();
  });

  it('treats a repeated identical init as a no-op', async () => {
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    core.init({ ...options });
    await flush();
    expect(startRecorder).toHaveBeenCalledOnce();
    expect(recorder.stop).not.toHaveBeenCalled();
  });

  it('re-initialises when options change, keeping the host-set identity', async () => {
    submitCapture.mockResolvedValue({ ok: true, captureId: 'c1' });
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    await flush();
    core.init({ ...options, siteKey: 'hoc_other' });
    expect(recorder.stop).toHaveBeenCalledOnce(); // old recorder + UI torn down
    await flush();
    expect(startRecorder).toHaveBeenCalledTimes(2); // ...and a new one is up, no second identify needed
    expect(core.getState().status).toBe('idle');
    expect(document.querySelectorAll('[data-ho-capture-root]')).toHaveLength(1);

    core.open();
    fillNote('x');
    click('submit');
    await flush();
    await flush();
    const [, siteKey, form] = submitCapture.mock.calls[0] as [string, string, FormData];
    expect(siteKey).toBe('hoc_other');
    expect(JSON.parse(form.get('identity') as string).email).toBe('ada@example.com');
  });

  it('re-initialises even while the first start is still loading', async () => {
    core.identify({ email: 'ada@example.com' });
    core.init(options);
    core.init({ ...options, position: 'bottom-right' });
    await flush();
    await flush();
    expect(startRecorder).toHaveBeenCalledOnce();
    expect(host()!.style.right).toBe('16px');
  });

  it('shutdown stops recording, removes the UI, and a later identify restarts', async () => {
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    await flush();
    const seen: string[] = [];
    core.subscribe((s) => seen.push(s.status));
    core.identify(null);
    expect(recorder.stop).toHaveBeenCalledOnce();
    expect(host()).toBeNull();
    expect(seen).toEqual(['disabled']);

    core.identify({ email: 'ada@example.com' });
    await flush();
    expect(startRecorder).toHaveBeenCalledTimes(2);
  });

  it('cancels a start still waiting on the recorder chunk (React StrictMode unmount)', async () => {
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    core.identify(null); // before the dynamic import resolves
    await flush();
    expect(startRecorder).not.toHaveBeenCalled();
    expect(host()).toBeNull();
  });

  it("still starts when identify arrives during a cancelled start (StrictMode's mount, unmount, mount)", async () => {
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    core.identify(null);
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    await flush();
    await flush();
    expect(startRecorder).toHaveBeenCalledOnce();
    expect(core.getState().status).toBe('idle');
  });

  it('clears the buffer and snapshots when a different person is identified', async () => {
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    await flush();
    recorderHooks!.onEvent({ type: 4, timestamp: 1, data: {} }, true);
    core.identify({ email: 'grace@example.com' });
    expect(recorder.stop).toHaveBeenCalledOnce();
    await flush();

    submitCapture.mockResolvedValue({ ok: true, captureId: 'c1' });
    core.open();
    fillNote('note');
    click('submit');
    await flush();
    await flush();
    const form = submitCapture.mock.calls[0]![2] as FormData;
    expect(JSON.parse(form.get('identity') as string).email).toBe('grace@example.com');
    expect(form.has('replay')).toBe(false); // Ada's events are gone
  });
});

describe('submitting', () => {
  it('sends note, context and replay, then closes', async () => {
    submitCapture.mockResolvedValue({ ok: true, captureId: 'c1' });
    core.init(options);
    core.identify({ email: 'ada@example.com', name: 'Ada' });
    core.setContext({ appVersion: '2.14.0' });
    await flush();
    recorderHooks!.onEvent({ type: 4, timestamp: 1000, data: {} }, true);
    recorderHooks!.onEvent({ type: 3, timestamp: 31000, data: {} }, false);
    recorderHooks!.onConsole('error', 'boom', 1500);

    core.open();
    fillNote('Save does nothing');
    click('submit');
    expect(core.getState().status).toBe('submitting');
    await flush();
    await flush();

    const [baseUrl, siteKey, form] = submitCapture.mock.calls[0] as [string, string, FormData];
    expect(baseUrl).toBe(options.baseUrl);
    expect(siteKey).toBe(options.siteKey);
    expect(form.get('note')).toBe('Save does nothing');
    expect(form.get('replayDurationMs')).toBe('30000');
    expect(JSON.parse(form.get('context') as string).hostContext).toEqual({
      appVersion: '2.14.0',
    });
    expect(JSON.parse(form.get('summary') as string).console[0].message).toBe('boom');
    expect(core.getState().status).toBe('idle');
  });

  it('keeps the form open with a retry on failure', async () => {
    submitCapture.mockResolvedValue({ ok: false, status: 429 });
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    await flush();
    core.open();
    fillNote('x');
    click('submit');
    await flush();
    await flush();
    const status = host()!.shadowRoot!.querySelector('[data-role=status]')!;
    expect(status.getAttribute('data-tone')).toBe('error');
    expect(status.textContent).toContain('Too many');
    expect(core.getState().status).toBe('idle');
  });

  it('drops the oldest segment once when the replay is too large, then sends without one if it still is', async () => {
    const { MAX_REPLAY_BYTES } = await import('../shared/report');
    const huge = { size: MAX_REPLAY_BYTES + 1 } as Blob;
    submitCapture.mockResolvedValue({ ok: true, captureId: 'c1' });
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    await flush();
    checkout(1000, 'old');
    checkout(31000, 'new');

    // First attempt too large, retry (without the oldest segment) fits.
    gzipJson.mockResolvedValueOnce(huge).mockResolvedValueOnce(new Blob(['ok']));
    core.open();
    fillNote('x');
    click('submit');
    await flush();
    await flush();
    expect(gzipJson).toHaveBeenCalledTimes(2);
    expect(compressedSnapshotData(0)).toEqual(['old', 'new']);
    expect(compressedSnapshotData(1)).toEqual(['new']);
    expect((submitCapture.mock.calls[0]![2] as FormData).has('replay')).toBe(true);
  });

  it('sends the note without a replay when even the retry is too large', async () => {
    const { MAX_REPLAY_BYTES } = await import('../shared/report');
    const huge = { size: MAX_REPLAY_BYTES + 1 } as Blob;
    gzipJson.mockResolvedValue(huge);
    submitCapture.mockResolvedValue({ ok: true, captureId: 'c1' });
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    await flush();
    checkout(1000, 'old');
    checkout(31000, 'new');
    core.open();
    fillNote('still worth sending');
    click('submit');
    await flush();
    await flush();
    const form = submitCapture.mock.calls[0]![2] as FormData;
    expect(form.get('note')).toBe('still worth sending');
    expect(form.has('replay')).toBe(false);
    gzipJson.mockImplementation(async () => new Blob(['gz']));
  });

  it("ignores the widget's own upload in network capture", async () => {
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    await flush();
    expect(recorderHooks!.ignoreUrl('https://help.example.com/capture/v1/hoc_abc')).toBe(true);
    expect(recorderHooks!.ignoreUrl('https://api.example.com/save')).toBe(false);
  });
});

describe('optimistic submit', () => {
  const optimisticOptions = { ...options, capture: { closeOnSubmit: true } };

  it('closes the panel once a valid submit begins, keeping status "submitting" until the request resolves', async () => {
    let finish!: (r: { ok: true; captureId: string }) => void;
    submitCapture.mockReturnValue(new Promise((r) => (finish = r)));
    core.init(optimisticOptions);
    core.identify({ email: 'ada@example.com' });
    await flush();
    core.open();
    fillNote('x');
    click('submit');
    await flush();
    expect((host()!.shadowRoot!.querySelector('[data-role=panel]') as HTMLElement).hidden).toBe(
      true,
    );
    expect(core.getState().status).toBe('submitting');
    finish({ ok: true, captureId: 'c1' });
    await flush();
    expect(core.getState().status).toBe('sent');
  });

  it('reports success as a transient "sent" status, then reverts to idle on its own', async () => {
    await import('./recorder'); // resolve the mocked chunk before timers are faked
    vi.useFakeTimers();
    try {
      submitCapture.mockResolvedValue({ ok: true, captureId: 'c1' });
      core.init(optimisticOptions);
      core.identify({ email: 'ada@example.com' });
      await vi.advanceTimersByTimeAsync(10);
      core.open();
      fillNote('x');
      click('submit');
      await vi.advanceTimersByTimeAsync(10);
      expect(core.getState().status).toBe('sent');
      await vi.advanceTimersByTimeAsync(3000);
      expect(core.getState().status).toBe('idle');
    } finally {
      vi.useRealTimers();
    }
  });

  it('logs a failure instead of showing it, and still settles "failed" then idle', async () => {
    await import('./recorder');
    vi.useFakeTimers();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      submitCapture.mockResolvedValue({ ok: false, status: 500 });
      core.init(optimisticOptions);
      core.identify({ email: 'ada@example.com' });
      await vi.advanceTimersByTimeAsync(10);
      core.open();
      fillNote('x');
      click('submit');
      await vi.advanceTimersByTimeAsync(10);
      expect(core.getState().status).toBe('failed');
      expect(error.mock.calls.map((c) => String(c[0])).join('\n')).toContain('500');
      await vi.advanceTimersByTimeAsync(3000);
      expect(core.getState().status).toBe('idle');
    } finally {
      error.mockRestore();
      vi.useRealTimers();
    }
  });

  it('logs every failure, not just the first — unlike the dev-facing warnOnce path', async () => {
    await import('./recorder');
    vi.useFakeTimers();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      submitCapture.mockResolvedValue({ ok: false, status: 500 });
      core.init(optimisticOptions);
      core.identify({ email: 'ada@example.com' });
      await vi.advanceTimersByTimeAsync(10);
      core.open();
      fillNote('first');
      click('submit');
      await vi.advanceTimersByTimeAsync(10);
      // status is "failed" (not yet reverted to idle): open() is a no-op
      // until the revert, same as while a report is actually submitting.
      await vi.advanceTimersByTimeAsync(3000);
      expect(core.getState().status).toBe('idle');
      core.open();
      fillNote('second');
      click('submit');
      await vi.advanceTimersByTimeAsync(10);
      expect(error).toHaveBeenCalledTimes(2);
    } finally {
      error.mockRestore();
      vi.useRealTimers();
    }
  });

  it('still shows the reproduction-could-not-attach validation error instead of closing the panel', async () => {
    const { MAX_REPLAY_BYTES } = await import('../shared/report');
    gzipJson.mockResolvedValue({ size: MAX_REPLAY_BYTES + 1 } as Blob);
    try {
      core.init(optimisticOptions);
      core.identify({ email: 'ada@example.com' });
      await flush();
      core.open();
      click('record');
      checkout(2000, 'repro');
      click('stop');
      click('submit'); // hasRepro lets the UI through with no note
      await flush();
      await flush();
      expect(submitCapture).not.toHaveBeenCalled();
      expect(core.getState().status).toBe('idle');
      expect((host()!.shadowRoot!.querySelector('[data-role=panel]') as HTMLElement).hidden).toBe(
        false,
      );
      expect(statusElement().getAttribute('data-tone')).toBe('error');
    } finally {
      gzipJson.mockImplementation(async () => new Blob(['gz']));
    }
  });

  it("leaves a non-optimistic provider's blocking panel exactly as before", async () => {
    submitCapture.mockResolvedValue({ ok: true, captureId: 'c1' });
    core.init(options); // optimisticSubmit left unset
    core.identify({ email: 'ada@example.com' });
    await flush();
    core.open();
    fillNote('x');
    click('submit');
    expect(core.getState().status).toBe('submitting');
    expect((host()!.shadowRoot!.querySelector('[data-role=panel]') as HTMLElement).hidden).toBe(
      false,
    );
    await flush();
    await flush();
    expect(statusElement().textContent).toBe('Sent. Thank you.');
  });
});

describe('replay size cap and fallbacks', () => {
  const tooBig = async () => {
    const { MAX_REPLAY_BYTES } = await import('../shared/report');
    return { size: MAX_REPLAY_BYTES + 1 } as Blob;
  };
  const submitNote = async (note = 'x') => {
    core.open();
    fillNote(note);
    click('submit');
    await flush();
    await flush();
  };
  afterEach(() => gzipJson.mockImplementation(async () => new Blob(['gz'])));

  it('keeps dropping the oldest segment until the compressed replay fits', async () => {
    submitCapture.mockResolvedValue({ ok: true, captureId: 'c1' });
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    await flush();
    core.open();
    // Recording a reproduction (rather than just relying on the raised
    // maxHeld ceiling while held) is what makes these three segments count
    // toward the send: an includeBuffer=true send no longer includes
    // whatever the page did after the click that isn't part of an explicit
    // reproduction (see buffer.ts's hold-boundary doc).
    click('record');
    checkout(1000, 'a');
    checkout(31000, 'b');
    checkout(61000, 'c');
    click('stop');
    const huge = await tooBig();
    gzipJson
      .mockResolvedValueOnce(huge)
      .mockResolvedValueOnce(huge)
      .mockResolvedValueOnce(new Blob(['ok']));
    fillNote('x');
    click('submit');
    await flush();
    await flush();
    expect(gzipJson).toHaveBeenCalledTimes(3);
    expect(compressedSnapshotData(2)).toEqual(['c']);
    expect((submitCapture.mock.calls[0]![2] as FormData).has('replay')).toBe(true);
    expect(statusElement().textContent).toContain('Sent');
  });

  it('tells the user when the replay had to be left out', async () => {
    gzipJson.mockResolvedValue(await tooBig());
    submitCapture.mockResolvedValue({ ok: true, captureId: 'c1' });
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    await flush();
    checkout(1000, 'only');
    await submitNote();
    expect((submitCapture.mock.calls[0]![2] as FormData).has('replay')).toBe(false); // one segment: nothing to drop
    expect(statusElement().textContent).toContain('without the recording');
  });

  it('sends without a replay, and says so, when gzip is unavailable', async () => {
    gzipJson.mockResolvedValue(null as unknown as Blob);
    submitCapture.mockResolvedValue({ ok: true, captureId: 'c1' });
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    await flush();
    checkout(1000, 'only');
    await submitNote('still sent');
    const form = submitCapture.mock.calls[0]![2] as FormData;
    expect(form.get('note')).toBe('still sent');
    expect(form.has('replay')).toBe(false);
    expect(statusElement().textContent).toContain('without the recording');
  });

  it('does not block submission when compression throws', async () => {
    gzipJson.mockRejectedValue(new Error('oom'));
    submitCapture.mockResolvedValue({ ok: true, captureId: 'c1' });
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    await flush();
    checkout(1000, 'only');
    await submitNote();
    expect(submitCapture).toHaveBeenCalledOnce();
    expect((submitCapture.mock.calls[0]![2] as FormData).has('replay')).toBe(false);
  });

  it('does not claim a replay exists when rrweb failed to start', async () => {
    submitCapture.mockResolvedValue({ ok: true, captureId: 'c1' });
    startRecorder.mockImplementationOnce((h: RecorderHooks) => {
      recorderHooks = h;
      return { ...recorder, replaying: false };
    });
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    await flush();
    core.open();
    expect(statusElement().textContent).toContain('cannot attach a recording');
    click('record'); // pointless without rrweb: explains instead of showing a dead pill
    expect(core.getState().status).toBe('idle');
    expect(statusElement().textContent).toContain('cannot attach a recording');
    fillNote('x');
    click('submit');
    await flush();
    await flush();
    expect((submitCapture.mock.calls[0]![2] as FormData).has('replay')).toBe(false);
    expect(statusElement().textContent).toBe('Sent. Thank you.'); // nothing was left out that the user expected
  });

  it('sends no replay when the box is unchecked and no reproduction was recorded', async () => {
    submitCapture.mockResolvedValue({ ok: true, captureId: 'c1' });
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    await flush();
    checkout(1000, 'background');
    core.open();
    fillNote('x');
    (host()!.shadowRoot!.querySelector('[data-role=include]') as HTMLInputElement).checked = false;
    click('submit');
    await flush();
    await flush();
    expect(gzipJson).not.toHaveBeenCalled();
    expect((submitCapture.mock.calls[0]![2] as FormData).has('replay')).toBe(false);
  });
});

describe('reproduction', () => {
  it('records from a fresh snapshot and sends only the reproduction when the box is unchecked', async () => {
    submitCapture.mockResolvedValue({ ok: true, captureId: 'c1' });
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    await flush();
    checkout(1000, 'before');
    core.open();
    click('record');
    expect(core.getState().status).toBe('recording');
    expect(recorder.snapshot).toHaveBeenCalledOnce();
    checkout(20000, 'repro'); // what rrweb emits in answer to snapshot()
    recorderHooks!.onEvent({ type: 3, timestamp: 25000, data: {} }, false);
    click('stop');
    expect(core.getState().status).toBe('idle');
    expect(statusElement().textContent).toBe('Reproduction attached');

    (host()!.shadowRoot!.querySelector('[data-role=include]') as HTMLInputElement).checked = false;
    click('submit'); // no note needed once a reproduction exists
    await flush();
    await flush();
    expect(compressedSnapshotData(0)).toEqual(['repro']);
    expect((submitCapture.mock.calls[0]![2] as FormData).get('replayDurationMs')).toBe('5000');
  });

  it('stops by itself after five minutes', async () => {
    await import('./recorder'); // resolve the mocked chunk before timers are faked
    vi.useFakeTimers();
    try {
      core.init(options);
      core.identify({ email: 'ada@example.com' });
      await vi.advanceTimersByTimeAsync(10);
      core.open();
      click('record');
      await vi.advanceTimersByTimeAsync(5 * 60 * 1000 + 1000);
      expect(core.getState().status).toBe('idle');
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancel discards the mark and releases the buffer', async () => {
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    await flush();
    core.open();
    click('record');
    checkout(2000, 'r');
    click('stop');
    click('cancel');
    expect(core.getState().status).toBe('idle');
    expect(statusElement().textContent).toBe(''); // form reset
  });
});

describe('failed submits', () => {
  it('re-sends the same replay and screenshot on retry, with the note as it is now', async () => {
    submitCapture
      .mockResolvedValueOnce({ ok: false, status: 0 })
      .mockResolvedValueOnce({ ok: true, captureId: 'c1' });
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    await flush();
    checkout(1000, 'a');
    core.open();
    fillNote('first');
    click('submit');
    await flush();
    await flush();
    expect(statusElement().getAttribute('data-tone')).toBe('error');
    expect(statusElement().textContent).toContain('Could not send'); // unreadable response: retry later
    expect(
      (host()!.shadowRoot!.querySelector('[data-role=note]') as HTMLTextAreaElement).value,
    ).toBe('first');

    checkout(2000, 'later-noise'); // must not leak into the retry
    fillNote('second');
    click('submit');
    await flush();
    await flush();
    expect(gzipJson).toHaveBeenCalledOnce();
    expect(submitCapture).toHaveBeenCalledTimes(2);
    const [f1, f2] = submitCapture.mock.calls.map((c) => c[2] as FormData);
    expect(f1!.get('note')).toBe('first');
    expect(f2!.get('note')).toBe('second');
    expect(core.getState().status).toBe('idle');
    expect(statusElement().textContent).toBe('Sent. Thank you.');
  });

  it('treats 201 with an unreadable body as sent and does not resend', async () => {
    submitCapture.mockResolvedValue({ ok: true, captureId: '' });
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    await flush();
    core.open();
    fillNote('x');
    click('submit');
    await flush();
    await flush();
    expect(submitCapture).toHaveBeenCalledOnce();
    expect(statusElement().textContent).toBe('Sent. Thank you.');
  });

  it('shows an error, not a stuck spinner, when the upload throws', async () => {
    submitCapture.mockRejectedValue(new Error('boom'));
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    await flush();
    core.open();
    fillNote('x');
    click('submit');
    await flush();
    await flush();
    expect(core.getState().status).toBe('idle');
    expect(statusElement().getAttribute('data-tone')).toBe('error');
  });

  it('shutdown while a submit is in flight leaves the widget disabled', async () => {
    let finish!: (r: { ok: true; captureId: string }) => void;
    submitCapture.mockReturnValue(new Promise((r) => (finish = r)));
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    await flush();
    core.open();
    fillNote('x');
    click('submit');
    await flush();
    await flush();
    core.identify(null);
    finish({ ok: true, captureId: 'c' });
    await flush();
    expect(core.getState().status).toBe('disabled');
    expect(host()).toBeNull();
  });

  it('closes the form when a different person is identified mid-report', async () => {
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    await flush();
    core.open();
    fillNote("Ada's private note");
    core.identify({ email: 'grace@example.com' });
    await flush();
    expect(statusElement().textContent).toBe('');
    expect(
      (host()!.shadowRoot!.querySelector('[data-role=note]') as HTMLTextAreaElement).value,
    ).toBe('');
    expect((host()!.shadowRoot!.querySelector('[data-role=panel]') as HTMLElement).hidden).toBe(
      true,
    );
  });
});

describe('host safety', () => {
  it('importing the entry and calling init/identify without a DOM does nothing and never throws (SSR)', async () => {
    vi.stubGlobal('window', undefined);
    vi.stubGlobal('document', undefined);
    try {
      expect(() => {
        core.init(options);
        core.identify({ email: 'ada@example.com' });
        core.setContext({ a: 'b' });
        core.open();
        core.identify(null);
      }).not.toThrow();
      expect(core.getState().status).toBe('disabled');
    } finally {
      vi.unstubAllGlobals();
    }
    await flush();
    expect(startRecorder).not.toHaveBeenCalled();
    // A server-side identify must not have stuck to the module for the next request.
    core.init(options);
    await flush();
    expect(startRecorder).not.toHaveBeenCalled();
  });

  it('warns once and ignores bad options instead of throwing into the host', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(() => {
        core.init({ baseUrl: 'not a url', siteKey: 'hoc_abc' });
        core.init({ baseUrl: 'not a url', siteKey: 'hoc_abc' });
        core.init({ baseUrl: 'https://x.example', siteKey: '' });
        core.init(undefined as never);
        core.identify(undefined as never);
        core.identify({ email: 42 } as never);
        core.setContext(null as never);
      }).not.toThrow();
      core.identify({ email: 'ada@example.com' });
      await flush();
      expect(startRecorder).not.toHaveBeenCalled();
      expect(core.getState().status).toBe('disabled');
      const messages = warn.mock.calls.map((c) => String(c[0]));
      expect(messages.length).toBeGreaterThan(0);
      expect(new Set(messages).size).toBe(messages.length); // each problem is reported once
    } finally {
      warn.mockRestore();
    }
  });

  it('keeps a running widget when a later init has bad options', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      core.init(options);
      core.identify({ email: 'ada@example.com' });
      await flush();
      core.init({ baseUrl: 'ftp://x', siteKey: 'k' });
      expect(recorder.stop).not.toHaveBeenCalled();
      expect(core.getState().status).toBe('idle');
    } finally {
      warn.mockRestore();
    }
  });

  it('waits for the document to finish loading before recording or mounting', async () => {
    const state = vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
    try {
      core.init(options);
      core.identify({ email: 'ada@example.com' });
      await flush();
      expect(startRecorder).not.toHaveBeenCalled();
      expect(host()).toBeNull();
      state.mockReturnValue('interactive');
      document.dispatchEvent(new Event('DOMContentLoaded'));
      await flush();
      expect(startRecorder).toHaveBeenCalledOnce();
      expect(host()).not.toBeNull();
    } finally {
      state.mockRestore();
    }
  });

  it('still offers note + screenshot when the recorder itself throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      startRecorder.mockImplementationOnce(() => {
        throw new Error('rrweb blew up');
      });
      core.init(options);
      core.identify({ email: 'ada@example.com' });
      await flush();
      expect(core.getState().status).toBe('idle');
      expect(host()).not.toBeNull();
      expect(warn).toHaveBeenCalledOnce();
    } finally {
      warn.mockRestore();
    }
  });

  it('a throwing subscriber does not break the widget or other subscribers', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const seen: string[] = [];
      core.subscribe(() => {
        throw new Error('host bug');
      });
      core.subscribe((s) => seen.push(s.status));
      core.init(options);
      core.identify({ email: 'ada@example.com' });
      await flush();
      expect(seen).toEqual(['idle']);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('status mapping', () => {
  const setup = async (result: object) => {
    submitCapture.mockResolvedValue(result);
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    await flush();
    core.open();
    fillNote('x');
    click('submit');
    await flush();
    await flush();
  };
  const submitButton = () =>
    host()!.shadowRoot!.querySelector('[data-role=submit]') as HTMLButtonElement;

  it.each([
    [0, 'Could not send'],
    [429, 'Too many'],
    [500, 'Could not send'],
    [503, 'Could not send'],
  ])(
    'status %i is retryable: message shown, Send stays enabled as Try again',
    async (code, text) => {
      await setup({ ok: false, status: code });
      expect(statusElement().textContent).toContain(text);
      expect(statusElement().getAttribute('data-tone')).toBe('error');
      expect(submitButton().disabled).toBe(false);
      expect(submitButton().textContent).toBe('Try again');
    },
  );

  it.each([400, 403, 404])(
    'status %i is terminal: accurate message, no Retry, developer hint naming the status',
    async (code) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        await setup({ ok: false, status: code });
        expect(statusElement().textContent).toContain('cannot be sent from here');
        expect(statusElement().textContent).not.toContain('connection');
        expect(submitButton().disabled).toBe(true);
        expect(core.getState().status).toBe('idle');
        expect(warn.mock.calls.map((c) => String(c[0])).join('\n')).toContain(String(code));
        if (code !== 400) {
          expect(warn.mock.calls.map((c) => String(c[0])).join('\n')).toContain('allowed origins');
        }
      } finally {
        warn.mockRestore();
      }
    },
  );

  it('status 0 warns once with a developer hint about siteKey/allowed origins, leaving the user text alone', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await setup({ ok: false, status: 0 });
      expect(statusElement().textContent).toContain('Could not send');
      click('submit');
      await flush();
      await flush();
      expect(submitCapture).toHaveBeenCalledTimes(2);
      const hints = warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('status 0'));
      expect(hints).toHaveLength(1);
      expect(hints[0]).toContain('siteKey');
      expect(hints[0]).toContain('allowed origins');
      expect(hints[0]).toContain('blocked');
      expect(statusElement().textContent).toContain('Could not send');
      expect(statusElement().textContent).not.toContain('siteKey');
    } finally {
      warn.mockRestore();
    }
  });

  it('413 with a replay: says too large, and Retry sends the note alone', async () => {
    submitCapture
      .mockResolvedValueOnce({ ok: false, status: 413 })
      .mockResolvedValueOnce({ ok: true, captureId: 'c' });
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    await flush();
    checkout(1000, 'a');
    core.open();
    fillNote('x');
    click('submit');
    await flush();
    await flush();
    expect(statusElement().textContent).toContain('too large');
    expect(submitButton().disabled).toBe(false);
    click('submit');
    await flush();
    await flush();
    expect((submitCapture.mock.calls[0]![2] as FormData).has('replay')).toBe(true);
    expect((submitCapture.mock.calls[1]![2] as FormData).has('replay')).toBe(false);
    expect((submitCapture.mock.calls[1]![2] as FormData).get('note')).toBe('x');
    expect(statusElement().textContent).toContain('without the recording');
  });

  it('413 for a note-only report is terminal', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await setup({ ok: false, status: 413 });
      expect(submitButton().disabled).toBe(true);
      expect(statusElement().textContent).toContain('cannot be sent from here');
    } finally {
      warn.mockRestore();
    }
  });
});

describe('empty-note dead ends', () => {
  it('does not offer a reproduction where nothing could be attached (no CompressionStream)', async () => {
    vi.stubGlobal('CompressionStream', undefined);
    try {
      core.init(options);
      core.identify({ email: 'ada@example.com' });
      await flush();
      core.open();
      expect(statusElement().textContent).toContain('cannot attach a recording');
      click('record');
      expect(core.getState().status).toBe('idle');
      expect(recorder.snapshot).not.toHaveBeenCalled();
      expect(statusElement().textContent).toContain('cannot attach a recording');
      click('submit'); // empty note, no reproduction: the UI itself refuses
      expect(submitCapture).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('does not POST an empty note when the reproduction alone is too large; asks for a note', async () => {
    const { MAX_REPLAY_BYTES } = await import('../shared/report');
    gzipJson.mockResolvedValue({ size: MAX_REPLAY_BYTES + 1 } as Blob);
    try {
      core.init(options);
      core.identify({ email: 'ada@example.com' });
      await flush();
      core.open();
      click('record');
      checkout(2000, 'repro');
      click('stop');
      click('submit'); // hasRepro lets the UI through with no note
      await flush();
      await flush();
      expect(submitCapture).not.toHaveBeenCalled();
      expect(core.getState().status).toBe('idle');
      expect(statusElement().getAttribute('data-tone')).toBe('error');
      expect(statusElement().textContent).toContain('could not be attached');

      submitCapture.mockResolvedValue({ ok: true, captureId: 'c' });
      fillNote('it broke');
      click('submit'); // the same cached attempt, now with a note
      await flush();
      await flush();
      expect(submitCapture).toHaveBeenCalledOnce();
      expect((submitCapture.mock.calls[0]![2] as FormData).get('note')).toBe('it broke');
      expect(gzipJson).toHaveBeenCalledTimes(1); // one segment: nothing to shed, no recompression
    } finally {
      gzipJson.mockImplementation(async () => new Blob(['gz']));
    }
  });

  it('does not POST an empty note when gzip fails for a reproduction', async () => {
    gzipJson.mockResolvedValue(null as unknown as Blob);
    try {
      core.init(options);
      core.identify({ email: 'ada@example.com' });
      await flush();
      core.open();
      click('record');
      checkout(2000, 'repro');
      click('stop');
      click('submit');
      await flush();
      await flush();
      expect(submitCapture).not.toHaveBeenCalled();
      expect(statusElement().textContent).toContain('could not be attached');
    } finally {
      gzipJson.mockImplementation(async () => new Blob(['gz']));
    }
  });
});

describe('buffer hygiene', () => {
  it('never mutates the live buffer while trimming an oversize replay, and bounds the passes', async () => {
    const { MAX_REPLAY_BYTES } = await import('../shared/report');
    const huge = { size: MAX_REPLAY_BYTES + 1 } as Blob;
    submitCapture.mockResolvedValue({ ok: false, status: 500 });
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    await flush();
    core.open();
    // A reproduction (see the note in "keeps dropping the oldest segment
    // until the compressed replay fits" above) so these six segments count
    // toward both an includeBuffer=true send and the includeBuffer=false
    // toggle exercised below.
    click('record');
    for (const [i, n] of ['a', 'b', 'c', 'd', 'e', 'f'].entries()) {
      checkout(1000 + i, n);
    }
    click('stop');
    gzipJson.mockResolvedValue(huge);
    fillNote('x');
    click('submit');
    await flush();
    await flush();
    expect(gzipJson).toHaveBeenCalledTimes(4); // bounded compression attempts, then sent without
    expect((submitCapture.mock.calls[0]![2] as FormData).has('replay')).toBe(false);

    // Re-checking after a toggle rebuilds from the live buffer: every segment is still there.
    gzipJson.mockClear();
    gzipJson.mockImplementation(async () => new Blob(['gz']));
    const inc = host()!.shadowRoot!.querySelector('[data-role=include]') as HTMLInputElement;
    inc.checked = false;
    click('submit');
    await flush();
    await flush();
    inc.checked = true;
    click('submit');
    await flush();
    await flush();
    expect(compressedSnapshotData(0)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });

  it('a reproduction that produced no checkout does not let a later background checkout claim it', async () => {
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    await flush();
    core.open();
    click('record');
    click('stop'); // no snapshot arrived
    expect(statusElement().textContent).toBe('');
    checkout(9000, 'background');
    submitCapture.mockResolvedValue({ ok: true, captureId: 'c' });
    (host()!.shadowRoot!.querySelector('[data-role=include]') as HTMLInputElement).checked = false;
    fillNote('x');
    click('submit');
    await flush();
    await flush();
    expect((submitCapture.mock.calls[0]![2] as FormData).has('replay')).toBe(false);
  });

  it('clears host context on shutdown and on a change of person', async () => {
    submitCapture.mockResolvedValue({ ok: true, captureId: 'c' });
    core.init(options);
    core.identify({ email: 'ada@example.com' });
    core.setContext({ plan: 'pro' });
    await flush();
    core.identify({ email: 'grace@example.com' });
    await flush();
    core.open();
    fillNote('x');
    click('submit');
    await flush();
    await flush();
    expect(
      JSON.parse((submitCapture.mock.calls[0]![2] as FormData).get('context') as string)
        .hostContext,
    ).toEqual({});

    core.setContext({ plan: 'team' });
    core.identify(null);
    core.identify({ email: 'grace@example.com' });
    await flush();
    core.open();
    fillNote('y');
    click('submit');
    await flush();
    await flush();
    expect(
      JSON.parse((submitCapture.mock.calls[1]![2] as FormData).get('context') as string)
        .hostContext,
    ).toEqual({});
  });

  it('stops the recorder if the UI fails to build, instead of leaking rrweb', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const attach = vi.spyOn(Element.prototype, 'attachShadow').mockImplementationOnce(() => {
      throw new Error('no shadow dom');
    });
    try {
      core.init(options);
      core.identify({ email: 'ada@example.com' });
      await flush();
      expect(startRecorder).not.toHaveBeenCalled();
      expect(core.getState().status).toBe('disabled');
      expect(host()).toBeNull();
    } finally {
      attach.mockRestore();
      warn.mockRestore();
    }
  });

  it('ignores an email that cannot be an address, warning once, and stays disabled', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      core.init(options);
      core.identify({ email: 'not-an-email' });
      core.identify({ email: 'a b@example.com' });
      await flush();
      expect(startRecorder).not.toHaveBeenCalled();
      expect(core.getState().status).toBe('disabled');
      expect(warn).toHaveBeenCalledOnce();
    } finally {
      warn.mockRestore();
    }
  });
});

describe('feature suspension and coordinator send guards', () => {
  it('resumes a suspended capture while its recorder import is still pending', async () => {
    let release!: () => void;
    let importing = false;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.doMock('./recorder', async () => {
      importing = true;
      await pending;
      return { startRecorder };
    });
    try {
      const { createCaptureController } = await import('./controller');
      const onStatus = vi.fn();
      const controller = createCaptureController({
        ...options,
        position: 'bottom-left',
        bottomOffset: 16,
        user: { email: 'a@example.com' },
        options: {},
        hostContext: () => ({}),
        onStatus,
        onClose: vi.fn(),
      });
      const first = controller.resume();
      await vi.waitFor(() => expect(importing).toBe(true));
      controller.suspend();
      const second = controller.resume();
      release();
      await Promise.all([first, second]);
      expect(startRecorder).toHaveBeenCalledOnce();
      expect(onStatus).toHaveBeenLastCalledWith('idle');
      controller.open();
      expect((host()!.shadowRoot!.querySelector('[data-role=panel]') as HTMLElement).hidden).toBe(
        false,
      );
      controller.destroy();
    } finally {
      release();
      vi.doMock('./recorder', () => ({ startRecorder }));
    }
  });

  it('blocks mode changes and close until a hidden capture submit settles', async () => {
    let finish!: (result: { ok: true; captureId: string }) => void;
    submitCapture.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    core.init({
      ...options,
      features: ['capture', 'annotation'],
      capture: { closeOnSubmit: true },
    });
    core.identify({ email: 'ada@example.com' });
    await flush();
    core.open();
    fillNote('send once');
    click('submit');
    await flush();
    expect(core.getState().status).toBe('submitting');
    core.open('annotation');
    core.close();
    expect(core.getState()).toEqual({ mode: 'capture', status: 'submitting' });
    finish({ ok: true, captureId: 'c' });
    await flush();
    core.open('annotation');
    await flush();
    expect(core.getState().mode).toBe('annotation');
    core.open('capture');
    await flush();
    core.open();
    fillNote('second');
    expect(core.getState().status).toBe('idle');
    expect((host()!.shadowRoot!.querySelector('[data-role=panel]') as HTMLElement).hidden).toBe(
      false,
    );
  });

  it('updates the current identity name without losing the capture draft', async () => {
    submitCapture.mockResolvedValue({ ok: true, captureId: 'c' });
    core.init(options);
    core.identify({ email: 'ada@example.com', name: 'Old' });
    await flush();
    core.open();
    fillNote('draft');
    core.identify({ email: 'ada@example.com', name: 'New' });
    click('submit');
    await flush();
    expect(
      JSON.parse((submitCapture.mock.calls[0]![2] as FormData).get('identity') as string),
    ).toEqual({ email: 'ada@example.com', name: 'New' });
    expect((submitCapture.mock.calls[0]![2] as FormData).get('note')).toBe('draft');
    expect(startRecorder).toHaveBeenCalledOnce();
  });
});
