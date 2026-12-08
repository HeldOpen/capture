import { sanitizeUrl } from '../shared/network';
import type { WidgetPosition, WidgetUser } from '../types';
import { createChatClient } from './api/client';
import { errorCode, isTransient, SWITCHED_OFF } from './api/errors';
import { ChatFieldMode } from './api/gen/heldopen/v1/chat_pb';
import { LiveChat } from './live';
import { leaveMessage } from './offline';
import { startChat } from './session/start';
import { type ChatEvent, type ChatView, initialChat, reduce } from './session/state';
import { chatStorage, newChat, type StoredChat } from './session/storage';
import { type ChatFields, type ChatNotice, ChatUi, type VisitorEntry } from './ui';
import { chatStrings } from './ui/strings';

/** Refusals to start that mean "nobody to chat with": offer to leave a message. */
const NOBODY_THERE = ['CHAT_NO_AGENT', ...SWITCHED_OFF];
/** The server matches a repeated StartChat to its chat for this long. */
const START_RETRY_WINDOW_MS = 120_000;
/** Refusals to end a chat that mean there is nothing left to end. */
const ALREADY_OVER = ['CHAT_SESSION_ENDED', 'CHAT_SESSION_INVALID', ...SWITCHED_OFF];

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
  const client = createChatClient(config.baseUrl, config.siteKey, () => {
    const chat = store.read();
    // Never speak with the token of a chat this tab is not showing.
    return chat && (!live || chat.clientChatId === live.chatId) ? chat.token : undefined;
  });
  let state = initialChat;
  let fields: ChatFields | null = null;
  let notice: Omit<ChatNotice, 'busy' | 'askEmail'> = {};
  let live: LiveChat | null = null;
  // True whenever a LiveChat has been built, so resume() never builds a second one.
  let resumed = false;
  let isOpen = false;
  // Set once; every continuation after an await checks it.
  let destroyed = false;

  const ui = new ChatUi(config, {
    onStart: (entry) => {
      // Another tab started one meanwhile: say it there instead of replacing that chat.
      if (runningChat()) {
        attach();
        live?.send(entry.message);
      } else {
        void start(chatFor(entry), true);
      }
    },
    onSend: (body) => {
      notice = {};
      return live?.send(body) ?? false;
    },
    onLeaveMessage: (entry) => void leave(entry),
    onEmail: (email) => {
      notice = {};
      render();
      void saveVisitor({ email }).catch((error) => showError(errorCode(error)));
    },
    onEnd: () => void end(),
    onNewChat: () => {
      const stored = store.read();
      if (runningChat() && stored?.clientChatId !== live?.chatId) {
        attach();
        return;
      }
      if (stored) {
        store.clear();
      }
      reset();
      void loadConfig();
    },
    onRetry: () => {
      resumed = false;
      show('loading');
      resume();
    },
    onClose: () => config.onClose(),
  });

  /** The stored chat, if it can take messages. */
  function runningChat(): StoredChat | null {
    const chat = store.read();
    return chat?.token && !chat.ended ? chat : null;
  }

  /** Another tab logged out: nothing of that person stays on this page. */
  function heardForgotten(event: StorageEvent): void {
    if (event.key !== store.forgottenKey) {
      return;
    }
    const chatting = live !== null || state.lines.length > 0;
    user = undefined;
    fields &&= { ...fields, prefill: { name: '', email: '' } };
    ui.forgetInput();
    if (chatting) {
      reset();
      show('ended');
    }
  }
  window.addEventListener('storage', heardForgotten);

  function render(): void {
    if (destroyed) {
      return;
    }
    const busy = live?.busy === true && (state.view === 'waiting' || state.view === 'live');
    const askEmail =
      busy && !store.read()?.hasEmail && fields !== null && fields.emailMode !== ChatFieldMode.OFF;
    ui.render(state, fields, { ...notice, busy, askEmail });
  }
  function apply(event: ChatEvent): void {
    const { view } = state;
    state = reduce(state, event);
    // What failed in a chat no longer matters once it is over.
    if (state.view === 'ended' && view !== 'ended') {
      notice = {};
    }
    render();
  }
  function errorText(code: string | undefined): string {
    if (code === 'CHAT_MESSAGE_INVALID') {
      return strings.messageRefused;
    }
    return code === 'CHAT_EMAIL_REQUIRED' ? strings.emailInvalid : strings.failed;
  }
  function showError(code: string | undefined): void {
    notice = { error: errorText(code) };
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
    } else if (chat?.start && Date.now() - chat.start.at < START_RETRY_WINDOW_MS) {
      void start(chat, false);
    } else {
      // An older request is never sent behind the visitor's back: it returns to the form.
      void loadConfig(chat);
    }
  }

  /** Puts what an unsent request said back into the form. */
  function refill({ name, email, message }: NonNullable<StoredChat['start']>): void {
    fields = { ...fields!, prefill: { name, email, message } };
  }

  /** Forgets what is shown, without touching the stored chat. */
  function reset(): void {
    live?.stop();
    live = null;
    state = initialChat;
  }

  /** Shows the stored chat from its beginning. */
  function attach(): void {
    reset();
    show('loading');
    goLive();
  }

  function goLive(): void {
    resumed = true;
    live?.stop();
    live = new LiveChat(client, store, {
      state: () => state,
      apply,
      isOpen: () => isOpen,
      render,
      onUnread: () => config.onUnread(true),
      onMessageRefused: () => showError('CHAT_MESSAGE_INVALID'),
      onFailed: () => {
        live = null;
        show('error');
      },
      onReplaced: () => {
        if (store.read()?.token) {
          attach();
        } else {
          live?.stop();
          show('ended');
        }
      },
    });
    live.connect();
    introduce();
    if (!fields) {
      // Only to learn whether an email may be asked for; the chat works without it.
      void loadFields().then(render, () => {});
    }
  }

  async function loadFields() {
    const response = await client.getChatConfig({});
    const prefill = { name: user?.name ?? '', email: user?.email ?? '' };
    fields = { nameMode: response.nameMode, emailMode: response.emailMode, prefill };
    return response;
  }

  /** Shows the form; `previous` may hold a request that was never answered. */
  async function loadConfig(previous?: StoredChat | null): Promise<void> {
    show('loading');
    try {
      const { enabled, available } = await loadFields();
      // A chat picked up while waiting replaces the form.
      if (destroyed || live) {
        return;
      }
      if (previous?.start) {
        refill(previous.start);
        discardUnsent(previous);
      }
      show(enabled && available ? 'prechat' : 'offline');
    } catch {
      show('error');
    }
  }

  /** Removes an unsent request, unless another tab has sent or replaced it meanwhile. */
  function discardUnsent({ clientChatId, start }: StoredChat): void {
    const stored = store.read();
    // A repeated request keeps its chat id; its time tells it apart.
    if (stored?.clientChatId === clientChatId && !stored.token && stored.start?.at === start?.at) {
      store.clear();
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
    const start = {
      name,
      email,
      message,
      clientMessageId,
      pageUrl: sanitizeUrl(location.href, location.href),
      at: Date.now(),
    };
    return { ...unanswered, start, introduced: user?.email };
  }

  async function start(chat: StoredChat, fromForm: boolean): Promise<void> {
    notice = { pending: true };
    render();
    try {
      const message = await startChat(client, store, chat);
      if (destroyed) {
        return;
      }
      // The log shows first: a bubble does not pop in a hidden one.
      show('waiting');
      apply({ kind: 'sent', message, fresh: fromForm });
      goLive();
    } catch (error) {
      if (!destroyed) {
        await startFailed(errorCode(error), chat, fromForm);
      }
    }
  }

  async function startFailed(
    code: string | undefined,
    chat: StoredChat,
    fromForm: boolean,
  ): Promise<void> {
    // Logged out or replaced elsewhere while starting: not a failure to report.
    // An expired start is the exception, it moves the chat to a new id itself.
    if (code !== 'CHAT_START_EXPIRED' && store.read()?.clientChatId !== chat.clientChatId) {
      await loadConfig();
      return;
    }
    const transient = isTransient(code);
    // A refused request would be refused again, also after a reload.
    const stored = store.read();
    if (!transient && stored && !stored.token) {
      store.clear();
    }
    // The site may have changed which fields it requires since the form was drawn.
    if (!fields || code === 'CHAT_NAME_REQUIRED' || code === 'CHAT_EMAIL_REQUIRED') {
      await loadFields().catch(() => {});
    }
    if (!fields || (transient && !fromForm)) {
      show('error');
      return;
    }
    if (!fromForm) {
      // After a reload nothing is typed yet: bring back what the refused request said.
      refill(chat.start!);
    }
    showRefusal(code);
  }

  function showRefusal(code: string | undefined): void {
    if (code && NOBODY_THERE.includes(code)) {
      show('offline');
      return;
    }
    show('prechat', { error: errorText(code) });
  }

  async function leave(entry: VisitorEntry): Promise<void> {
    show('offline', { pending: true });
    const result = await leaveMessage(config.baseUrl, config.siteKey, entry, config.hostContext());
    show('offline', result.ok ? { sent: true } : { error: strings.failed });
  }

  /** Tells the agent who an identified visitor is, once per chat and email. */
  function introduce(): void {
    const chat = runningChat();
    if (!user || !chat || chat.introduced === user.email) {
      return;
    }
    const { email, name } = user;
    // Best effort: the next time the chat goes live tries again.
    void saveVisitor(name ? { email, name } : { email }).catch(() => {});
  }

  async function saveVisitor(visitor: { email: string; name?: string }): Promise<void> {
    const chatId = store.read()?.clientChatId;
    await client.updateVisitor(visitor);
    const chat = store.read();
    if (chat && chat.clientChatId === chatId) {
      store.write({ ...chat, hasEmail: true, introduced: user?.email });
    }
    render();
  }

  /** Whether another tab replaced or ended the chat shown here; if so, shows that. */
  function movedOn(shown: LiveChat): boolean {
    if (store.read()?.clientChatId === shown.chatId) {
      return false;
    }
    if (runningChat()) {
      attach();
    } else {
      shown.finish();
    }
    return true;
  }

  async function end(): Promise<void> {
    const ending = live;
    if (!ending || movedOn(ending)) {
      return;
    }
    const sentToken = store.read()?.token;
    notice = {};
    render();
    try {
      await client.endChat({});
    } catch (error) {
      const code = errorCode(error);
      // Another tab renewed the token meanwhile: ask again with that one.
      const token = store.read()?.token;
      if (code === 'CHAT_SESSION_INVALID' && token && token !== sentToken) {
        return end();
      }
      if (!code || !ALREADY_OVER.includes(code)) {
        showError(code);
        return;
      }
    }
    // Not if this tab has moved on to another chat meanwhile.
    if (live === ending) {
      ending.finish();
    }
  }

  return {
    resume,
    open() {
      if (isOpen) {
        return;
      }
      isOpen = true;
      // Agents may have arrived since the panel last said nobody was there.
      if (state.view === 'offline' && !notice.pending && !notice.sent) {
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
      if (fields) {
        fields = { ...fields, prefill: { name: next.name ?? '', email: next.email } };
      }
      if (live) {
        introduce();
      } else if (store.read()?.token) {
        attach();
      }
    },
    setBottomOffset: (px) => ui.setBottomOffset(px),
    destroy() {
      destroyed = true;
      window.removeEventListener('storage', heardForgotten);
      live?.stop();
      ui.destroy();
    },
  };

  function close(): void {
    isOpen = false;
    ui.setOpen(false);
  }
}
