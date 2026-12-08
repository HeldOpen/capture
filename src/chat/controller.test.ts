import { timestampFromDate } from '@bufbuild/protobuf/wkt';
import { Code, ConnectError } from '@connectrpc/connect';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createChatController } from './controller';
import { ChatFieldMode } from './api/gen/heldopen/v1/chat_pb';
import { chatStorage, newChat } from './session/storage';
import { stubTabLocks } from './session/tabs/testing';
import { frame, message, refusal } from './session/testing';

const api = vi.hoisted(() => ({
  getChatConfig: vi.fn(),
  startChat: vi.fn(),
  sendMessage: vi.fn(),
  updateVisitor: vi.fn(),
  watch: vi.fn(),
  reportActivity: vi.fn(),
  ackMessages: vi.fn(),
  endChat: vi.fn(),
}));
let tokenInUse: () => string | undefined;
vi.mock('./api/client', () => ({
  createChatClient: (_base: string, _key: string, token: typeof tokenInUse) => {
    tokenInUse = token;
    return api;
  },
}));

type Event = ReturnType<typeof frame>;
/** The live stream, fed by the test. */
let push: (event: Event) => void;
let streamSignal: AbortSignal;
async function* stream(_request: unknown, { signal }: { signal: AbortSignal }) {
  streamSignal = signal;
  const queue: Event[] = [];
  let wake = () => {};
  push = (event) => {
    queue.push(event);
    wake();
  };
  signal.addEventListener('abort', () => wake());
  while (!signal.aborted) {
    const event = queue.shift();
    if (event) {
      yield { event };
    } else {
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
  }
}
const heartbeat = () => frame({ event: { case: 'heartbeat', value: {} } });
const received = (seq: number, body: string, author: 'visitor' | 'agent') =>
  frame({ event: { case: 'message', value: message(seq, body, author) } });

const config = {
  enabled: true,
  available: true,
  nameMode: ChatFieldMode.OPTIONAL,
  emailMode: ChatFieldMode.OPTIONAL,
};
const onUnread = vi.fn();
const onClose = vi.fn();
let controller: ReturnType<typeof createChatController>;
const create = (user?: { email: string }) =>
  createChatController({
    baseUrl: 'https://h.example',
    siteKey: 'site',
    position: 'bottom-left',
    bottomOffset: 16,
    lang: 'en',
    user,
    hostContext: () => ({}),
    onUnread,
    onClose,
  });
const settle = () => vi.advanceTimersByTimeAsync(0);
/** Lets time pass on a healthy stream. */
const connectedFor = async (ms: number) => {
  for (let left = ms; left > 0; left -= 25_000) {
    await vi.advanceTimersByTimeAsync(Math.min(left, 25_000));
    push(heartbeat());
  }
  await settle();
};
const root = () => document.querySelector('[data-ho-capture-root]')!.shadowRoot!;
const $ = <T extends HTMLElement = HTMLElement>(role: string) =>
  root().querySelector<T>(`[data-role=${role}]`)!;
const visible = (role: string) => !$(role).closest('[hidden]');
const open = async () => {
  controller.resume();
  controller.open();
  await settle();
};
const startFromForm = async (text = 'help') => {
  $<HTMLTextAreaElement>('message-field').value = text;
  $('submit').click();
  await settle();
};
const store = () => chatStorage('site', () => undefined);

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  api.getChatConfig.mockResolvedValue(config);
  api.startChat.mockImplementation(async ({ clientMessageId }) => ({
    token: 't',
    message: message(1, 'help', 'visitor', clientMessageId),
  }));
  api.watch.mockImplementation(stream);
  for (const rpc of [api.updateVisitor, api.reportActivity, api.ackMessages, api.endChat]) {
    rpc.mockResolvedValue({});
  }
  controller = create();
});
afterEach(() => {
  controller.destroy();
  localStorage.clear();
  vi.useRealTimers();
});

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

    controller.destroy();
    onUnread.mockClear();
    controller = create();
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
    controller.destroy();
    controller = create({ email: 'a@b.co' });
    controller.resume();
    await settle();
    expect(api.updateVisitor).toHaveBeenCalledWith({ email: 'a@b.co' });
    controller.destroy();
    controller = create({ email: 'a@b.co' });
    controller.resume();
    await settle();
    expect(api.updateVisitor).toHaveBeenCalledOnce();
  });
});

