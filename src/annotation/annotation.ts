import { WIDGET_ROOT_ATTR } from '../shared/attrs';
import { accessibleName, computeRole } from './pins/a11y';
import { capturePin, pageUrl } from './pins/capture';
import { cropElement } from './pins/crop';
import { isBlocked } from './pins/dom';
import { startPicking } from './pins/picker';
import { forgetReview, loadReview, PinQueue, queueKey, saveReview } from './pins/queue';
import { watchRoute } from './pins/route';
import { StatusPoller } from './pins/status';
import { annotationStrings, fmt } from './pins/strings';
import {
  buildBatchForm,
  endReview,
  fetchStatus,
  MAX_BATCH_PINS,
  sendBatch,
  type SendResult,
} from './pins/transport';
import type { PinDraft, ServerPinStatus } from './pins/types';
import {
  AnnotationUi,
  type ListGroup,
  type ListItem,
  type MarkerView,
  type Tone,
} from './ui/index';
import type { AnnotationOptions, WidgetPosition, WidgetUser, WidgetStatus } from '../types';
import type { LogSummary } from '../shared/summary';

/** Annotation inputs supplied by core; replay recording stays outside this feature. */
export type AnnotationHost = {
  baseUrl: string;
  siteKey: string;
  position: WidgetPosition;
  bottomOffset?: number;
  user: WidgetUser;
  lang: string;
  options: AnnotationOptions;
  hostContext: () => Record<string, string>;
  summary: () => LogSummary;
  /** The reviewer left annotate mode from the toolbar. */
  onExit: () => void;
  onStatus: (status: WidgetStatus) => void;
};

export type AnnotationController = {
  setBottomOffset(offset: number): void;
  stop(clearQueue: boolean): void;
  suspend(): void;
  resume(): void;
};

export type AnnotationDeps = {
  fetch: typeof fetch;
  crop: (el: Element) => Promise<Blob | null>;
  session: Storage | null;
  local: Storage | null;
  now: () => number;
};

function storage(get: () => Storage): Storage | null {
  try {
    return get();
  } catch {
    return null; // blocked (privacy mode, sandboxed iframe)
  }
}

type DisplayPin = ListItem & {
  pageUrl: string;
  selector?: string;
  markerLabel: string;
};

/** Submitted pins retain selectors only when captured during this page session. */
type SubmittedPin = {
  id: string;
  number: number;
  status: ServerPinStatus;
  note: string;
  comment: string;
  pageUrl: string;
  selector?: string;
};

const statusTone: Record<ServerPinStatus, Tone> = {
  open: 'sent',
  working: 'sent',
  resolved: 'resolved',
  wontfix: 'wontfix',
};

function safeQuery(selector: string): Element | null {
  try {
    return document.querySelector(selector);
  } catch {
    return null;
  }
}

function pathOf(url: string): string {
  try {
    const page = new URL(url);
    return page.pathname + page.hash;
  } catch {
    return url;
  }
}

const boxOf = (element: Element | null) => {
  const rect = element?.getBoundingClientRect() ?? {
    x: 16,
    y: 16,
    width: 0,
    height: 0,
  };
  return { x: rect.x, y: rect.y, w: rect.width, h: rect.height };
};

/**
 * Annotation mode for one page session. Every listener it installs is removed
 * by stop(). Markers and status stay inside the widget's two hosts.
 */
