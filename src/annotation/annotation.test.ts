import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startAnnotation, type AnnotationController, type AnnotationHost } from './annotation';
import { queueKey, reviewKey } from './pins/queue';

const settleAsyncWork = async () => {
  for (let i = 0; i < 5; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};
const nextRenderFrame = () => new Promise((resolve) => setTimeout(resolve, 20));
const toolbarRoot = () =>
  document.querySelectorAll('[data-ho-capture-root]')[1]?.shadowRoot as ShadowRoot;
const overlayRoot = () =>
  document.querySelectorAll('[data-ho-capture-root]')[0]?.shadowRoot as ShadowRoot;
const findElement = (root: ShadowRoot, selector: string) =>
  root.querySelector(selector) as HTMLElement;
const sentPins = (call: unknown) =>
  JSON.parse(((call as [string, RequestInit])[1].body as FormData).get('pins') as string);

let clicks = 0;
let controller: AnnotationController | null = null;
const fetchImpl = vi.fn();
const host = (overrides: Partial<AnnotationHost> = {}): AnnotationHost => ({
  baseUrl: 'https://help.example.com',
  siteKey: 'hoc_1',
  position: 'bottom-left',
  user: { email: 'rev@example.com' },
  lang: 'en',
  options: {},
  hostContext: () => ({ appVersion: 'dev' }),
  summary: () => ({ console: [], requests: [] }),
  onExit: vi.fn(),
  onStatus: vi.fn(),
  ...overrides,
});
const start = (overrides: Partial<AnnotationHost> = {}) =>
  (controller = startAnnotation(host(overrides), {
    fetch: fetchImpl as unknown as typeof fetch,
    crop: async () => new Blob(['png'], { type: 'image/png' }),
    session: sessionStorage,
    local: localStorage,
    now: () => 1_000,
  }));

function pin(selector: string, comment: string) {
  findElement(toolbarRoot(), '[data-role=pick]').click();
  document
    .querySelector(selector)!
    .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  const commentField = document.querySelector('textarea[slot=comment]') as HTMLTextAreaElement;
  commentField.value = comment;
  findElement(overlayRoot(), '[data-role=save]').click();
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  fetchImpl.mockReset();
  clicks = 0;
  history.replaceState(null, '', '/settings');
  document.body.innerHTML = `<main><button data-testid="save" id="save">Save</button>
    <label for="e">Email</label><input id="e" value="private@example.com">
    <section data-ho-block><p id="card">4111</p></section></main>`;
  document.getElementById('save')!.addEventListener('click', () => clicks++);
});
afterEach(() => {
  controller?.stop(true);
  controller = null;
  vi.restoreAllMocks();
});

