import { afterEach, describe, expect, it, vi } from 'vitest';
import { BLOCK_ATTR, ROOT_ATTR } from '../../shared/attrs';
import type { WidgetPosition } from '../../types';
import { annotationStrings } from '../pins/strings';
import { AnnotationUi, type AnnotationUiHandlers } from './index';

const mountUi = (position: WidgetPosition = 'bottom-left'): AnnotationUiHandlers => {
  const callbacks: AnnotationUiHandlers = {
    onPick: vi.fn(),
    onSend: vi.fn(),
    onToggleList: vi.fn(),
    onExit: vi.fn(),
    onEndReview: vi.fn(),
    onEscape: vi.fn(),
    onSave: vi.fn(),
    onDelete: vi.fn(),
    onCancel: vi.fn(),
    onMarker: vi.fn(),
    onNavigate: vi.fn(),
  };
  ui = new AnnotationUi({ position, strings: annotationStrings('en') }, callbacks);
  ui.mount();
  return callbacks;
};
const inToolbar = (ui: AnnotationUi, selector: string) =>
  ui.toolbarHost.shadowRoot!.querySelector(selector) as HTMLElement;
const inOverlay = (ui: AnnotationUi, selector: string) =>
  ui.overlayHost.shadowRoot!.querySelector(selector) as HTMLElement;
let ui: AnnotationUi;
afterEach(() => ui?.unmount());

