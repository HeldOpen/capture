import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pickStrings } from '../strings';
import { ROOT_ATTR } from '../../shared/attrs';
import { BLOCK_ATTR } from '../../shared/attrs';
import { CaptureUi, type UiHandlers } from './index';

const mockHandlers = (): UiHandlers => ({
  onClose: vi.fn(),
  onSubmit: vi.fn(),
  onStartRepro: vi.fn(),
  onStopRepro: vi.fn(),
});
const query = (ui: CaptureUi, selector: string) =>
  ui.host.shadowRoot!.querySelector(selector) as HTMLElement | null;

describe('CaptureUi', () => {
  let ui: CaptureUi;
  let handlers: UiHandlers;
  beforeEach(() => {
    handlers = mockHandlers();
    ui = new CaptureUi({ position: 'bottom-left', strings: pickStrings('en') }, handlers);
  });
  afterEach(() => ui?.unmount());

  it('mounts one shadow host that the recorder blocks and the screenshot skips', () => {
    ui.mount();
    ui.mount(); // idempotent
    expect(document.querySelectorAll(`[${ROOT_ATTR}]`)).toHaveLength(1);
    expect(ui.host.hasAttribute(BLOCK_ATTR)).toBe(true);
    expect(ui.host.shadowRoot).not.toBeNull();
  });

  it('requires a note unless a reproduction was recorded', () => {
    ui.mount();
    ui.setView('form');
    query(ui, '[data-role=submit]')!.click();
    expect(handlers.onSubmit).not.toHaveBeenCalled();

    ui.setView('form', { hasRepro: true });
    query(ui, '[data-role=submit]')!.click();
    expect(handlers.onSubmit).toHaveBeenCalledWith('', true);
  });

  it('submits the note and the include-buffer choice', () => {
    ui.mount();
    ui.setView('form');
    (query(ui, '[data-role=note]') as HTMLTextAreaElement).value = '  Save does nothing  ';
    (query(ui, '[data-role=include]') as HTMLInputElement).checked = false;
    query(ui, '[data-role=submit]')!.click();
    expect(handlers.onSubmit).toHaveBeenCalledWith('Save does nothing', false);
  });

  it('keeps the typed note across a reproduction', () => {
    ui.mount();
    ui.setView('form');
    (query(ui, '[data-role=note]') as HTMLTextAreaElement).value = 'draft';
    ui.setView('recording', { elapsedMs: 61000 });
    expect(query(ui, '[data-role=pill]')!.textContent).toContain('1:01');
    ui.setView('form', { hasRepro: true });
    expect((query(ui, '[data-role=note]') as HTMLTextAreaElement).value).toBe('draft');
  });

  it('shows an error with a retry that resubmits', () => {
    ui.mount();
    ui.setView('form');
    (query(ui, '[data-role=note]') as HTMLTextAreaElement).value = 'x';
    ui.setView('error', { message: 'rate limited' });
    expect(query(ui, '[data-role=status]')!.textContent).toContain('rate limited');
    query(ui, '[data-role=submit]')!.click();
    expect(handlers.onSubmit).toHaveBeenCalledWith('x', true);
  });

  it('caps the note at the length the server accepts', () => {
    ui.mount();
    expect((query(ui, '[data-role=note]') as HTMLTextAreaElement).maxLength).toBe(10000);
  });

  it('keeps the note when a submit fails, and locks the form while sending', () => {
    ui.mount();
    ui.setView('form');
    const note = query(ui, '[data-role=note]') as HTMLTextAreaElement;
    note.value = 'keep me';
    ui.setView('submitting');
    expect(note.disabled).toBe(true);
    expect((query(ui, '[data-role=submit]') as HTMLButtonElement).disabled).toBe(true);
    expect((query(ui, '[data-role=cancel]') as HTMLButtonElement).disabled).toBe(true);
    // Ctrl+Enter while sending must not submit twice.
    note.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        ctrlKey: true,
        bubbles: true,
      }),
    );
    expect(handlers.onSubmit).not.toHaveBeenCalled();
    ui.setView('error');
    expect(note.disabled).toBe(false);
    expect(note.value).toBe('keep me');
  });

  it('closes on Escape but not while sending', () => {
    ui.mount();
    ui.setView('form');
    const pressEscape = () =>
      query(ui, '[data-role=note]')!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    pressEscape();
    expect(handlers.onClose).toHaveBeenCalledOnce();
    ui.setView('submitting');
    pressEscape();
    expect(handlers.onClose).toHaveBeenCalledOnce();
  });

  it("keeps typing out of the host page's key handlers", () => {
    ui.mount();
    ui.setView('form');
    const hostKeyHandler = vi.fn();
    document.addEventListener('keydown', hostKeyHandler);
    query(ui, '[data-role=note]')!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'j', bubbles: true, composed: true }),
    );
    document.removeEventListener('keydown', hostKeyHandler);
    expect(hostKeyHandler).not.toHaveBeenCalled();
  });

  it('shows exactly one view at a time and announces status politely (errors assertively)', () => {
    ui.mount();
    const shown = () => ['panel', 'pill'].filter((r) => !query(ui, `[data-role=${r}]`)!.hidden);
    expect(shown()).toEqual([]);
    ui.setView('form');
    expect(shown()).toEqual(['panel']);
    ui.setView('recording');
    expect(shown()).toEqual(['pill']);
    ui.setView('error');
    expect(shown()).toEqual(['panel']);
    expect(query(ui, '[data-role=status]')!.getAttribute('aria-live')).toBe('assertive');
    ui.setView('sent');
    expect(query(ui, '[data-role=status]')!.getAttribute('aria-live')).toBe('polite');
    ui.setView('closed');
    expect(shown()).toEqual([]);
  });

  it('shows a custom message on the sent view when given one', () => {
    ui.mount();
    ui.setView('sent', { message: 'Sent without the recording.' });
    expect(query(ui, '[data-role=status]')!.textContent).toBe('Sent without the recording.');
    ui.setView('sent');
    expect(query(ui, '[data-role=status]')!.textContent).toBe('Sent. Thank you.');
  });

  it('the failed view is terminal: message shown, send and record disabled, cancel still works', () => {
    ui.mount();
    ui.setView('form');
    ui.setView('failed', { message: 'Rejected.' });
    expect(query(ui, '[data-role=panel]')!.hidden).toBe(false);
    expect(query(ui, '[data-role=status]')!.textContent).toBe('Rejected.');
    expect(query(ui, '[data-role=status]')!.getAttribute('data-tone')).toBe('error');
    expect((query(ui, '[data-role=submit]') as HTMLButtonElement).disabled).toBe(true);
    expect((query(ui, '[data-role=record]') as HTMLButtonElement).disabled).toBe(true);
    expect((query(ui, '[data-role=cancel]') as HTMLButtonElement).disabled).toBe(false);
    // The keyboard shortcut must not bypass the disabled Send button.
    (query(ui, '[data-role=note]') as HTMLTextAreaElement).value = 'a note';
    for (const mod of [{ ctrlKey: true }, { metaKey: true }]) {
      query(ui, '[data-role=note]')!.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          bubbles: true,
          composed: true,
          ...mod,
        }),
      );
    }
    expect(handlers.onSubmit).not.toHaveBeenCalled();
  });

  it('moves focus into the form and returns it to the control that opened it', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    ui.mount();
    opener.focus();
    ui.setView('form');
    expect(ui.host.shadowRoot!.activeElement).toBe(query(ui, '[data-role=note]'));
    ui.setView('recording');
    expect(ui.host.shadowRoot!.activeElement).toBe(query(ui, '[data-role=stop]'));
    ui.setView('form');
    ui.setView('closed');
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('places the host with inline styles so host-page CSS cannot move it', () => {
    ui = new CaptureUi({ position: 'bottom-right', strings: pickStrings('en') }, handlers);
    expect(ui.host.style.position).toBe('fixed');
    expect(ui.host.style.right).toBe('16px');
    expect(ui.host.style.left).toBe('');
  });

  it('unmounts cleanly, ignores views while unmounted, and can mount again', () => {
    ui.mount();
    ui.setView('form');
    ui.unmount();
    expect(document.querySelectorAll(`[${ROOT_ATTR}]`)).toHaveLength(0);
    expect(() => ui.setView('form')).not.toThrow();
    expect(document.querySelectorAll(`[${ROOT_ATTR}]`)).toHaveLength(0);
    ui.mount();
    expect(document.querySelectorAll(`[${ROOT_ATTR}]`)).toHaveLength(1);
    expect(query(ui, '[data-role=panel]')!.hidden).toBe(true);
  });
});
