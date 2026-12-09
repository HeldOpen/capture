import { Code, ConnectError } from '@connectrpc/connect';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatFieldMode } from './api/gen/heldopen/v1/chat_pb';
import { chatStorage, newChat } from './session/storage';
import { message, refusal } from './session/testing';
import {
  $,
  api,
  config,
  connectedFor,
  controller,
  heartbeat,
  onClose,
  onUnread,
  open,
  push,
  received,
  recreate,
  settle,
  startFromForm,
  store,
  streamSignal,
  visible,
  useController,
} from './testing';

useController();

describe('opening', () => {
  it.each([{ enabled: false }, { available: false }])(
    'offers to leave a message: %o',
    async (c) => {
      api.getChatConfig.mockResolvedValue({ ...config, ...c });
      await open();
      expect($('submit').textContent).toBe('Send message');
    },
  );

  it('shows an error with a retry when the configuration cannot be read', async () => {
    api.getChatConfig.mockRejectedValueOnce(new ConnectError('down', Code.Unavailable));
    await open();
    expect(visible('retry')).toBe(true);
    $('retry').click();
    await settle();
    expect($('submit').textContent).toBe('Start chat');
  });

  it.each(['CHAT_NO_AGENT', 'CHAT_FLAG_OFF', 'CHAT_SITE_DISABLED'])(
    'switches to the message form on %s, keeping the text',
    async (code) => {
      api.startChat.mockRejectedValue(refusal(code));
      await open();
      await startFromForm('my problem');
      expect($('submit').textContent).toBe('Send message');
      expect($<HTMLTextAreaElement>('message-field').value).toBe('my problem');
      expect(store().read()).toBeNull();
    },
  );

  it('retries a failed start with the same ids', async () => {
    api.startChat.mockRejectedValueOnce(new ConnectError('down', Code.Unavailable));
    await open();
    await startFromForm();
    expect($('status').textContent).toContain('Something went wrong');
    $('submit').click();
    await settle();
    expect(api.startChat.mock.calls[1]).toEqual(api.startChat.mock.calls[0]);
  });
});

