import { timestampFromDate } from '@bufbuild/protobuf/wkt';
import { Code, ConnectError } from '@connectrpc/connect';
import { describe, expect, it, vi } from 'vitest';
import { newChat } from './session/storage';
import { frame, message, refusal } from './session/testing';
import {
  $,
  api,
  connectedFor,
  controller,
  heartbeat,
  open,
  push,
  received,
  recreate,
  settle,
  startFromForm,
  store,
  visible,
  useController,
} from './testing';

useController();

const pending = (extra: object = {}) => ({
  ...newChat(),
  start: {
    name: 'Sam',
    email: '',
    message: 'old problem',
    clientMessageId: 'm',
    pageUrl: 'p',
    at: Date.now(),
  },
  ...extra,
});

describe('a start left unanswered by a reload', () => {
  it.each(['CHAT_NAME_REQUIRED', 'CHAT_START_EXPIRED', 'CHAT_MESSAGE_INVALID'])(
    'shows the form with what was typed after %s',
    async (code) => {
      store().write(pending());
      api.startChat.mockRejectedValue(refusal(code));
      await open();
      expect($('submit').textContent).toBe('Start chat');
      expect($<HTMLTextAreaElement>('message-field').value).toBe('old problem');
      expect($<HTMLInputElement>('name-field').value).toBe('Sam');
      expect(store().read()).toBeNull();
    },
  );

  it('is not sent once the server would no longer match it to a chat', async () => {
    store().write(pending());
    vi.advanceTimersByTime(121_000);
    await open();
    expect(api.startChat).not.toHaveBeenCalled();
    expect($<HTMLTextAreaElement>('message-field').value).toBe('old problem');
    expect(store().read()).toBeNull();
  });

  it('offers a retry while the server is unreachable', async () => {
    store().write(pending());
    api.startChat.mockRejectedValue(new ConnectError('down', Code.Unavailable));
    await open();
    expect(visible('retry')).toBe(true);
    expect(store().read()?.start).toBeDefined();
  });
});

