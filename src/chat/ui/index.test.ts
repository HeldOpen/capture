import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatFieldMode } from '../api/gen/heldopen/v1/chat_pb';
import { type ChatState, initialChat, type Line } from '../session/state';
import { type ChatFields, type ChatHandlers, type ChatNotice, ChatUi } from './index';

const handlers = {
  onStart: vi.fn(),
  onSend: vi.fn(),
  onLeaveMessage: vi.fn(),
  onEmail: vi.fn(),
  onEnd: vi.fn(),
  onNewChat: vi.fn(),
  onRetry: vi.fn(),
  onClose: vi.fn(),
} satisfies ChatHandlers;
const optional: ChatFields = {
  nameMode: ChatFieldMode.OPTIONAL,
  emailMode: ChatFieldMode.OPTIONAL,
  prefill: { name: '', email: '' },
};
const quiet: ChatNotice = { busy: false, askEmail: false };
const line = (seq: number, body: string, from: Line['from'] = 'agent'): Line => ({
  seq: BigInt(seq),
  body,
  from,
  name: from === 'agent' ? 'Ada' : '',
  at: new Date(0),
});

let ui: ChatUi;
const $ = <T extends HTMLElement = HTMLElement>(role: string) =>
  ui.host.shadowRoot!.querySelector<T>(`[data-role=${role}]`)!;
const field = (name: string) => $<HTMLInputElement>(`${name}-field`);
const shown = (element: Element) => !element.closest('[hidden]');
const render = (state: Partial<ChatState>, form = optional, notice = quiet) =>
  ui.render({ ...initialChat, ...state }, form, notice);
const press = (target: Element, key: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    composed: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
};

beforeEach(() => {
  vi.clearAllMocks();
  handlers.onClose.mockImplementation(() => ui.setOpen(false));
  ui = new ChatUi({ position: 'bottom-left', bottomOffset: 16, lang: 'en' }, handlers);
  ui.setOpen(true);
});
afterEach(() => {
  ui.destroy();
  document.body.replaceChildren();
});

describe('messages', () => {
  it('shows markup as text', () => {
    render({ view: 'live', lines: [line(1, '<img src=x onerror=1>')] });
    expect($('log').textContent).toContain('<img src=x onerror=1>');
    expect(ui.host.shadowRoot!.querySelector('img')).toBeNull();
  });

  it('announces only new lines', () => {
    const log = () => $('log');
    render({ view: 'live', lines: [line(2, 'second')] });
    expect(log().getAttribute('role')).toBe('log');
    expect(log().getAttribute('aria-live')).toBe('polite');
    const kept = log().firstElementChild;
    render({ view: 'live', lines: [line(1, 'first'), line(2, 'second'), line(3, 'third')] });
    expect(log().children[1]).toBe(kept);
    expect([...log().children].map((node) => node.textContent)).toEqual([
      expect.stringContaining('first'),
      expect.stringContaining('second'),
      expect.stringContaining('third'),
    ]);
  });

  it('says who is typing outside the log', () => {
    render({ view: 'live', agentName: 'Ada', agentTyping: true });
    expect($('typing').getAttribute('role')).toBe('status');
    expect($('typing').textContent).toBe('Ada is typing…');
    expect($('log').contains($('typing'))).toBe(false);
  });
});

describe('bubbles', () => {
  const at = (minutes: number, from: Line['from'], seq: number): Line => ({
    ...line(seq, 'hi', from),
    at: new Date(minutes * 60_000),
  });
  const marks = (name: string) => [...$('log').children].map((node) => node.hasAttribute(name));

  it('groups one sender until the other answers or a pause, and times each pause', () => {
    const lines = [at(0, 'agent', 1), at(1, 'agent', 2), at(2, 'visitor', 3), at(9, 'visitor', 4)];
    render({ view: 'live', lines });
    expect(marks('data-first')).toEqual([true, false, true, true]);
    expect(marks('data-last')).toEqual([false, true, true, true]);
    expect(marks('data-time')).toEqual([true, false, false, true]);
  });

  it('moves the tail to the newest bubble of a group', () => {
    render({ view: 'live', lines: [at(0, 'agent', 1)] });
    render({ view: 'live', lines: [at(0, 'agent', 1), at(1, 'agent', 2)] });
    expect(marks('data-last')).toEqual([false, true]);
  });
});