describe('annotate controller', () => {
  it('installs no pick listener until Pick is pressed', () => {
    const add = vi.spyOn(window, 'addEventListener');
    start();
    expect(add.mock.calls.map((call) => call[0])).not.toContain('click');
    findElement(toolbarRoot(), '[data-role=pick]').click();
    expect(add.mock.calls.map((call) => call[0])).toContain('click');
  });

  it('exposes the toolbar as a shadow part hosts can restyle', () => {
    start();
    expect(toolbarRoot().querySelector('.bar')!.getAttribute('part')).toBe('toolbar');
  });

  it('leaves the shared launcher usable while picking and never pins its controls', () => {
    const launcher = document.createElement('div');
    launcher.setAttribute('data-ho-widget-root', '');
    const control = document.createElement('button');
    const onClick = vi.fn();
    control.addEventListener('click', onClick);
    launcher.attachShadow({ mode: 'open' }).append(control);
    document.body.append(launcher);
    start();

    findElement(toolbarRoot(), '[data-role=pick]').click();
    control.click();

    expect(onClick).toHaveBeenCalledOnce();
    expect(findElement(overlayRoot(), '.pop').hidden).toBe(true);
    expect(findElement(toolbarRoot(), '[data-role=pick]').getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(sessionStorage.getItem(queueKey('hoc_1'))).toBeNull();
  });

  it('pins without the app seeing the click, queues it without the crop at rest, and refuses private areas', async () => {
    start();
    pin('#save', 'Too tight on mobile');
    await settleAsyncWork();
    expect(clicks).toBe(0);
    expect(findElement(toolbarRoot(), '[data-role=send]').textContent).toBe('Send (1)');
    const stored = sessionStorage.getItem(queueKey('hoc_1'))!;
    expect(stored).toContain('Too tight on mobile');
    expect(stored).not.toContain('png');
    expect(stored).not.toContain('private@example.com');

    findElement(toolbarRoot(), '[data-role=pick]').click();
    document
      .getElementById('card')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(findElement(toolbarRoot(), '[data-role=status]').textContent).toBe(
      "This area is private and can't be pinned.",
    );
    expect((findElement(overlayRoot(), '.pop') as HTMLElement).hidden).toBe(true);
  });

  it("sends the queue, keeps the review in localStorage, and shows the agent's resolution", async () => {
    start();
    pin('#save', 'Too tight');
    await settleAsyncWork();
    const clientId = JSON.parse(sessionStorage.getItem(queueKey('hoc_1'))!).drafts[0]
      .clientId as string;
    fetchImpl.mockImplementation(async (url: string) => {
      if (url.endsWith('/reviews')) {
        return new Response(
          JSON.stringify({
            reviewId: 'rev-1',
            pins: [{ clientId, id: 'p1', number: 1 }],
          }),
          { status: 201 },
        );
      }
      return new Response(
        JSON.stringify({
          reviewStatus: 'open',
          pins: [
            {
              id: 'p1',
              clientId,
              number: 1,
              status: 'resolved',
              note: 'padding fixed',
              comment: 'Too tight',
              pageUrl: location.origin + '/settings',
            },
          ],
        }),
        { status: 200 },
      );
    });
    findElement(toolbarRoot(), '[data-role=send]').click();
    await settleAsyncWork();
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://help.example.com/capture/v1/hoc_1/reviews');
    const form = init.body as FormData;
    expect(form.get('replay')).toBeNull();
    expect(form.get('crop-' + clientId)).not.toBeNull();
    expect(form.get('token')).toBe(JSON.parse(localStorage.getItem(reviewKey('hoc_1'))!).token);
    expect(JSON.parse(localStorage.getItem(reviewKey('hoc_1'))!).reviewId).toBe('rev-1');
    expect(sessionStorage.getItem(queueKey('hoc_1'))).toBeNull();
    findElement(toolbarRoot(), '[data-role=toggle-list]').click();
    await settleAsyncWork();
    const list = findElement(toolbarRoot(), '[data-role=list]');
    expect(list.textContent).toContain('Resolved: padding fixed');
    expect(list.querySelectorAll('.item')).toHaveLength(1); // the sent pin and its status are one entry
    await nextRenderFrame();
    const marker = overlayRoot().querySelector('[data-role=marker]') as HTMLElement;
    expect(marker.getAttribute('data-tone')).toBe('resolved');
    // Status only ever appears inside the widget's own hosts.
    expect(document.querySelector('main')!.textContent).not.toContain('padding fixed');
  });

  it('keeps the queue on a failed Send and retries with the same clientIds', async () => {
    start();
    pin('#save', 'x');
    await settleAsyncWork();
    fetchImpl.mockResolvedValueOnce(new Response('', { status: 503 }));
    findElement(toolbarRoot(), '[data-role=send]').click();
    await settleAsyncWork();
    expect(findElement(toolbarRoot(), '[data-role=status]').textContent).toBe(
      'Could not send. Your pins are kept; try again.',
    );
    expect(findElement(toolbarRoot(), '[data-role=send]').textContent).toBe('Send (1)');
    const first = sentPins(fetchImpl.mock.calls[0]);
    fetchImpl.mockResolvedValueOnce(
      new Response(JSON.stringify({ reviewId: 'r', pins: [] }), {
        status: 201,
      }),
    );
    findElement(toolbarRoot(), '[data-role=send]').click();
    await settleAsyncWork();
    const second = sentPins(fetchImpl.mock.calls[1]);
    expect(second[0].clientId).toBe(first[0].clientId);
    expect((fetchImpl.mock.calls[1] as [string, RequestInit])[1].body).not.toBe(
      (fetchImpl.mock.calls[0] as [string, RequestInit])[1].body,
    );
    const forms = fetchImpl.mock.calls
      .slice(0, 2)
      .map((call) => ((call as [string, RequestInit])[1].body as FormData).get('clientRef'));
    expect(forms[0]).toBe(forms[1]); // a retried first Send is the same review
  });

  it('commits the accepted batch before an idle subscriber sends the next pin', async () => {
    let idleCount = 0;
    fetchImpl.mockImplementation(async (url: string) => {
      if (url.endsWith('/status')) {
        return new Response(JSON.stringify({ reviewStatus: 'open', pins: [] }));
      }
      return new Response(JSON.stringify({ reviewId: 'rev-1', pins: [] }), { status: 201 });
    });
    start({
      onStatus: (status) => {
        if (status !== 'idle' || idleCount++ !== 0) {
          return;
        }
        pin('#save', 'second');
        findElement(toolbarRoot(), '[data-role=send]').click();
      },
    });
    pin('#save', 'first');
    findElement(toolbarRoot(), '[data-role=send]').click();
    await settleAsyncWork();

    const batches = fetchImpl.mock.calls.filter(([url]) => !url.endsWith('/status'));
    expect(batches).toHaveLength(2);
    expect(batches[1]![0]).toBe('https://help.example.com/capture/v1/hoc_1/reviews/rev-1/batches');
    expect(sentPins(batches[0]).map((draft: { comment: string }) => draft.comment)).toEqual([
      'first',
    ]);
    expect(sentPins(batches[1]).map((draft: { comment: string }) => draft.comment)).toEqual([
      'second',
    ]);
    expect(sessionStorage.getItem(queueKey('hoc_1'))).toBeNull();
  });

  it('exiting from the toolbar keeps the queue for the next entry and tells the core', async () => {
    const onExit = vi.fn();
    start({ onExit });
    pin('#save', 'keep me');
    await settleAsyncWork();
    findElement(toolbarRoot(), '[data-role=exit]').click();
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll('[data-ho-capture-root]')).toHaveLength(0);
    controller = null;
    start();
    expect(findElement(toolbarRoot(), '[data-role=send]').textContent).toBe('Send (1)');
  });

  it('route changes hide markers for other pages, and stop() restores history and every listener', async () => {
    const original = history.pushState;
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    start();
    pin('#save', 'x');
    await settleAsyncWork();
    await nextRenderFrame();
    expect(overlayRoot().querySelectorAll('[data-role=marker]')).toHaveLength(1);
    history.pushState(null, '', '/other');
    await nextRenderFrame();
    expect(overlayRoot().querySelectorAll('[data-role=marker]')).toHaveLength(0);
    controller!.stop(false);
    controller = null;
    expect(history.pushState).toBe(original);
    const added = add.mock.calls.map((call) => call[0]).sort();
    const removed = remove.mock.calls.map((call) => call[0]).sort();
    expect(removed).toEqual(expect.arrayContaining(added));
    expect(document.querySelectorAll('[data-ho-capture-root]')).toHaveLength(0);
  });
});