describe('a chat that runs into trouble', () => {
  const restartable = () => store().write(pending({ token: 'old' }));
  const refuseTokenOnce = () =>
    api.watch.mockImplementationOnce(async function* () {
      throw refusal('CHAT_SESSION_INVALID', Code.Unauthenticated);
    });

  it('tries again when renewing the token could not reach the server', async () => {
    restartable();
    refuseTokenOnce();
    api.startChat.mockRejectedValueOnce(new ConnectError('down', Code.Unavailable));
    await open();
    expect(visible('retry')).toBe(false);
    expect($('status').textContent).toBe('Reconnecting…');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(api.startChat).toHaveBeenCalledTimes(2);
    expect(api.watch).toHaveBeenCalledTimes(2);
  });

  it('stops everything before offering a retry', async () => {
    restartable();
    refuseTokenOnce();
    api.startChat.mockRejectedValue(refusal('CHAT_NAME_REQUIRED'));
    await open();
    expect(visible('retry')).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('waiting for a first answer', () => {
  it('is timed by this clock, whatever the server’s says', async () => {
    store().write({ ...newChat(), token: 't' });
    await open();
    const anHourAhead = new Date(Date.now() + 3_600_000);
    const first = message(1, 'help', 'visitor');
    first.createdAt = timestampFromDate(anHourAhead);
    push(frame({ event: { case: 'message', value: first } }));
    await connectedFor(120_000);
    expect($('status').textContent).toContain('busy');
  });
});

describe('a chat that ends with replies unread', () => {
  const endUnread = async () => {
    store().write({ ...newChat(), token: 't' });
    controller.resume();
    await settle();
    push(received(1, 'goodbye', 'agent'));
    push(frame({ event: { case: 'ended', value: {} } }));
    await settle();
  };

  it('is still there on the next page, and gone once read', async () => {
    await endUnread();
    recreate();
    await open();
    push(received(1, 'goodbye', 'agent'));
    push(frame({ event: { case: 'ended', value: {} } }));
    await settle();
    expect($('log').textContent).toContain('goodbye');
    expect(store().read()).toBeNull();
  });

  it('is gone once its panel is opened', async () => {
    await endUnread();
    controller.open();
    expect($('log').textContent).toContain('goodbye');
    expect(store().read()).toBeNull();
  });

  it('takes no new message from a form elsewhere', async () => {
    await open();
    store().write({ ...newChat(), token: 't', ended: true });
    await startFromForm('a new question');
    expect(api.startChat).toHaveBeenCalledOnce();
  });
});

describe('ending and correcting', () => {
  const running = async () => {
    store().write({ ...newChat(), token: 't' });
    await open();
    push(heartbeat());
    await settle();
  };
  const click = async (role: string) => {
    $(role).click();
    await settle();
  };

  it('does not clear a chat another tab started while this one was ending', async () => {
    await running();
    let ended = () => {};
    api.endChat.mockImplementation(() => new Promise((resolve) => (ended = () => resolve({}))));
    await click('end');
    store().write({ ...newChat(), token: 'second' });
    ended();
    await settle();
    expect(store().read()?.token).toBe('second');
  });

  it.each(['CHAT_FLAG_OFF', 'CHAT_SESSION_INVALID', 'CHAT_SITE_DISABLED'])(
    'counts %s from ending as ended',
    async (code) => {
      await running();
      api.endChat.mockRejectedValue(refusal(code));
      await click('end');
      expect($('status').textContent).toBe('This chat has ended.');
      expect(store().read()).toBeNull();
    },
  );

  it('ends with the token another tab renewed meanwhile', async () => {
    await running();
    api.endChat.mockImplementationOnce(async () => {
      store().write({ ...store().read()!, token: 'renewed' });
      throw refusal('CHAT_SESSION_INVALID');
    });
    await click('end');
    expect(api.endChat).toHaveBeenCalledTimes(2);
  });

  it('shows a chat another tab already ended as ended', async () => {
    await running();
    store().clear();
    await click('end');
    expect(api.endChat).not.toHaveBeenCalled();
    expect($('status').textContent).toBe('This chat has ended.');
  });

  it('survives the chat being ended elsewhere while ending it', async () => {
    await running();
    api.endChat.mockImplementationOnce(async () => {
      store().clear();
      throw refusal('CHAT_SESSION_INVALID');
    });
    await click('end');
    expect($('status').textContent).toBe('This chat has ended.');
  });

  it('drops the error once ending works', async () => {
    await running();
    api.endChat.mockRejectedValueOnce(new ConnectError('down', Code.Unavailable));
    await click('end');
    expect($('status').textContent).toContain('Something went wrong');
    await click('end');
    expect($('status').textContent).toBe('This chat has ended.');
  });

  it('drops the error when the chat ends by itself', async () => {
    await running();
    api.endChat.mockRejectedValue(new ConnectError('down', Code.Unavailable));
    await click('end');
    push(frame({ event: { case: 'ended', value: {} } }));
    await settle();
    expect($('status').textContent).toBe('This chat has ended.');
  });

  it('says a refused email is invalid, until one is taken', async () => {
    await running();
    push(received(1, 'help', 'visitor'));
    await connectedFor(120_000);
    api.updateVisitor.mockRejectedValueOnce(refusal('CHAT_EMAIL_REQUIRED'));
    $<HTMLInputElement>('followup-field').value = 'a@b.co';
    await click('followup-send');
    expect($('status').textContent).toBe('Enter a valid email address.');
    await click('followup-send');
    expect($('status').textContent).not.toContain('valid email');
  });

  it('says a refused email is invalid when starting', async () => {
    api.startChat.mockRejectedValue(refusal('CHAT_EMAIL_REQUIRED'));
    await open();
    await startFromForm();
    expect($('status').textContent).toBe('Enter a valid email address.');
  });
});
