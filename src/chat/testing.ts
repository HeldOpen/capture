// The controller under test, with a scripted server in place of the API client.
import { afterEach, beforeEach, vi } from 'vitest';
import { createChatController } from './controller';
import { ChatFieldMode } from './api/gen/heldopen/v1/chat_pb';
import { chatStorage } from './session/storage';
import { frame, message } from './session/testing';

const rpcs = vi.hoisted(() => ({
  getChatConfig: vi.fn(),
  startChat: vi.fn(),
  sendMessage: vi.fn(),
  updateVisitor: vi.fn(),
  watch: vi.fn(),
  reportActivity: vi.fn(),
  ackMessages: vi.fn(),
  endChat: vi.fn(),
}));
export let tokenInUse: () => string | undefined;
export const api = rpcs;
vi.mock('./api/client', () => ({
  createChatClient: (_base: string, _key: string, token: typeof tokenInUse) => {
    tokenInUse = token;
    return rpcs;
  },
}));

type Event = ReturnType<typeof frame>;
/** The live stream, fed by the test. */
export let push: (event: Event) => void;
export let streamSignal: AbortSignal;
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
export const heartbeat = () => frame({ event: { case: 'heartbeat', value: {} } });
export const received = (seq: number, body: string, author: 'visitor' | 'agent') =>
  frame({ event: { case: 'message', value: message(seq, body, author) } });

export const config = {
  enabled: true,
  available: true,
  nameMode: ChatFieldMode.OPTIONAL,
  emailMode: ChatFieldMode.OPTIONAL,
};
export const onUnread = vi.fn();
export const onClose = vi.fn();
export let controller: ReturnType<typeof createChatController>;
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
export const settle = () => vi.advanceTimersByTimeAsync(0);
/** Lets time pass on a healthy stream. */
export const connectedFor = async (ms: number) => {
  for (let left = ms; left > 0; left -= 25_000) {
    await vi.advanceTimersByTimeAsync(Math.min(left, 25_000));
    push(heartbeat());
  }
  await settle();
};
const root = () => document.querySelector('[data-ho-capture-root]')!.shadowRoot!;
export const $ = <T extends HTMLElement = HTMLElement>(role: string) =>
  root().querySelector<T>(`[data-role=${role}]`)!;
export const visible = (role: string) => !$(role).closest('[hidden]');
export const open = async () => {
  controller.resume();
  controller.open();
  await settle();
};
export const startFromForm = async (text = 'help') => {
  $<HTMLTextAreaElement>('message-field').value = text;
  $('submit').click();
  await settle();
};
export const store = () => chatStorage('site', () => undefined);

/** Replaces the controller, as a new page load would. */
export function recreate(user?: { email: string }): void {
  controller.destroy();
  controller = create(user);
}

/** A fresh controller and a server that accepts everything, for every test of a file. */
export function useController(): void {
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
}
