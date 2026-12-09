import { Code, ConnectError } from '@connectrpc/connect';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatClient } from '../api/client';
import { flushOutbox } from './outbox';
import { chatStorage, newChat } from './storage';
import { message, refusal } from './testing';

const outbox = [
  { clientId: 'a', body: 'one' },
  { clientId: 'b', body: 'two' },
];
const setup = (send: (body: string) => void) => {
  const sent: string[] = [];
  const sendMessage = vi.fn(async (request: { clientMessageId: string; body: string }) => {
    send(request.body);
    sent.push(request.body);
    return { message: message(sent.length, request.body, 'visitor', request.clientMessageId) };
  });
  const store = chatStorage('site', () => undefined);
  store.write({ ...newChat(), token: 't', outbox });
  return { sent, sendMessage, store, client: { sendMessage } as unknown as ChatClient };
};

afterEach(() => {
  localStorage.clear();
});

describe('outbox', () => {
  it('sends one message at a time in order, even when flushed twice', async () => {
    const { client, store, sent, sendMessage } = setup(() => {});
    const apply = vi.fn();
    await Promise.all([flushOutbox(client, store, apply), flushOutbox(client, store, apply)]);
    expect(sent).toEqual(['one', 'two']);
    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(store.read()?.outbox).toEqual([]);
    expect(apply).toHaveBeenCalledTimes(2);
  });

  it('does not miss a message queued as an earlier flush finishes', async () => {
    const { client, store, sent } = setup(() => {});
    store.write({ ...store.read()!, outbox: [] });
    const first = flushOutbox(client, store, vi.fn());
    store.write({ ...store.read()!, outbox: [{ clientId: 'c', body: 'late' }] });
    await Promise.all([first, flushOutbox(client, store, vi.fn())]);
    expect(sent).toEqual(['late']);
  });

  it('keeps the message and stops when the server is unreachable', async () => {
    const { client, store, sendMessage } = setup(() => {
      throw new ConnectError('down', Code.Unavailable);
    });
    await expect(flushOutbox(client, store, vi.fn())).rejects.toThrow('down');
    expect(sendMessage).toHaveBeenCalledOnce();
    expect(store.read()?.outbox).toEqual(outbox);
  });

  it('drops a message the server will never accept and continues', async () => {
    const { client, store, sent } = setup((body) => {
      if (body === 'one') {
        throw refusal('CHAT_MESSAGE_INVALID', Code.InvalidArgument);
      }
    });
    const apply = vi.fn();
    await flushOutbox(client, store, apply);
    expect(sent).toEqual(['two']);
    expect(apply).toHaveBeenCalledWith({ kind: 'dropped', clientId: 'a' });
  });
});
