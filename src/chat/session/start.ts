import type { ChatClient } from '../api/client';
import { errorCode } from '../api/errors';
import type { ChatMessage } from '../api/gen/heldopen/v1/chat_pb';
import { singleFlight } from './single-flight';
import type { ChatStore, StoredChat } from './storage';
import { withTabLock } from './tabs/lock';

// Only the newest token of a chat works, so one StartChat runs at a time, across tabs.
const oneStart = singleFlight<ChatStore, ChatMessage>();
/** Chat ids already restarted because their token was refused. */
const restarted = new Set<string>();

/** Persists the request, then sends it. `chat.start` must be set. */
export function startChat(
  client: ChatClient,
  store: ChatStore,
  chat: StoredChat,
): Promise<ChatMessage> {
  return oneStart(store, () => {
    persist(store, chat);
    return withTabLock(`${store.key}:start`, () => sendStart(client, store, chat));
  });
}

/** Stores the request before it is sent, keeping what another tab already got for this chat. */
function persist(store: ChatStore, chat: StoredChat): void {
  const stored = store.read();
  store.write(
    stored?.clientChatId === chat.clientChatId
      ? { ...chat, token: stored.token ?? chat.token, outbox: stored.outbox }
      : chat,
  );
}

async function sendStart(
  client: ChatClient,
  store: ChatStore,
  chat: StoredChat,
): Promise<ChatMessage> {
  const start = chat.start!;
  const discarded = () => store.read()?.clientChatId !== chat.clientChatId;
  // Also while waiting for the lock: logged out or ended means nothing to ask for.
  if (discarded()) {
    throw new Error('chat was discarded while starting');
  }
  try {
    const { at: _, ...request } = start;
    const response = await client.startChat({ clientChatId: chat.clientChatId, ...request });
    // The answer must not bring a discarded chat back.
    if (discarded()) {
      throw new Error('chat was discarded while starting');
    }
    const current = store.read()!;
    const message = response.message!;
    store.write({
      ...current,
      token: response.token,
      hasEmail: start.email !== '',
      outbox:
        message.clientMessageId === start.clientMessageId
          ? current.outbox
          : withUnsent(current.outbox, start),
    });
    return message;
  } catch (error) {
    const stored = store.read();
    // A token another tab got meanwhile still works; only this request expired.
    if (
      errorCode(error) === 'CHAT_START_EXPIRED' &&
      stored?.clientChatId === chat.clientChatId &&
      stored.token === chat.token
    ) {
      store.write({ ...stored, clientChatId: crypto.randomUUID(), token: undefined });
    }
    throw error;
  }
}

/**
 * A retried start is answered with the chat's first message. If the visitor
 * edited the text meanwhile, it still has to be sent.
 */
function withUnsent(
  outbox: StoredChat['outbox'],
  { clientMessageId, message }: NonNullable<StoredChat['start']>,
): StoredChat['outbox'] {
  const others = outbox.filter((item) => item.clientId !== clientMessageId);
  return [...others, { clientId: clientMessageId, body: message }];
}

/**
 * The server refused chat `chatId`'s token `refused`. True once a usable one is
 * stored: another tab's, or one from repeating a still-unconfirmed start.
 * False clears that chat, and leaves any other one alone.
 */
export async function recoverToken(
  client: ChatClient,
  store: ChatStore,
  chatId: string,
  refused: string | undefined,
): Promise<boolean> {
  const chat = store.read();
  if (chat?.clientChatId !== chatId) {
    return false;
  }
  if (chat.token && chat.token !== refused) {
    return true;
  }
  if (chat.start && !restarted.has(chatId)) {
    try {
      await startChat(client, store, chat);
      restarted.add(chatId);
      return true;
    } catch (error) {
      if (errorCode(error) !== 'CHAT_START_EXPIRED') {
        throw error;
      }
    }
  }
  const latest = store.read();
  if (latest?.token && latest.token !== refused) {
    return latest.clientChatId === chatId;
  }
  store.clear();
  return false;
}
