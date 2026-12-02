import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const recorder = { snapshot: vi.fn(), stop: vi.fn(), replaying: true };
const startRecorder = vi.fn(() => recorder);
vi.mock('./capture/recorder', () => ({ startRecorder }));
vi.mock('./capture/screenshot', () => ({
  captureScreenshot: async () => null,
}));
vi.mock('./annotation/pins/crop', () => ({
  cropElement: async () => new Blob(['crop']),
}));

let core: typeof import('./index');
const flush = async () => {
  await vi.dynamicImportSettled();
  await new Promise((resolve) => setTimeout(resolve, 0));
};
const launcherHost = () => document.querySelector('[data-ho-widget-root]') as HTMLElement;
const captureHost = () => document.querySelector('[data-ho-capture-root]') as HTMLElement;
const pressHotkey = () =>
  window.dispatchEvent(
    new KeyboardEvent('keydown', {
      code: 'KeyA',
      altKey: true,
      shiftKey: true,
      cancelable: true,
    }),
  );
beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  sessionStorage.clear();
  localStorage.clear();
  history.replaceState(null, '', '/');
  document.body.innerHTML = '<button id="target">Save</button>';
  core = await import('./index');
});
afterEach(() => {
  core.destroy();
  vi.restoreAllMocks();
});

describe('widget capabilities', () => {
  it('starts annotation alone without recorder, diagnostics or capture UI', async () => {
    core.init({ siteKey: 'site', features: ['annotation'] });
    core.identify({ email: 'a@example.com' });
    await flush();
    expect(core.getState()).toEqual({ mode: 'annotation', status: 'idle' });
    expect(startRecorder).not.toHaveBeenCalled();
    expect(
      [...document.querySelectorAll('[data-ho-capture-root]')].some((host) =>
        host.shadowRoot?.querySelector('[data-role=note]'),
      ),
    ).toBe(false);
    expect(document.querySelectorAll('[data-ho-widget-root]')).toHaveLength(1);
  });

  it('does not activate disabled features through API, URL or hotkey', async () => {
    history.replaceState(null, '', '/?ho-annotation=1');
    core.init({ siteKey: 'site' });
    core.identify({ email: 'a@example.com' });
    await flush();
    core.open('annotation');
    pressHotkey();
    await flush();
    expect(core.getState()).toEqual({ mode: 'capture', status: 'idle' });
    expect(document.querySelectorAll('[data-ho-capture-root]')).toHaveLength(1);
    expect(
      captureHost().shadowRoot?.querySelector('[data-role=panel]')?.hasAttribute('hidden'),
    ).toBe(true);
  });

  it('preserves capture note and annotation draft and crop across switches', async () => {
    core.init({ siteKey: 'site', features: ['capture', 'annotation'] });
    core.identify({ email: 'a@example.com' });
    await flush();
    core.open();
    const note = captureHost().shadowRoot!.querySelector('textarea') as HTMLTextAreaElement;
    note.value = 'capture draft';
    core.open('annotation');
    await flush();
    expect(recorder.stop).toHaveBeenCalledOnce();
    const hosts = [...document.querySelectorAll('[data-ho-capture-root]')];
    const toolbar = hosts.find((host) => host.shadowRoot?.querySelector('[data-role=pick]'))!;
    (toolbar.shadowRoot!.querySelector('[data-role=pick]') as HTMLElement).click();
    document
      .querySelector('#target')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    const field = document.querySelector('textarea[slot=comment]') as HTMLTextAreaElement;
    field.value = 'annotation draft';
    core.open('capture');
    await flush();
    expect(note.value).toBe('capture draft');
    expect(document.querySelector('textarea[slot=comment]')).toBeNull();
    core.open('annotation');
    await flush();
    expect((document.querySelector('textarea[slot=comment]') as HTMLTextAreaElement).value).toBe(
      'annotation draft',
    );
    expect(launcherHost()).not.toBeNull();
  });

  it('clears identity and drafts on logout but retains options for a later person', async () => {
    core.init({ siteKey: 'site', features: ['annotation'] });
    core.identify({ email: 'a@example.com' });
    await flush();
    core.identify(null);
    expect(core.getState()).toEqual({ mode: null, status: 'disabled' });
    expect(document.querySelector('[data-ho-widget-root]')).toBeNull();
    core.identify({ email: 'b@example.com' });
    await flush();
    expect(core.getState()).toEqual({ mode: 'annotation', status: 'idle' });
    core.destroy();
    core.identify({ email: 'c@example.com' });
    await flush();
    expect(core.getState()).toEqual({ mode: null, status: 'disabled' });
  });

  it('returns frozen stable state snapshots and isolates throwing subscribers', async () => {
    const seen: unknown[] = [];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    core.subscribe(() => {
      throw new Error('host');
    });
    core.subscribe((state) => seen.push(state));
    const initial = core.getState();
    expect(core.getState()).toBe(initial);
    expect(Object.isFrozen(initial)).toBe(true);
    core.init({ siteKey: 'site', launcher: false });
    core.identify({ email: 'a@example.com' });
    await flush();
    expect(core.getState()).toBe(seen.at(-1));
    expect(warn).toHaveBeenCalled();
    expect(launcherHost()).toBeNull();
  });
});