describe('suspending annotation', () => {
  it('ignores a poll from the previous attachment and polls again after resuming', async () => {
    let finishOldPoll!: (response: Response) => void;
    let finishResumedPoll!: (response: Response) => void;
    let statusCalls = 0;
    fetchImpl.mockImplementation(async (url: string) => {
      if (!url.endsWith('/status')) {
        return new Response(JSON.stringify({ reviewId: 'rev-1', pins: [] }), { status: 201 });
      }
      statusCalls++;
      return new Promise<Response>((resolve) => {
        if (statusCalls === 1) {
          finishOldPoll = resolve;
        } else {
          finishResumedPoll = resolve;
        }
      });
    });
    start();
    pin('#save', 'keep');
    const clientId = JSON.parse(sessionStorage.getItem(queueKey('hoc_1'))!).drafts[0].clientId;
    findElement(toolbarRoot(), '[data-role=send]').click();
    await settleAsyncWork();
    controller!.suspend();
    controller!.resume();
    expect(statusCalls).toBe(1);

    const statusResponse = (note: string) =>
      new Response(
        JSON.stringify({
          reviewStatus: 'open',
          pins: [
            {
              id: 'pin-1',
              clientId,
              number: 1,
              status: 'resolved',
              note,
              comment: 'keep',
              pageUrl: location.href,
            },
          ],
        }),
      );
    finishOldPoll(statusResponse('stale result'));
    await settleAsyncWork();
    expect(statusCalls).toBe(2);
    findElement(toolbarRoot(), '[data-role=toggle-list]').click();
    expect(findElement(toolbarRoot(), '[data-role=list]').textContent).not.toContain(
      'stale result',
    );

    finishResumedPoll(statusResponse('current result'));
    await settleAsyncWork();
    expect(findElement(toolbarRoot(), '[data-role=list]').textContent).toContain('current result');
    expect(findElement(toolbarRoot(), '[data-role=list]').querySelectorAll('.item')).toHaveLength(
      1,
    );
  });

  it('keeps an unfinished note and pending crop in memory while detached', async () => {
    start();
    findElement(toolbarRoot(), '[data-role=pick]').click();
    document
      .querySelector('#save')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    (document.querySelector('textarea[slot=comment]') as HTMLTextAreaElement).value = 'unfinished';
    controller!.suspend();
    await settleAsyncWork();
    expect(document.querySelector('textarea[slot=comment]')).toBeNull();
    controller!.resume();
    expect((document.querySelector('textarea[slot=comment]') as HTMLTextAreaElement).value).toBe(
      'unfinished',
    );
    findElement(overlayRoot(), '[data-role=save]').click();
    fetchImpl.mockResolvedValue(new Response('{}', { status: 500 }));
    findElement(toolbarRoot(), '[data-role=send]').click();
    await settleAsyncWork();
    const body = fetchImpl.mock.calls[0]![1].body as FormData;
    expect(body.get('pins')).toContain('unfinished');
    expect([...body.keys()].some((key) => key.startsWith('crop'))).toBe(true);
  });

  it('publishes submitting synchronously and refuses exit or suspension until settled', async () => {
    let finish!: (response: Response) => void;
    fetchImpl.mockReturnValue(
      new Promise<Response>((resolve) => {
        finish = resolve;
      }),
    );
    const onStatus = vi.fn();
    const onExit = vi.fn();
    start({ onStatus, onExit });
    pin('#save', 'keep');
    findElement(toolbarRoot(), '[data-role=send]').click();
    expect(onStatus).toHaveBeenLastCalledWith('submitting');
    findElement(toolbarRoot(), '[data-role=exit]').click();
    controller!.suspend();
    expect(onExit).not.toHaveBeenCalled();
    expect(document.querySelector('[data-ho-capture-root]')).not.toBeNull();
    finish(new Response('{}', { status: 500 }));
    await settleAsyncWork();
    expect(onStatus).toHaveBeenLastCalledWith('idle');
    controller!.suspend();
    expect(document.querySelector('[data-ho-capture-root]')).toBeNull();
  });

  it('removes persisted identity data on final stop and ignores a stale send', async () => {
    let finish!: (response: Response) => void;
    fetchImpl.mockReturnValue(
      new Promise<Response>((resolve) => {
        finish = resolve;
      }),
    );
    const onStatus = vi.fn();
    start({ onStatus });
    pin('#save', 'private');
    findElement(toolbarRoot(), '[data-role=send]').click();
    expect(localStorage.getItem(reviewKey('hoc_1'))).not.toBeNull();
    controller!.stop(true);
    expect(sessionStorage.getItem(queueKey('hoc_1'))).toBeNull();
    expect(localStorage.getItem(reviewKey('hoc_1'))).toBeNull();
    finish(
      new Response(JSON.stringify({ reviewId: 'old', pins: [] }), {
        status: 201,
      }),
    );
    await settleAsyncWork();
    expect(localStorage.getItem(reviewKey('hoc_1'))).toBeNull();
    expect(onStatus.mock.calls).toEqual([['submitting']]);
  });
});
