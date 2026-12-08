import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatFieldMode } from '../api/gen/heldopen/v1/chat_pb';
import { type ChatState, initialChat, type Line } from '../session/state';
import { type ChatForm, type ChatHandlers, type ChatNotice, ChatUi } from './index';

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
const optional: ChatForm = {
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

describe('panel', () => {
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
