import type { ChatClient } from '../api/client';
import { errorCode } from '../api/errors';
import type { ChatMessage } from '../api/gen/heldopen/v1/chat_pb';
import { singleFlight } from './single-flight';
import type { ChatStore, StoredChat } from './storage';

// Only the newest token of a chat works, so one StartChat runs at a time.
const oneStart = singleFlight<ChatStore, ChatMessage>();
/** Chat ids already restarted because their token was refused. */
const restarted = new Set<string>();

/** Persists the request, then sends it. `chat.start` must be set. */
export function startChat(
  client: ChatClient,
  store: ChatStore,
  chat: StoredChat,
): Promise<ChatMessage> {
  return oneStart(store, () => sendStart(client, store, chat));
}

async function sendStart(
  client: ChatClient,
  store: ChatStore,
  chat: StoredChat,
): Promise<ChatMessage> {
  const start = chat.start!;
  store.write(chat);
  try {
    const response = await client.startChat({ clientChatId: chat.clientChatId, ...start });
    const current = store.read();
    // Logged out or ended while waiting: the answer must not bring the chat back.
    if (current?.clientChatId !== chat.clientChatId) {
      throw new Error('chat was discarded while starting');
    }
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
    if (errorCode(error) === 'CHAT_START_EXPIRED' && store.read()) {
      store.write({ ...chat, clientChatId: crypto.randomUUID(), token: undefined });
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
  store.clear();
  return false;
}
