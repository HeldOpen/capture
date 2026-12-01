import { sanitizeUrl } from '../../shared/network';
import { accessibleName, computeRole } from './a11y';
import { domContext, visibleText } from './dom';
import { buildSelector } from './selector';
import type { PinDraft } from './types';

const MAX_SOURCE = 300;
const MAX_TITLE = 300;

/** A pin's clientId / a review's clientRef: [A-Za-z0-9_-]{1,64}, as the server requires. */
export function newClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** origin + path; a #/route only when the host opted in. Never a query. */
export function pageUrl(location: Location, keepHashRoute: boolean): string {
  const base = sanitizeUrl(location.href, location.href);
  if (!keepHashRoute || !location.hash.startsWith('#/')) {
    return base;
  }
  return base + (location.hash.split('?')[0] ?? '');
}

export function colorScheme(): 'light' | 'dark' {
  const root = document.documentElement;
  if (root.classList.contains('dark') || root.dataset.theme === 'dark') {
    return 'dark';
  }
  if (root.dataset.theme === 'light' || root.classList.contains('light')) {
    return 'light';
  }
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

/** Everything the agent needs, captured at pin time: SPA state moves on. */
export function capturePin(
  element: Element,
  context: { keepHashRoute: boolean; startedAt: number; now: number },
): PinDraft {
  const rect = element.getBoundingClientRect();
  const { selector, fallbacks } = buildSelector(element);
  return {
    clientId: newClientId(),
    kind: 'element',
    comment: '',
    anchor: {
      selector,
      fallbacks,
      role: computeRole(element),
      name: accessibleName(element),
      text: visibleText(element, 500),
      bbox: {
        x: rect.x,
        y: rect.y,
        w: rect.width,
        h: rect.height,
        scrollX: window.scrollX,
        scrollY: window.scrollY,
        dpr: window.devicePixelRatio || 1,
      },
      dom: domContext(element),
      source:
        element.closest('[data-ho-source]')?.getAttribute('data-ho-source')?.slice(0, MAX_SOURCE) ??
        '',
    },
    pageUrl: pageUrl(location, context.keepHashRoute),
    pageTitle: document.title.slice(0, MAX_TITLE),
    viewport: {
      w: Math.round(window.innerWidth),
      h: Math.round(window.innerHeight),
    },
    colorScheme: colorScheme(),
    atMs: Math.max(0, Math.round(context.now - context.startedAt)),
  };
}