describe('embedded launcher', () => {
  const options = { siteKey: 'site' };
  it('mounts the launcher inside the container and keeps feature UI clear of the corner', async () => {
    const slot = document.createElement('nav');
    slot.id = 'feedback';
    document.body.append(slot);
    core.init({ ...options, launcherContainer: '#feedback' });
    core.identify({ email: 'a@example.com' });
    await flush();
    expect(launcherHost().parentElement).toBe(slot);
    expect(captureHost().style.bottom).toBe('16px');
    slot.remove();
  });

  it('warns and floats the launcher when the container is missing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    core.init({ ...options, launcherContainer: '#nowhere' });
    core.identify({ email: 'a@example.com' });
    await flush();
    expect(launcherHost().parentElement).toBe(document.body);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('#nowhere'));
  });
});

describe('coordinator races', () => {
  it('honors a mode change and close before the document is ready', async () => {
    const ready = vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
    core.init({ siteKey: 'site', features: ['capture', 'annotation'] });
    core.identify({ email: 'a@example.com' });
    core.open('annotation');
    core.close();
    await flush();
    expect(document.querySelector('[data-ho-widget-root]')).toBeNull();
    expect(startRecorder).not.toHaveBeenCalled();
    ready.mockReturnValue('interactive');
    document.dispatchEvent(new Event('DOMContentLoaded'));
    await flush();
    expect(core.getState()).toEqual({ mode: 'annotation', status: 'idle' });
    expect(startRecorder).not.toHaveBeenCalled();
    expect(document.querySelector('textarea[slot=comment]')).toBeNull();
    expect(document.querySelector('[data-role=pick]')).toBeNull();
  });

  it('drops the old identity while a lazy feature is still loading', async () => {
    core.init({
      siteKey: 'site',
      features: ['capture', 'annotation'],
      initialMode: 'annotation',
    });
    core.identify({ email: 'old@example.com' });
    core.identify(null);
    core.identify({ email: 'new@example.com' });
    await flush();
    expect(core.getState()).toEqual({ mode: 'annotation', status: 'idle' });
    expect(startRecorder).not.toHaveBeenCalled();
    expect(
      [...document.querySelectorAll('[data-ho-capture-root]')].filter((host) =>
        host.shadowRoot?.querySelector('[data-role=pick]'),
      ),
    ).toHaveLength(1);
  });

  it('preserves a saved review on first identification and clears it on logout', async () => {
    const { queueKey, reviewKey } = await import('./annotation/storage');
    const queue = JSON.stringify({ email: 'a@example.com', drafts: [] });
    const review = JSON.stringify({
      email: 'a@example.com',
      clientRef: 'saved-review',
      token: 'a'.repeat(43),
      startedAt: Date.now(),
    });
    sessionStorage.setItem(queueKey('site'), queue);
    localStorage.setItem(reviewKey('site'), review);

    core.init({ siteKey: 'site', features: ['annotation'] });
    core.identify({ email: 'a@example.com' });
    await flush();
    expect(sessionStorage.getItem(queueKey('site'))).toBe(queue);
    expect(localStorage.getItem(reviewKey('site'))).toBe(review);

    core.identify(null);
    expect(sessionStorage.getItem(queueKey('site'))).toBeNull();
    expect(localStorage.getItem(reviewKey('site'))).toBeNull();
  });

  it('clears persisted annotation data on logout before annotation is loaded', async () => {
    const { queueKey, reviewKey } = await import('./annotation/storage');
    sessionStorage.setItem(queueKey('site'), 'old draft');
    localStorage.setItem(reviewKey('site'), 'old token');
    core.init({ siteKey: 'site', features: ['capture', 'annotation'] });
    core.identify({ email: 'a@example.com' });
    core.identify(null);
    expect(sessionStorage.getItem(queueKey('site'))).toBeNull();
    expect(localStorage.getItem(reviewKey('site'))).toBeNull();
    await flush();
    expect(startRecorder).not.toHaveBeenCalled();
  });

  it('lets launcher mode controls work while the annotation picker is active', async () => {
    core.init({
      siteKey: 'site',
      features: ['capture', 'annotation'],
      initialMode: 'annotation',
    });
    core.identify({ email: 'a@example.com' });
    await flush();
    const toolbar = [...document.querySelectorAll('[data-ho-capture-root]')].find((host) =>
      host.shadowRoot?.querySelector('[data-role=pick]'),
    )!;
    (toolbar.shadowRoot!.querySelector('[data-role=pick]') as HTMLElement).click();
    (launcherHost().shadowRoot!.querySelector('[data-mode=capture]') as HTMLElement).click();
    await flush();
    expect(core.getState().mode).toBe('capture');
    expect(document.querySelector('textarea[slot=comment]')).toBeNull();
    expect(
      captureHost().shadowRoot!.querySelector('[data-role=panel]')?.hasAttribute('hidden'),
    ).toBe(false);
  });
});