describe('a running chat', () => {
  const start = async () => {
    await open();
    await startFromForm();
    push(heartbeat());
    await settle();
  };

  it('follows the stream and reports presence once connected', async () => {
    await start();
    expect(store().read()).toMatchObject({ token: 't' });
    expect(store().read()?.start).toBeUndefined();
    expect(api.reportActivity).toHaveBeenCalledOnce();
    push(received(2, 'hello', 'agent'));
    await settle();
    expect($('log').textContent).toContain('hello');
    expect(api.ackMessages).toHaveBeenLastCalledWith({ seq: 2n });
  });

  it('says agents are busy after two minutes and asks for the missing email', async () => {
    await start();
    await connectedFor(119_000);
    expect(visible('followup')).toBe(false);
    await connectedFor(1_000);
    expect($('status').textContent).toContain('busy');
    $<HTMLInputElement>('followup-field').value = 'a@b.co';
    $('followup-send').click();
    await settle();
    expect(api.updateVisitor).toHaveBeenCalledWith({ email: 'a@b.co' });
    expect(visible('followup')).toBe(false);
  });

  it('does not ask for an email the site turned off', async () => {
    api.getChatConfig.mockResolvedValue({ ...config, emailMode: ChatFieldMode.OFF });
    await start();
    await connectedFor(120_000);
    expect($('status').textContent).toContain('busy');
    expect(visible('followup')).toBe(false);
  });

  it('sends a message through the outbox, retrying until it goes', async () => {
    await start();
    api.sendMessage.mockRejectedValueOnce(new ConnectError('down', Code.Unavailable));
    api.sendMessage.mockImplementation(async ({ clientMessageId, body }) => ({
      message: message(2, body, 'visitor', clientMessageId),
    }));
    $<HTMLTextAreaElement>('composer').value = 'more';
    $('send').click();
    await settle();
    expect(store().read()?.outbox).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(store().read()?.outbox).toHaveLength(0);
    expect($('log').textContent).toContain('more');
  });

  it('marks replies that arrive while closed as unread, once', async () => {
    await start();
    controller.close();
    push(received(2, 'hello', 'agent'));
    await settle();
    expect(onUnread).toHaveBeenLastCalledWith(true);
    controller.open();
    expect(onUnread).toHaveBeenLastCalledWith(false);

    onUnread.mockClear();
    recreate();
    controller.resume();
    await settle();
    push(received(2, 'hello', 'agent'));
    await settle();
    expect(onUnread).not.toHaveBeenCalledWith(true);
  });

  it('tells the server who the visitor is when they identify', async () => {
    await start();
    controller.identify({ email: 'a@b.co', name: 'Ann' });
    expect(api.updateVisitor).toHaveBeenCalledWith({ email: 'a@b.co', name: 'Ann' });
  });

  it('ends on request and starts over', async () => {
    await start();
    $('end').click();
    await settle();
    expect(api.endChat).toHaveBeenCalledOnce();
    expect($('status').textContent).toBe('This chat has ended.');
    expect(store().read()).toBeNull();
    expect(streamSignal.aborted).toBe(true);
    $('new-chat').click();
    await settle();
    expect($('submit').textContent).toBe('Start chat');
    expect($('log').textContent).toBe('');
  });

  it('picks up another tab’s token when its own is refused', async () => {
    store().write({ ...newChat(), token: 'old' });
    api.watch.mockImplementationOnce(async function* () {
      store().write({ ...newChat(), token: 'new' });
      throw refusal('CHAT_SESSION_INVALID', Code.Unauthenticated);
    });
    await open();
    expect(api.watch).toHaveBeenCalledTimes(2);
    expect(api.startChat).not.toHaveBeenCalled();
  });

  it('leaves nothing running once destroyed', async () => {
    await start();
    controller.destroy();
    await settle();
    expect(streamSignal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    expect(document.querySelector('[data-ho-capture-root]')).toBeNull();
  });

  it('reports a close request to the widget', async () => {
    await open();
    $('close').click();
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe('late identification', () => {
  it('shows the stored chat in place of the form', async () => {
    chatStorage('site', () => 'a@b.co').write({ ...newChat(), token: 't' });
    await open();
    expect($('submit').textContent).toBe('Start chat');
    controller.identify({ email: 'a@b.co' });
    push(received(1, 'earlier', 'agent'));
    await settle();
    expect(visible('log')).toBe(true);
    expect(visible('submit')).toBe(false);
  });

  it('reaches the agent even when it happened before the chat was running', async () => {
    store().write({ ...newChat(), token: 't' });
    recreate({ email: 'a@b.co' });
    controller.resume();
    await settle();
    expect(api.updateVisitor).toHaveBeenCalledWith({ email: 'a@b.co' });
    recreate({ email: 'a@b.co' });
    controller.resume();
    await settle();
    expect(api.updateVisitor).toHaveBeenCalledOnce();
  });
});

describe('leaving a message', () => {
  it('cannot be sent twice by reopening, and keeps its confirmation', async () => {
    api.getChatConfig.mockResolvedValue({ ...config, available: false });
    let answer = (_: Response) => {};
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))),
    );
    await open();
    $<HTMLInputElement>('email-field').value = 'a@b.co';
    await startFromForm();
    controller.close();
    controller.open();
    await settle();
    expect($<HTMLButtonElement>('submit').disabled).toBe(true);
    answer(new Response('{}', { status: 201 }));
    await settle();
    controller.close();
    controller.open();
    await settle();
    expect($('status').textContent).toContain('Message sent');
    vi.unstubAllGlobals();
  });
});

describe('the page address', () => {
  afterEach(() => {
    history.replaceState(null, '', '/');
  });

  it('is sent and stored without its query or fragment', async () => {
    history.replaceState(null, '', '/account?reset=secret#token');
    api.startChat.mockRejectedValue(new ConnectError('down', Code.Unavailable));
    await open();
    await startFromForm();
    const page = `${location.origin}/account`;
    expect(api.startChat.mock.calls[0]![0].pageUrl).toBe(page);
    expect(store().read()?.start?.pageUrl).toBe(page);
  });
});