describe('another tab', () => {
  const running = async () => {
    await open();
    await startFromForm();
    push(heartbeat());
    await settle();
  };
  const replaceChat = () => store().write({ ...newChat(), token: 'second' });

  it('is not written to or cleared by a tab left on the old chat', async () => {
    await running();
    replaceChat();
    push(frame({ event: { case: 'ended', value: {} } }));
    await settle();
    expect(store().read()?.token).toBe('second');
  });

  it('is joined, keeping the draft, when the old tab sends', async () => {
    await running();
    replaceChat();
    $<HTMLTextAreaElement>('composer').value = 'still there?';
    $('send').click();
    await settle();
    expect(api.sendMessage).not.toHaveBeenCalled();
    expect($<HTMLTextAreaElement>('composer').value).toBe('still there?');
    expect($('log').textContent).not.toContain('help');
    expect(api.watch).toHaveBeenCalledTimes(2);
  });

  it('is joined instead of overwritten by “Start new chat” or a stale form', async () => {
    await open();
    replaceChat();
    api.sendMessage.mockImplementation(async ({ clientMessageId, body }) => ({
      message: message(2, body, 'visitor', clientMessageId),
    }));
    await startFromForm('my text');
    expect(api.startChat).not.toHaveBeenCalled();
    expect(api.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ body: 'my text' }));
  });

  it('does not lend its token to the old tab', async () => {
    await running();
    replaceChat();
    expect(tokenInUse()).toBeUndefined();
  });

  it('survives “End chat” in the old tab', async () => {
    await running();
    replaceChat();
    $('end').click();
    await settle();
    expect(api.endChat).not.toHaveBeenCalled();
    expect(store().read()?.token).toBe('second');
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

describe('the streams the server allows per chat', () => {
  let visibility: DocumentVisibilityState;
  const show = async (state: DocumentVisibilityState) => {
    visibility = state;
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
  };
  beforeEach(async () => {
    stubTabLocks();
    visibility = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    store().write({ ...newChat(), token: 't' });
    controller.resume();
    await settle();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('stays with the only tab when it is hidden', async () => {
    await show('hidden');
    expect(api.watch).toHaveBeenCalledOnce();
    expect(streamSignal.aborted).toBe(false);
  });

  it('is given up by a hidden tab while another hidden tab has one', async () => {
    let leave = () => {};
    void navigator.locks.request('ho-chat:site:background-stream', () => {
      return new Promise<void>((resolve) => (leave = resolve));
    });
    await settle();
    await show('hidden');
    expect(streamSignal.aborted).toBe(true);
    await show('visible');
    expect(api.watch).toHaveBeenCalledTimes(2);
    expect(streamSignal.aborted).toBe(false);
    await show('hidden');
    leave();
    await settle();
    expect(api.watch).toHaveBeenCalledTimes(3);
    expect(streamSignal.aborted).toBe(false);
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
    controller.destroy();
    controller = create();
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

describe('a logout in another tab', () => {
  const logOutElsewhere = async () => {
    window.dispatchEvent(new StorageEvent('storage', { key: 'ho-chat:site:forgotten' }));
    await settle();
  };

  it('takes the transcript and what was typed off this page', async () => {
    controller.destroy();
    controller = create({ email: 'a@b.co' });
    chatStorage('site', () => 'a@b.co').write({ ...newChat(), token: 't' });
    await open();
    push(received(1, 'private', 'agent'));
    await settle();
    $<HTMLTextAreaElement>('composer').value = 'half typed';
    await logOutElsewhere();
    expect($('log').textContent).toBe('');
    expect($<HTMLTextAreaElement>('composer').value).toBe('');
    expect(streamSignal.aborted).toBe(true);
    $('new-chat').click();
    await settle();
    expect($<HTMLInputElement>('email-field').value).toBe('');
  });

  it('is not heard once destroyed', async () => {
    const removed = vi.spyOn(window, 'removeEventListener');
    controller.destroy();
    expect(removed).toHaveBeenCalledWith('storage', expect.any(Function));
    removed.mockRestore();
  });
});