describe('composer', () => {
  const type = (text: string) => {
    const composer = $<HTMLTextAreaElement>('composer');
    composer.value = text;
    return composer;
  };

  it('sends on Enter and keeps Shift+Enter for a new line', () => {
    render({ view: 'live' });
    const composer = type('  hello ');
    expect(press(composer, 'Enter', { shiftKey: true }).defaultPrevented).toBe(false);
    expect(handlers.onSend).not.toHaveBeenCalled();
    press(composer, 'Enter');
    expect(handlers.onSend).toHaveBeenCalledWith('hello');
    expect(composer.value).toBe('');
    expect(composer.maxLength).toBe(4000);
  });

  it('does not send while an input method is composing', () => {
    render({ view: 'live' });
    const composer = type('にほん');
    press(composer, 'Enter', { isComposing: true });
    press(composer, 'Enter', { keyCode: 229 });
    expect(handlers.onSend).not.toHaveBeenCalled();
  });

  it('is one line until the text needs more, and again after sending', () => {
    render({ view: 'live' });
    const composer = $<HTMLTextAreaElement>('composer');
    Object.defineProperty(composer, 'scrollHeight', { get: () => 66 });
    expect(composer.rows).toBe(1);
    type('two\nlines').dispatchEvent(new Event('input'));
    expect(composer.style.height).toBe('66px');
    press(composer, 'Enter');
    expect(composer.style.height).toBe('');
  });

  it('keeps a draft across renders and reopening', () => {
    render({ view: 'live' });
    type('draft');
    render({ view: 'reconnecting' });
    ui.setOpen(false);
    ui.setOpen(true);
    expect($<HTMLTextAreaElement>('composer').value).toBe('draft');
  });
});

describe('visitor form', () => {
  const submit = () => $<HTMLButtonElement>('submit').click();

  it('leaves out fields the site turned off', () => {
    render({ view: 'prechat' }, { ...optional, nameMode: ChatFieldMode.OFF });
    expect(shown(field('name'))).toBe(false);
    expect(shown(field('email'))).toBe(true);
    field('message').value = 'help';
    submit();
    expect(handlers.onStart).toHaveBeenCalledWith({ name: '', email: '', message: 'help' });
  });

  it('keeps the form and ties an error to a missing required field', () => {
    render({ view: 'prechat' }, { ...optional, emailMode: ChatFieldMode.REQUIRED });
    field('message').value = 'help';
    submit();
    expect(handlers.onStart).not.toHaveBeenCalled();
    const email = field('email');
    expect(email.getAttribute('aria-invalid')).toBe('true');
    const error = ui.host.shadowRoot!.getElementById(email.getAttribute('aria-describedby')!)!;
    expect(error.textContent).toBe('Enter a valid email address.');
    expect(ui.host.shadowRoot!.activeElement).toBe(email);
  });

  it('always needs an email to leave a message', () => {
    render({ view: 'offline' }, { ...optional, emailMode: ChatFieldMode.OFF });
    expect(shown(field('email'))).toBe(true);
    field('message').value = 'help';
    submit();
    expect(handlers.onLeaveMessage).not.toHaveBeenCalled();
    field('email').value = 'a@b.co';
    submit();
    expect(handlers.onLeaveMessage).toHaveBeenCalledWith({
      name: '',
      email: 'a@b.co',
      message: 'help',
    });
  });

  it('keeps what was typed when agents go away', () => {
    render({ view: 'prechat' });
    field('message').value = 'help';
    render({ view: 'offline' });
    expect(field('message').value).toBe('help');
  });

  it('fills in what the page already knows and cannot be submitted twice', () => {
    const form = { ...optional, prefill: { name: 'Sam', email: 's@b.co' } };
    render({ view: 'prechat' }, form);
    expect(field('name').value).toBe('Sam');
    expect(field('email').type).toBe('email');
    render({ view: 'prechat' }, form, { ...quiet, pending: true });
    expect($<HTMLButtonElement>('submit').disabled).toBe(true);
  });

  it('confirms a left message', () => {
    render({ view: 'offline' }, optional, { ...quiet, sent: true });
    expect(shown(field('message'))).toBe(false);
    expect($('status').textContent).toContain('Message sent');
  });
});

describe('focus', () => {
  it('is not taken from the page or from the email field when the view changes', () => {
    render({ view: 'waiting' }, optional, { busy: true, askEmail: true });
    field('followup').focus();
    render({ view: 'live' }, optional, { busy: true, askEmail: true });
    expect(ui.host.shadowRoot!.activeElement).toBe(field('followup'));
    const page = document.body.appendChild(document.createElement('input'));
    page.focus();
    render({ view: 'ended' });
    expect(document.activeElement).toBe(page);
  });

  it('follows a control that disappears', () => {
    render({ view: 'prechat' });
    field('message').value = 'help';
    $('submit').click();
    render({ view: 'waiting' });
    expect(ui.host.shadowRoot!.activeElement).toBe($('composer'));
  });
});

