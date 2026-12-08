import { Code, ConnectError } from '@connectrpc/connect';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatClient } from '../api/client';
import { frame, message, refusal } from './testing';
import { watchChat } from './watch';

type Frame = { event: ReturnType<typeof frame> };
/** One scripted attempt: its frames, then an error, a clean end or silence. */
type Attempt = { frames?: Frame[]; error?: Error; hang?: boolean };

const heartbeat = { event: frame({ event: { case: 'heartbeat', value: {} } }) };
const ended = { event: frame({ event: { case: 'ended', value: {} } }) };
const received = { event: frame({ event: { case: 'message', value: message(4, 'x', 'agent') } }) };
const down = () => new ConnectError('down', Code.Unavailable);

function setup(attempts: Attempt[]) {
  const cursors: bigint[] = [];
  let seq = 0n;
  const client = {
    async *watch(request: { afterSeq: bigint }, options: { signal: AbortSignal }) {
      cursors.push(request.afterSeq);
      const attempt = attempts.shift() ?? { hang: true };
      yield* attempt.frames ?? [];
      if (attempt.hang) {
        await new Promise((_, reject) => {
          if (options.signal.aborted) {
            reject(down());
          }
          options.signal.addEventListener('abort', () => reject(down()));
        });
      }
      if (attempt.error) {
        throw attempt.error;
      }
    },
  } as unknown as ChatClient;
  const stop = new AbortController();
  const refused = vi.fn();
  const events: string[] = [];
  const done = watchChat(
    client,
    () => seq,
    (event) => {
      events.push(event.kind === 'watch' ? String(event.event.case) : event.kind);
      if (event.kind === 'watch' && event.event.case === 'message') {
        seq = event.event.value.seq;
      }
    },
    refused,
    stop.signal,
  );
  return { cursors, events, refused, stop, done };
}
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('watching a chat', () => {
  it('resumes after the last message', async () => {
    const watch = setup([{ frames: [received], error: down() }]);
    await wait(1_000);
    expect(watch.cursors).toEqual([0n, 4n]);
    expect(watch.events).toEqual(['message', 'lost']);
    watch.stop.abort();
  });

  it('doubles the delay up to a cap and starts over after a frame', async () => {
    const failures = Array.from({ length: 7 }, () => ({ error: down() }));
    const watch = setup([...failures, { frames: [heartbeat], error: down() }]);
    let attempts = 1;
    for (const delay of [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 1_000]) {
      await wait(delay - 1);
      expect(watch.cursors).toHaveLength(attempts);
      await wait(1);
      expect(watch.cursors).toHaveLength(++attempts);
    }
    watch.stop.abort();
  });

  it('reconnects after a minute of silence', async () => {
    const watch = setup([{ frames: [heartbeat], hang: true }]);
    await wait(59_999);
    expect(watch.events).toEqual(['heartbeat']);
    await wait(1);
    expect(watch.events).toEqual(['heartbeat', 'lost']);
    await wait(1_000);
    expect(watch.cursors).toHaveLength(2);
    watch.stop.abort();
  });

  it('reconnects at once when the browser comes back online', async () => {
    const watch = setup([{ error: down() }]);
    await wait(10);
    window.dispatchEvent(new Event('online'));
    await wait(0);
    expect(watch.cursors).toHaveLength(2);
    watch.stop.abort();
  });

  it('stops when the chat ends or the caller aborts', async () => {
    const over = setup([{ frames: [ended] }]);
    await over.done;
    expect(over.cursors).toHaveLength(1);

    const aborted = setup([{ hang: true }]);
    aborted.stop.abort();
    await aborted.done;
    expect(aborted.events).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['CHAT_SESSION_INVALID', 'CHAT_FLAG_OFF', 'CHAT_SITE_DISABLED'])(
    'gives up and reports %s',
    async (code) => {
      const watch = setup([{ error: refusal(code) }]);
      await watch.done;
      expect(watch.refused).toHaveBeenCalledWith(code);
      expect(watch.cursors).toHaveLength(1);
    },
  );

  it('waits out the stream limit', async () => {
    const watch = setup([{ error: refusal('CHAT_STREAM_LIMIT', Code.ResourceExhausted) }]);
    await wait(1_000);
    expect(watch.cursors).toHaveLength(2);
    expect(watch.refused).not.toHaveBeenCalled();
    watch.stop.abort();
  });
});
