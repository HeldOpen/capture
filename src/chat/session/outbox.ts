import type { ChatClient } from '../api/client';
import { errorCode } from '../api/errors';
import { singleFlight } from './single-flight';
import type { ChatEvent } from './state';
import type { ChatStore } from './storage';

const oneFlush = singleFlight<ChatStore, void>();

/**
 * Sends the stored messages in order, the next only after the previous
 * succeeded. Rejects, keeping the message, on anything a later try may fix.
 */
export function flushOutbox(
  client: ChatClient,
  store: ChatStore,
  apply: (event: ChatEvent) => void,
): Promise<void> {
  return oneFlush(store, () => sendAll(client, store, apply)).then(() =>
    // A message queued while the shared run was finishing needs one of its own.
    store.read()?.outbox.length ? flushOutbox(client, store, apply) : undefined,
  );
}

async function sendAll(
  client: ChatClient,
  store: ChatStore,
  apply: (event: ChatEvent) => void,
): Promise<void> {
  for (let next = store.read()?.outbox[0]; next; next = store.read()?.outbox[0]) {
    try {
      const { message } = await client.sendMessage({
        clientMessageId: next.clientId,
        body: next.body,
      });
      apply({ kind: 'sent', message: message! });
    } catch (error) {
      if (errorCode(error) !== 'CHAT_MESSAGE_INVALID') {
        throw error;
      }
      apply({ kind: 'dropped', clientId: next.clientId });
    }
    removeFromOutbox(store, next.clientId);
  }
}

/** Re-reads: the visitor may have queued more, or discarded the chat, meanwhile. */
function removeFromOutbox(store: ChatStore, clientId: string): void {
  const chat = store.read();
  if (chat) {
    store.write({ ...chat, outbox: chat.outbox.filter((item) => item.clientId !== clientId) });
  }
}
