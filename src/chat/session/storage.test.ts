import { afterEach, describe, expect, it, vi } from 'vitest';
import { chatStorage, type StoredChat } from './storage';

const chat: StoredChat = { clientChatId: 'id', token: 't', hasEmail: false, outbox: [] };
const storage = (owner?: string) => chatStorage('site', () => owner);

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('stored chat', () => {
  it('is hidden from anyone but its owner', () => {
    storage('a@example.com').write(chat);
    expect(storage('a@example.com').read()).toMatchObject({ token: 't' });
    expect(storage('b@example.com').read()).toBeNull();
    expect(storage().read()).toBeNull();
  });

  it('is kept when an anonymous visitor identifies', () => {
    storage().write(chat);
    expect(storage('a@example.com').read()).toMatchObject({ token: 't' });
  });

  it('reads nothing from damaged data', () => {
    localStorage.setItem('ho-chat:site', '{"token":1');
    expect(storage().read()).toBeNull();
    localStorage.setItem('ho-chat:site', '{}');
    expect(storage().read()).toBeNull();
  });

  it('keeps working in memory when storage is blocked', () => {
    for (const method of ['getItem', 'setItem', 'removeItem'] as const) {
      vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new Error('blocked');
      });
    }
    const blocked = storage();
    expect(blocked.read()).toBeNull();
    blocked.write(chat);
    expect(blocked.read()).toMatchObject({ token: 't' });
    blocked.clear();
    expect(blocked.read()).toBeNull();
  });
});