export function startAnnotation(
  host: AnnotationHost,
  given: Partial<AnnotationDeps> = {},
): AnnotationController {
  const deps: AnnotationDeps = {
    fetch: given.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a)),
    crop: given.crop ?? cropElement,
    session: given.session !== undefined ? given.session : storage(() => sessionStorage),
    local: given.local !== undefined ? given.local : storage(() => localStorage),
    now: given.now ?? Date.now,
  };
  const strings = annotationStrings(host.lang);
  const keepHash = host.options.keepHashRoute === true;
  const queue = new PinQueue(queueKey(host.siteKey), host.user.email, deps.session);
  let review = loadReview(deps.local, host.siteKey, host.user.email, deps.now());
  /** Submitted pins keyed by the original clientId, including after status refreshes. */
  const submittedPins = new Map<string, SubmittedPin>();
  const startedAt = deps.now();
  let lifecycle: 'active' | 'suspended' | 'stopped' = 'active';
  // Async completions must read the current state after callbacks can stop the controller.
  const isStopped = (): boolean => lifecycle === 'stopped';
  let unwatch: (() => void) | null = null;
  // Each listener attachment owns its polls; resumed sessions ignore old responses.
  let listenerAttachment: object | null = null;
  let stopPicking: (() => void) | null = null;
  let sending = false;
  let listOpen = false;
  /** A pin being written: captured, not queued until Save. */
  let pendingPin: { draft: PinDraft; crop: Blob | null } | null = null;
  let renderFrame = 0;

  const exit = () => {
    if (sending) {
      return;
    }
    controller.suspend();
    host.onExit();
  };

  const ui = new AnnotationUi(
    { position: host.position, bottomOffset: host.bottomOffset, strings },
    {
      onPick: () => (stopPicking ? endPicking() : beginPicking()),
      onSend: () => void sendQueuedPins(),
      onToggleList: () => {
        listOpen = !listOpen;
        poller.setPanelOpen(listOpen);
        render();
      },
      onExit: exit,
      onEndReview: () => void endCurrentReview(),
      onEscape: () => {
        if (ui.popoverOpen) {
          cancelPopover();
        } else if (stopPicking) {
          endPicking();
        } else {
          exit();
        }
      },
      onSave: (key, comment) => savePin(key, comment),
      onDelete: (key) => {
        queue.remove([key]);
        ui.closePopover();
        render();
      },
      onCancel: () => cancelPopover(),
      onMarker: (key) => openMarker(key),
      onNavigate: (url) => {
        // Same-origin SPA navigation: routers listen for popstate.
        history.pushState(null, '', url);
        window.dispatchEvent(new PopStateEvent('popstate'));
      },
    },
  );

  const poller = new StatusPoller(pollStatus, document);
  const hasRaf = typeof requestAnimationFrame === 'function';
  const raf = (fn: () => void): number =>
    hasRaf ? requestAnimationFrame(fn) : (setTimeout(fn, 16) as unknown as number);
  /** Markers follow layout: at most one render per animation frame. */
  const scheduleRender = () => {
    if (renderFrame || lifecycle !== 'active') {
      return;
    }
    renderFrame = raf(() => {
      renderFrame = 0;
      render();
    });
  };
  const observer =
    typeof MutationObserver === 'function' ? new MutationObserver(scheduleRender) : null;
  const onBeforeUnload = (e: BeforeUnloadEvent) => {
    if (queue.size > 0 && host.options.warnOnLeave !== false) {
      e.preventDefault();
      e.returnValue = strings.leaveWarning;
    }
  };

  const controller: AnnotationController = {
    setBottomOffset(offset) {
      ui.toolbarHost.style.bottom = `${offset}px`;
    },
    suspend() {
      if (lifecycle !== 'active' || sending) {
        return;
      }
      lifecycle = 'suspended';
      detachPageListeners();
      ui.toolbarHost.remove();
      ui.overlayHost.remove();
    },
    resume() {
      if (lifecycle !== 'suspended') {
        return;
      }
      lifecycle = 'active';
      document.body.append(ui.overlayHost, ui.toolbarHost);
      attachPageListeners();
      render();
      ui.focusToolbar();
    },
    stop(clearQueue: boolean) {
      if (lifecycle === 'stopped') {
        return;
      }
      lifecycle = 'stopped';
      detachPageListeners();
      const back = ui.takeReturnFocus();
      ui.unmount();
      if (clearQueue) {
        queue.clear();
        forgetReview(deps.local, host.siteKey);
      }
      pendingPin = null;
      if (back instanceof HTMLElement && back.isConnected) {
        back.focus();
      }
    },
  };

  ui.mount();
  attachPageListeners();
  render();
  ui.focusToolbar();
  return controller;

  function attachPageListeners(): void {
    listenerAttachment = {};
    unwatch = watchRoute(window, scheduleRender);
    window.addEventListener('scroll', scheduleRender, {
      capture: true,
      passive: true,
    });
    window.addEventListener('resize', scheduleRender);
    window.addEventListener('beforeunload', onBeforeUnload);
    observer?.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
    });
    if (review.reviewId) {
      poller.start();
    }
  }

  function detachPageListeners(): void {
    listenerAttachment = null;
    endPicking();
    unwatch?.();
    unwatch = null;
    poller.stop();
    observer?.disconnect();
    window.removeEventListener('scroll', scheduleRender, { capture: true });
    window.removeEventListener('resize', scheduleRender);
    window.removeEventListener('beforeunload', onBeforeUnload);
    if (renderFrame) {
      if (hasRaf) {
        cancelAnimationFrame(renderFrame);
      } else {
        clearTimeout(renderFrame);
      }
      renderFrame = 0;
    }
  }

  function beginPicking(): void {
    if (stopPicking || lifecycle !== 'active' || sending) {
      return;
    }
    stopPicking = startPicking(window, {
      isOwn: isWidgetTarget,
      onHover: highlightTarget,
      onPick: (el) => pinElement(el),
      onCancel: () => endPicking(),
    });
    ui.setPicking(true);
  }

  function isWidgetTarget(target: EventTarget | null): boolean {
    if (ui.isOwn(target)) {
      return true;
    }
    let node = target as Node | null;
    while (node) {
      // The shared launcher remains usable while annotation is picking.
      if (node instanceof Element && node.hasAttribute(WIDGET_ROOT_ATTR)) {
        return true;
      }
      node = node.parentNode ?? (node as ShadowRoot).host ?? null;
    }
    return false;
  }

  function highlightTarget(element: Element | null): void {
    if (!element) {
      ui.highlight(null, '', false);
      return;
    }
    const blocked = isBlocked(element);
    const box = boxOf(element);
    let label: string;
    if (blocked) {
      label = strings.privateArea;
    } else if (element.localName === 'iframe') {
      label = strings.frame;
    } else {
      const name = accessibleName(element).slice(0, 40);
      label = `${computeRole(element) || element.localName}${name ? ` "${name}"` : ''} ${Math.round(box.w)}×${Math.round(box.h)}`;
    }
    ui.highlight(box, label, blocked);
  }

  function endPicking(): void {
    const wasPicking = stopPicking !== null;
    stopPicking?.();
    stopPicking = null;
    ui.setPicking(false);
    if (wasPicking) {
      ui.setStatus('', 'info');
    }
  }

  function pinElement(el: Element): void {
    endPicking();
    if (isBlocked(el)) {
      ui.setStatus(strings.privateRefused, 'error');
      return;
    }
    const draft = capturePin(el, {
      keepHashRoute: keepHash,
      startedAt,
      now: deps.now(),
    });
    pendingPin = { draft, crop: null };
    ui.openPopover({
      key: draft.clientId,
      rect: boxOf(el),
      comment: '',
      editable: true,
      deletable: false,
    });
    // Show the note immediately; a slow or failed crop never blocks the pin.
    const id = draft.clientId;
    void deps
      .crop(el)
      .then((blob) => {
        if (!blob || lifecycle === 'stopped') {
          return;
        }
        if (pendingPin?.draft.clientId === id) {
          pendingPin.crop = blob;
        } else {
          queue.setCrop(id, blob);
        }
      })
      .catch(() => {});
  }

  function savePin(key: string, comment: string): void {
    if (pendingPin && pendingPin.draft.clientId === key) {
      const { draft, crop } = pendingPin;
      pendingPin = null;
      queue.add({ ...draft, comment });
      if (crop) {
        queue.setCrop(key, crop);
      }
    } else {
      queue.update(key, comment);
    }
    ui.closePopover();
    ui.setStatus('', 'info');
    render();
  }

  function cancelPopover(): void {
    pendingPin = null;
    ui.closePopover();
  }

  function openMarker(key: string): void {
    const queued = queue.list().find((d) => d.clientId === key);
    if (queued) {
      const rect = boxOf(safeQuery(queued.anchor.selector));
      ui.openPopover({
        key,
        rect,
        comment: queued.comment,
        editable: true,
        deletable: true,
      });
      return;
    }
    const pin = submittedPins.get(key);
    if (!pin) {
      return;
    }
    const rect = boxOf(pin.selector ? safeQuery(pin.selector) : null);
    ui.openPopover({
      key,
      rect,
      comment: pin.comment,
      editable: false,
      deletable: false,
      status: statusText(pin),
    });
  }

  function statusText(pin: SubmittedPin): string {
    if (pin.status === 'resolved') {
      return fmt(strings.resolved, { note: pin.note });
    }
    if (pin.status === 'wontfix') {
      return fmt(strings.wontfix, { note: pin.note });
    }
    return strings.statusSent;
  }

  function sendErrorText(status: number): string {
    if (status === 429) {
      return strings.sendRateLimited;
    }
    if (status === 413) {
      return strings.sendTooLarge;
    }
    if (status === 0 || status >= 500) {
      return strings.sendFailed;
    }
    return strings.sendRejected;
  }

  async function sendQueuedPins(): Promise<void> {
    if (sending || queue.size === 0 || lifecycle !== 'active') {
      return;
    }
    sending = true;
    host.onStatus('submitting');
    ui.setStatus(strings.sending, 'info');
    render();
    const drafts = queue.list().slice(0, MAX_BATCH_PINS);
    const form = buildBatchForm({
      review,
      user: host.user,
      drafts,
      crops: queue.crops(),
      context: {
        pageUrl: pageUrl(location, keepHash),
        userAgent: navigator.userAgent,
        viewport: { w: window.innerWidth, h: window.innerHeight },
        locale: navigator.language,
        hostContext: host.hostContext(),
      },
      summary: host.summary(),
    });
    // Saved before the request: a retried first Send after a reload must reuse
    // this clientRef + token, or it would open a second review.
    saveReview(deps.local, host.siteKey, review);
    let result: SendResult;
    try {
      result = await sendBatch(host.baseUrl, host.siteKey, review.reviewId, form, deps.fetch);
    } catch {
      result = { ok: false, status: 0 };
    }
    if (isStopped()) {
      return;
    }
    sending = false;
    if (result.ok) {
      review = {
        ...review,
        reviewId: result.reviewId || review.reviewId,
        lastSendAt: deps.now(),
      };
      saveReview(deps.local, host.siteKey, review);
      const receiptsByClient = new Map(result.pins.map((receipt) => [receipt.clientId, receipt]));
      for (const draft of drafts) {
        const receipt = receiptsByClient.get(draft.clientId);
        submittedPins.set(draft.clientId, {
          id: receipt?.id ?? '',
          number: receipt?.number ?? 0,
          status: 'open',
          note: '',
          comment: draft.comment,
          pageUrl: draft.pageUrl,
          selector: draft.anchor.selector,
        });
      }
      queue.remove(drafts.map((draft) => draft.clientId));
      ui.setStatus(strings.sent, 'info');
      poller.start();
      poller.poke();
    } else {
      if (result.status === 404 && review.reviewId) {
        // The review ended elsewhere (another tab pressed End): the next Send starts a new one.
        forgetReview(deps.local, host.siteKey);
        review = loadReview(deps.local, host.siteKey, host.user.email, deps.now());
      }
      ui.setStatus(sendErrorText(result.status), 'error');
    }
    render();
    // Publish idle only after the accepted batch and review ID are committed locally.
    host.onStatus('idle');
  }

  async function pollStatus(): Promise<boolean> {
    if (!review.reviewId || lifecycle !== 'active') {
      return false;
    }
    const attachment = listenerAttachment;
    const result = await fetchStatus(
      host.baseUrl,
      host.siteKey,
      review.reviewId,
      review.token,
      deps.fetch,
    );
    if (lifecycle !== 'active' || attachment !== listenerAttachment) {
      return false;
    }
    if (!result.ok) {
      return result.status !== 404;
    }
    for (const pin of result.pins) {
      let key = pin.clientId;
      for (const [clientId, submitted] of submittedPins) {
        if (submitted.id && submitted.id === pin.id) {
          key = clientId;
        }
      }
      const previous = submittedPins.get(key);
      submittedPins.set(key, {
        id: pin.id,
        number: pin.number,
        status: pin.status in statusTone ? pin.status : 'open',
        note: pin.note ?? '',
        comment: pin.comment ?? '',
        pageUrl: pin.pageUrl ?? '',
        selector: previous?.selector,
      });
    }
    render();
    return (
      result.reviewStatus === 'open' &&
      (result.pins.some((pin) => pin.status === 'open' || pin.status === 'working') ||
        queue.size > 0)
    );
  }

  async function endCurrentReview(): Promise<void> {
    if (sending || lifecycle !== 'active') {
      return;
    }
    sending = true;
    host.onStatus('submitting');
    render();
    const id = review.reviewId;
    try {
      if (id) {
        await endReview(host.baseUrl, host.siteKey, id, review.token, deps.fetch);
      }
    } catch {
      if (!isStopped()) {
        sending = false;
        host.onStatus('idle');
        ui.setStatus(strings.sendFailed, 'error');
        render();
      }
      return;
    }
    if (isStopped()) {
      return;
    }
    sending = false;
    forgetReview(deps.local, host.siteKey);
    review = loadReview(deps.local, host.siteKey, host.user.email, deps.now());
    submittedPins.clear();
    queue.clear();
    poller.stop();
    ui.setStatus('', 'info');
    render();
    host.onStatus('idle');
  }

  function render(): void {
    if (lifecycle !== 'active') {
      return;
    }
    ui.setCounts(queue.size, sending);
    for (const button of ui.toolbarHost.shadowRoot?.querySelectorAll<HTMLButtonElement>('button') ??
      []) {
      if (button.dataset.role !== 'send') {
        button.disabled = sending;
      }
    }
    const here = pageUrl(location, keepHash);
    const pins: DisplayPin[] = queue.list().map((draft, index) => ({
      key: draft.clientId,
      pageUrl: draft.pageUrl,
      selector: draft.anchor.selector,
      markerLabel: String(index + 1),
      number: '•',
      comment: draft.comment,
      status: strings.queued,
      tone: 'queued',
    }));
    for (const [key, pin] of submittedPins) {
      pins.push({
        key,
        pageUrl: pin.pageUrl,
        selector: pin.selector,
        markerLabel: pin.number ? String(pin.number) : '✓',
        number: pin.number ? `#${pin.number}` : '',
        comment: pin.comment,
        status: statusText(pin),
        tone: statusTone[pin.status],
      });
    }

    const markers: MarkerView[] = [];
    const groups = new Map<string, ListGroup>();
    for (const { pageUrl: url, selector, markerLabel, ...item } of pins) {
      const page = pathOf(url);
      let group = groups.get(page);
      if (!group) {
        group = { page, items: [] };
        groups.set(page, group);
      }
      if (url !== here) {
        item.other = { path: page, url };
      }
      group.items.push(item);

      if (url !== here || !selector) {
        continue;
      }
      const element = safeQuery(selector);
      // A missing element hides its marker; the pin remains in the list.
      if (!element || ui.isOwn(element)) {
        continue;
      }
      const rect = element.getBoundingClientRect();
      markers.push({
        key: item.key,
        label: markerLabel,
        x: rect.x + rect.width,
        y: rect.y,
        tone: item.tone,
      });
    }
    ui.setMarkers(markers);
    ui.setList([...groups.values()], listOpen);
  }
}
