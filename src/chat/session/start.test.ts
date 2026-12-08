import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatClient } from '../api/client';
import { recoverToken, startChat } from './start';
import { chatStorage, newChat } from './storage';
import { message, refusal } from './testing';

const start = { name: '', email: 'a@b.c', message: 'help', clientMessageId: 'm', pageUrl: 'p' };
const response = (token: string) => ({ token, message: message(1, 'help', 'visitor', 'm') });
const setup = (startRpc: (...args: never[]) => unknown) => {
  const rpc = vi.fn(startRpc);
  const store = chatStorage('site', () => undefined);
  return { rpc, store, client: { startChat: rpc } as unknown as ChatClient };
};

afterEach(() => {
  localStorage.clear();
});

describe('starting a chat', () => {
  it('stores the request before sending it and the token after', async () => {
    const { client, store, rpc } = setup(async () => {
      expect(store.read()?.start).toEqual(start);
      return response('t1');
    });
    await startChat(client, store, { ...newChat(), start });
    expect(rpc).toHaveBeenCalledOnce();
    expect(store.read()).toMatchObject({ token: 't1', hasEmail: true, start });
  });

  it('issues one request for concurrent calls and reuses both ids on retry', async () => {
    const { client, store, rpc } = setup(async () => response('t1'));
    const chat = { ...newChat(), start };
    await Promise.all([startChat(client, store, chat), startChat(client, store, chat)]);
    expect(rpc).toHaveBeenCalledOnce();
    await startChat(client, store, chat);
    expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
  });

  it('takes a new chat id once the old one expired, keeping the typed message', async () => {
    const { client, store } = setup(async () => {
      throw refusal('CHAT_START_EXPIRED');
    });
    const chat = { ...newChat(), start };
    await expect(startChat(client, store, chat)).rejects.toThrow();
    expect(store.read()?.clientChatId).not.toBe(chat.clientChatId);
    expect(store.read()?.start).toEqual(start);
  });

  it('does not bring back a chat discarded while the request was in flight', async () => {
    const { client, store } = setup(async () => {
      store.clear();
      return response('t1');
    });
    await expect(startChat(client, store, { ...newChat(), start })).rejects.toThrow();
    expect(store.read()).toBeNull();
  });
});

describe('a refused token', () => {
  it('is replaced by the one another tab stored', async () => {
    const { client, store, rpc } = setup(async () => response('unused'));
    store.write({ ...newChat(), token: 'newer' });
    await expect(recoverToken(client, store, store.read()!.clientChatId, 'older')).resolves.toBe(
      true,
    );
    expect(rpc).not.toHaveBeenCalled();
  });

  it('restarts a pending start once, then gives up', async () => {
    const { client, store, rpc } = setup(async () => response('t2'));
    const chat = { ...newChat(), token: 't1', start };
    store.write(chat);
    await expect(recoverToken(client, store, chat.clientChatId, 't1')).resolves.toBe(true);
    await expect(recoverToken(client, store, chat.clientChatId, 't2')).resolves.toBe(false);
    expect(rpc).toHaveBeenCalledOnce();
    expect(store.read()).toBeNull();
  });

  it('leaves another chat alone, whether newer or another person’s', async () => {
    const { client, store, rpc } = setup(async () => response('unused'));
    store.write({ ...newChat(), token: 'other' });
    await expect(recoverToken(client, store, 'mine', 't1')).resolves.toBe(false);
    expect(store.read()?.token).toBe('other');
    chatStorage('site', () => 'a@example.com').write({ ...newChat(), token: 'theirs' });
    await expect(recoverToken(client, store, 'mine', 't1')).resolves.toBe(false);
    expect(chatStorage('site', () => 'a@example.com').read()?.token).toBe('theirs');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('clears a chat that cannot be restarted', async () => {
    const { client, store } = setup(async () => response('unused'));
    const chat = { ...newChat(), token: 't1' };
    store.write(chat);
    await expect(recoverToken(client, store, chat.clientChatId, 't1')).resolves.toBe(false);
    expect(store.read()).toBeNull();
  });

  it('keeps the chat when the restart only failed to reach the server', async () => {
    const { client, store } = setup(async () => {
      throw new Error('offline');
    });
    const chat = { ...newChat(), token: 't1', start };
    store.write(chat);
    await expect(recoverToken(client, store, chat.clientChatId, 't1')).rejects.toThrow();
    expect(store.read()?.token).toBe('t1');
  });
});

describe('a retried start with an edited message', () => {
  it('queues the new text, since the server answers with the original one', async () => {
    const { client, store } = setup(async () => ({
      token: 't1',
      message: message(1, 'help', 'visitor', 'first'),
    }));
    await startChat(client, store, { ...newChat(), start });
    expect(store.read()?.outbox).toEqual([{ clientId: 'm', body: 'help' }]);
  });
});