describe('panel', () => {
  it('does not close on the Escape that cancels a composition', () => {
    render({ view: 'live' });
    press($('composer'), 'Escape', { isComposing: true });
    expect(handlers.onClose).not.toHaveBeenCalled();
  });

  it('starts the next chat with an empty message', () => {
    render({ view: 'prechat' });
    field('message').value = 'help';
    render({ view: 'waiting' });
    render({ view: 'prechat' });
    expect(field('message').value).toBe('');
  });

  it('keeps a draft the chat could not take', () => {
    handlers.onSend.mockReturnValueOnce(false);
    render({ view: 'live' });
    $<HTMLTextAreaElement>('composer').value = 'hello';
    $('send').click();
    expect($<HTMLTextAreaElement>('composer').value).toBe('hello');
  });

  it('says what was not sent, and says busy when an assigned agent stays silent', () => {
    render({ view: 'live', agentName: 'Ada' }, optional, { busy: true, askEmail: false });
    expect($('status').textContent).toContain('busy');
    const unsent = { clientId: 'c', from: 'visitor' as const, name: '', body: 'x', at: new Date() };
    render({ view: 'ended', lines: [{ ...unsent, sending: true }] });
    render({ view: 'ended', lines: [{ ...unsent, failed: true }] });
    expect($('log').textContent).toContain('Not sent');
  });

  it('offers a new chat after a left message', () => {
    render({ view: 'offline' }, optional, { ...quiet, sent: true });
    expect(shown($('new-chat'))).toBe(true);
  });

  it('asks a waiting visitor for an email', () => {
    render({ view: 'waiting' }, optional, { busy: true, askEmail: true });
    expect($('status').textContent).toContain('busy');
    field('followup').value = 'nope';
    $('followup-send').click();
    expect(handlers.onEmail).not.toHaveBeenCalled();
    field('followup').value = 'a@b.co';
    $('followup-send').click();
    expect(handlers.onEmail).toHaveBeenCalledWith('a@b.co');
  });

  it('renders loading, error with retry, and ended', () => {
    render({ view: 'loading' });
    expect($('status').textContent).toBe('Loading…');
    render({ view: 'error' });
    $('retry').click();
    expect(handlers.onRetry).toHaveBeenCalledOnce();
    render({ view: 'ended', lines: [line(1, 'bye')] });
    expect(shown($('composer'))).toBe(false);
    expect($('log').textContent).toContain('bye');
    $('new-chat').click();
    expect(handlers.onNewChat).toHaveBeenCalledOnce();
  });

  it('closes on Escape and returns focus', () => {
    ui.setOpen(false);
    const opener = document.body.appendChild(document.createElement('button'));
    opener.focus();
    render({ view: 'live' });
    ui.setOpen(true);
    expect(ui.host.shadowRoot!.activeElement).toBe($('composer'));
    press($('composer'), 'Escape');
    expect(handlers.onClose).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(opener);
  });
});

describe('the newest message', () => {
  /** As in a browser: a hidden element cannot be scrolled. */
  const scrollable = () => {
    let top = 0;
    Object.defineProperties($('log'), {
      scrollHeight: { get: () => 500 },
      scrollTop: {
        get: () => top,
        set: (value: number) => {
          top = shown($('log')) ? value : top;
        },
      },
    });
    return () => top;
  };

  it('is in view when the panel opens', () => {
    ui.setOpen(false);
    const top = scrollable();
    render({ view: 'live', lines: [line(1, 'latest')] });
    ui.setOpen(true);
    expect(top()).toBe(500);
  });

  it('is in view when the transcript appears', () => {
    render({ view: 'loading' });
    const top = scrollable();
    render({ view: 'live', lines: [line(1, 'latest')] });
    expect(top()).toBe(500);
  });
});

describe('status announcements', () => {
  it('are written only when they change', async () => {
    const state = { view: 'live', agentTyping: true } as const;
    render(state);
    const written: MutationRecord[] = [];
    const observer = new MutationObserver((records) => written.push(...records));
    for (const role of ['status', 'typing']) {
      observer.observe($(role), { childList: true, characterData: true, subtree: true });
    }
    render(state);
    await Promise.resolve();
    written.push(...observer.takeRecords());
    observer.disconnect();
    expect(written).toEqual([]);
  });
});

describe('ChatUi above a modal dialog', () => {
  it('mounts inside it, since the rest of the page is inert', () => {
    const matches = Element.prototype.matches;
    vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, selector) {
      return selector === ':modal' ? this.localName === 'dialog' : matches.call(this, selector);
    });
    const dialog = document.createElement('dialog');
    dialog.setAttribute('open', '');
    document.body.append(dialog);
    const chat = new ChatUi({ position: 'bottom-left', bottomOffset: 16, lang: 'en' }, handlers);
    expect(chat.host.parentElement).toBe(dialog);
    chat.destroy();
    dialog.remove();
    vi.restoreAllMocks();
  });
});