describe('AnnotationUi', () => {
  it('mounts two hosts that recording, screenshots and picking all skip', () => {
    mountUi();
    for (const host of [ui.toolbarHost, ui.overlayHost]) {
      expect(host.isConnected).toBe(true);
      expect(host.hasAttribute(ROOT_ATTR) && host.hasAttribute(BLOCK_ATTR)).toBe(true);
    }
    expect(ui.isOwn(inToolbar(ui, '[data-role=pick]'))).toBe(true);
    expect(ui.isOwn(document.body)).toBe(false);
    ui.unmount();
    expect(ui.toolbarHost.isConnected || ui.overlayHost.isConnected).toBe(false);
  });

  it('stays detached while suspended, even as the page changes, and returns on resume', async () => {
    mountUi();
    ui.suspend();
    document.body.append(document.createElement('div'));
    await new Promise((resolve) => setTimeout(resolve));
    expect(ui.toolbarHost.isConnected || ui.overlayHost.isConnected).toBe(false);

    ui.resume();
    expect(ui.toolbarHost.isConnected && ui.overlayHost.isConnected).toBe(true);
  });

  it('Send shows the count and is disabled with nothing queued or while sending', () => {
    const callbacks = mountUi('bottom-right');
    const send = inToolbar(ui, '[data-role=send]') as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    ui.setCounts(2, false);
    expect(send.textContent).toBe('Send (2)');
    send.click();
    expect(callbacks.onSend).toHaveBeenCalled();
    ui.setCounts(2, true);
    expect(send.disabled).toBe(true);
  });

  it('errors are announced assertively and styled as errors', () => {
    mountUi();
    ui.setStatus('nope', 'error');
    const status = inToolbar(ui, '[data-role=status]');
    expect(status.getAttribute('aria-live')).toBe('assertive');
    expect(status.getAttribute('data-tone')).toBe('error');
    ui.setStatus('fine', 'info');
    expect(status.hasAttribute('data-tone')).toBe(false);
  });

  it('the popover saves trimmed text, refuses empty, and keeps keys from reaching the host page', () => {
    const callbacks = mountUi();
    const onDocumentKey = vi.fn();
    document.addEventListener('keydown', onDocumentKey);
    ui.openPopover({
      key: 'c1',
      rect: { x: 10, y: 10, w: 50, h: 20 },
      comment: '',
      editable: true,
      deletable: false,
    });
    expect(ui.popoverOpen).toBe(true);
    const commentField = document.querySelector('textarea[slot=comment]') as HTMLTextAreaElement;
    commentField.value = '   ';
    inOverlay(ui, '[data-role=save]').click();
    expect(callbacks.onSave).not.toHaveBeenCalled();
    commentField.value = '  too tight  ';
    commentField.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        ctrlKey: true,
        bubbles: true,
        composed: true,
      }),
    );
    expect(callbacks.onSave).toHaveBeenCalledWith('c1', 'too tight');
    commentField.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'p', bubbles: true, composed: true }),
    );
    expect(onDocumentKey).not.toHaveBeenCalled();
    document.removeEventListener('keydown', onDocumentKey);
    ui.closePopover();
    expect(ui.popoverOpen).toBe(false);
  });

  it("the comment field is a real light-DOM textarea, so a host's window-level hotkeys see a text field", () => {
    mountUi();
    const seen: string[] = [];
    // Registered before the widget could: a host app's capture-phase hotkeys (j/k) skip text fields by target.
    const onHostKey = (event: KeyboardEvent) => seen.push((event.target as HTMLElement).localName);
    window.addEventListener('keydown', onHostKey, true);
    ui.openPopover({
      key: 'c1',
      rect: { x: 10, y: 10, w: 50, h: 20 },
      comment: '',
      editable: true,
      deletable: false,
    });
    const commentField = document.querySelector('textarea[slot=comment]') as HTMLTextAreaElement;
    commentField.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'k', bubbles: true, composed: true }),
    );
    window.removeEventListener('keydown', onHostKey, true);
    expect(seen).toEqual(['textarea']);
    ui.closePopover();
    expect(document.querySelector('textarea[slot=comment]')).toBeNull();
  });

  it('a marker next to the screen edge is pulled fully inside the viewport', () => {
    mountUi();
    const viewportWidth = 800; // jsdom has no layout: give the viewport a width
    Object.defineProperty(document.documentElement, 'clientWidth', {
      value: viewportWidth,
      configurable: true,
    });
    ui.setMarkers([
      { key: 'a', label: '1', x: viewportWidth + 6, y: -3, tone: 'queued' },
      { key: 'b', label: '2', x: 2, y: window.innerHeight + 9, tone: 'queued' },
      { key: 'c', label: '3', x: viewportWidth + 900, y: 50, tone: 'queued' },
    ]);
    const [a, b, c] = Array.from(
      ui.overlayHost.shadowRoot!.querySelectorAll('.marker'),
    ) as HTMLElement[];
    expect(parseFloat(a.style.left)).toBeLessThanOrEqual(viewportWidth - 12);
    expect(parseFloat(a.style.top)).toBeGreaterThanOrEqual(12);
    expect(parseFloat(b.style.left)).toBeGreaterThanOrEqual(12);
    expect(parseFloat(b.style.top)).toBeLessThanOrEqual(window.innerHeight - 12);
    expect(parseFloat(c.style.left)).toBe(viewportWidth + 900); // far off screen: left alone
    delete (document.documentElement as { clientWidth?: number }).clientWidth;
  });

  it('markers are buttons that report their key; the list renders statuses and other-page links', () => {
    const callbacks = mountUi();
    ui.setMarkers([{ key: 'c1', label: '1', x: 5, y: 5, tone: 'resolved' }]);
    const marker = inOverlay(ui, '[data-role=marker]') as HTMLButtonElement;
    expect(marker.getAttribute('aria-label')).toBe('Pin 1');
    marker.click();
    expect(callbacks.onMarker).toHaveBeenCalledWith('c1');
    ui.setList(
      [
        {
          page: '/settings',
          items: [
            {
              key: 'c1',
              number: '#1',
              comment: 'Too tight',
              status: 'Resolved: padding fixed',
              tone: 'resolved',
            },
            {
              key: 'c2',
              number: '•',
              comment: 'Typo',
              status: 'Queued',
              tone: 'queued',
              other: { path: '/other', url: 'http://h/other' },
            },
          ],
        },
      ],
      true,
    );
    expect(inToolbar(ui, '[data-role=list]').textContent).toContain('Resolved: padding fixed');
    expect(inToolbar(ui, '[data-role=toggle-list]').getAttribute('aria-expanded')).toBe('true');
    (inToolbar(ui, '[data-role=goto]') as HTMLButtonElement).click();
    expect(callbacks.onNavigate).toHaveBeenCalledWith('http://h/other');
  });

  it('toolbar shortcuts: P picks, L toggles the list, Esc escapes', () => {
    const callbacks = mountUi();
    const pick = inToolbar(ui, '[data-role=pick]');
    for (const key of ['p', 'l', 'Escape']) {
      pick.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, composed: true }));
    }
    expect(callbacks.onPick).toHaveBeenCalledTimes(1);
    expect(callbacks.onToggleList).toHaveBeenCalledTimes(1);
    expect(callbacks.onEscape).toHaveBeenCalledTimes(1);
  });
});
