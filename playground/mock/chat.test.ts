// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createChatClient } from '../../src/chat/api/client';
import { mockChat } from './chat';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('mock chat', () => {
  it('speaks the visitor API and answers like an agent', async () => {
    const chat = mockChat();
    const client = createChatClient(
      'http://playground/mock',
      'hoc_playground',
      () => 'mock-token',
      async (input, init) => chat(new Request(input, init)),
    );
    await expect(client.getChatConfig({})).resolves.toMatchObject({ available: true });
    const started = await client.startChat({ message: 'hi', clientMessageId: 'a' });
    expect(started.message).toMatchObject({ seq: 1n, body: 'hi' });

    await vi.advanceTimersByTimeAsync(2_000);
    const stop = new AbortController();
    const seen: string[] = [];
    try {
      for await (const { event } of client.watch({ afterSeq: 0n }, { signal: stop.signal })) {
        seen.push(event.case === 'message' ? event.value.body : String(event.case));
        if (seen.length === 3) {
          stop.abort();
        }
      }
    } catch {
      // Aborting ends the stream with an error.
    }
    expect(seen).toEqual(['agentJoined', 'hi', expect.stringContaining('Thanks')]);
  });
});
