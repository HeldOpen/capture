import type { WidgetPosition, WidgetUser } from '../types';
import { createChatClient } from './api/client';
import { errorCode } from './api/errors';
import { ChatFieldMode } from './api/gen/heldopen/v1/chat_pb';
import { LiveChat } from './live';
import { leaveMessage } from './offline';
import { startChat } from './session/start';
import { type ChatEvent, type ChatView, initialChat, reduce } from './session/state';
import { chatStorage, newChat, type StoredChat } from './session/storage';
import { type ChatForm, type ChatNotice, ChatUi, type VisitorEntry } from './ui';
import { chatStrings } from './ui/strings';

/** Refusals to start that mean "nobody to chat with": offer to leave a message. */
const NOBODY_THERE = ['CHAT_NO_AGENT', 'CHAT_FLAG_OFF', 'CHAT_SITE_DISABLED'];

export type ChatController = {
  resume(): void;
  open(): void;
  close(): void;
  suspend(): void;
  identify(user: WidgetUser): void;
  setBottomOffset(px: number): void;
  destroy(): void;
};

export function createChatController(config: {
  baseUrl: string;
  siteKey: string;
  position: WidgetPosition;
  bottomOffset: number;
  lang: string;
  user: WidgetUser | undefined;
  hostContext(): Record<string, string>;
  onUnread(unread: boolean): void;
  onClose(): void;
}): ChatController {
  const strings = chatStrings(config.lang);
  let user = config.user;
  const store = chatStorage(config.siteKey, () => user?.email);
  const client = createChatClient(config.baseUrl, config.siteKey, () => store.read()?.token);
  let state = initialChat;
  let form: ChatForm | null = null;
  let notice: Omit<ChatNotice, 'busy' | 'askEmail'> = {};
  let live: LiveChat | null = null;
  let resumed = false;
  let isOpen = false;
  // Set once; every continuation after an await checks it.
  let destroyed = false;

  const ui = new ChatUi(config, {
    onStart: (entry) => void start(chatFor(entry), true),
    onSend: (body) => {
      notice = {};
      live?.send(body);
    },
    onLeaveMessage: (entry) => void leave(entry),
    onEmail: (email) => void saveVisitor({ email }),
    onEnd: () => void end(),
    onNewChat: () => {
      live?.stop();
      live = null;
      store.clear();
      state = initialChat;
      void loadConfig();
    },
    onRetry: () => {
      resumed = false;
      show('loading');
      resume();
    },
    onClose: () => config.onClose(),
  });

  function render(): void {
    if (destroyed) {
      return;
    }
    const busy = live?.busy === true && state.view === 'waiting';
    const askEmail =
      busy && !store.read()?.hasEmail && form !== null && form.emailMode !== ChatFieldMode.OFF;
    ui.render(state, form, { ...notice, busy, askEmail });
  }
  function apply(event: ChatEvent): void {
    state = reduce(state, event);
    render();
  }
  function show(view: ChatView, next: typeof notice = {}): void {
    notice = next;
    apply({ kind: 'show', view });
  }

  function resume(): void {
    if (resumed) {
      return;
    }
    resumed = true;
    const chat = store.read();
    if (chat?.token) {
      goLive();
    } else if (chat?.start) {
      void start(chat, false);
    } else {
      void loadConfig();
    }
  }

  function goLive(): void {
    live?.stop();
    live = new LiveChat(client, store, {
      state: () => state,
      apply,
      isOpen: () => isOpen,
      render,
      onUnread: () => config.onUnread(true),
      onMessageRefused: () => {
        notice = { error: strings.messageRefused };
        render();
      },
      onFailed: () => show('error'),
    });
    live.connect();
    if (!form) {
      // Only to learn whether an email may be asked for; the chat works without it.
      void loadForm().then(render, () => {});
    }
  }

  async function loadForm() {
    const response = await client.getChatConfig({});
    const prefill = { name: user?.name ?? '', email: user?.email ?? '' };
    form = { nameMode: response.nameMode, emailMode: response.emailMode, prefill };
    return response;
  }

  async function loadConfig(): Promise<void> {
    show('loading');
    try {
      const { enabled, available } = await loadForm();
      show(enabled && available ? 'prechat' : 'offline');
    } catch {
      show('error');
    }
  }

  /** The request for a typed entry. An unanswered one keeps its ids, so a retry is not a second chat. */
  function chatFor({ name, email, message }: VisitorEntry): StoredChat {
    const previous = store.read();
    const unanswered = previous && !previous.token ? previous : newChat();
    const clientMessageId =
      unanswered.start?.message === message
        ? unanswered.start.clientMessageId
        : crypto.randomUUID();
    const start = { name, email, message, clientMessageId, pageUrl: location.href };
    return { ...unanswered, start };
  }

  async function start(chat: StoredChat, fromForm: boolean): Promise<void> {
    notice = { pending: true };
    render();
    try {
      const message = await startChat(client, store, chat);
      if (destroyed) {
        return;
      }
      apply({ kind: 'sent', message });
      show('waiting');
      goLive();
    } catch (error) {
      if (!destroyed) {
        await startFailed(errorCode(error) ?? '', fromForm);
      }
    }
  }

  async function startFailed(code: string, fromForm: boolean): Promise<void> {
    const nobody = NOBODY_THERE.includes(code);
    if (nobody || code === 'CHAT_MESSAGE_INVALID') {
      store.clear();
    }
    // The site may have changed which fields it requires since the form was drawn.
    if (!form || code === 'CHAT_NAME_REQUIRED' || code === 'CHAT_EMAIL_REQUIRED') {
      await loadForm().catch(() => {});
    }
    if (nobody && form) {
      show('offline');
    } else if (fromForm) {
      const error = code === 'CHAT_MESSAGE_INVALID' ? strings.messageRefused : strings.failed;
      show('prechat', { error });
    } else {
      show('error');
    }
  }

  async function leave(entry: VisitorEntry): Promise<void> {
    show('offline', { pending: true });
    const result = await leaveMessage(config.baseUrl, config.siteKey, entry, config.hostContext());
    show('offline', result.ok ? { sent: true } : { error: strings.failed });
  }

  async function saveVisitor(visitor: { email: string; name?: string }): Promise<void> {
    try {
      await client.updateVisitor(visitor);
      const chat = store.read();
      if (chat) {
        store.write({ ...chat, hasEmail: true });
      }
      render();
    } catch {
      notice = { error: strings.failed };
      render();
    }
  }

  async function end(): Promise<void> {
    try {
      await client.endChat({});
    } catch (error) {
      if (errorCode(error) !== 'CHAT_SESSION_ENDED') {
        notice = { error: strings.failed };
        render();
        return;
      }
    }
    live?.stop();
    store.clear();
    show('ended');
  }

  return {
    resume,
    open() {
      if (isOpen) {
        return;
      }
      isOpen = true;
      // Agents may have arrived since the panel last said nobody was there.
      if (state.view === 'offline') {
        void loadConfig();
      }
      ui.setOpen(true);
      config.onUnread(false);
      live?.seen();
    },
    close,
    suspend: close,
    identify(next) {
      user = next;
      if (form) {
        form = { ...form, prefill: { name: next.name ?? '', email: next.email } };
      }
      if (live && store.read()?.token) {
        const { email, name } = next;
        void saveVisitor(name ? { email, name } : { email });
      } else if (store.read()?.token) {
        goLive();
      }
    },
    setBottomOffset: (px) => ui.setBottomOffset(px),
    destroy() {
      destroyed = true;
      live?.stop();
      ui.destroy();
    },
  };

  function close(): void {
    isOpen = false;
    ui.setOpen(false);
  }
}
