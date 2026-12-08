import type { ChatClient } from '../api/client';
import { errorCode } from '../api/errors';
import type { ChatEvent } from './state';

const RETRY_MIN_MS = 1_000;
const RETRY_MAX_MS = 30_000;
/** Two missed 25 s heartbeats: the connection is dead even if nothing says so. */
const SILENCE_LIMIT_MS = 60_000;
/** A stream that lasted this long got past the server's first database re-read (10 s). */
const PROVEN_AFTER_MS = 15_000;
/** Longer than a deploy or a network blip: something no retry is likely to change. */
const UNREACHABLE_AFTER_MS = 600_000;
/** Refusals that no retry can change. */
const FINAL_CODES = ['CHAT_SESSION_INVALID', 'CHAT_FLAG_OFF', 'CHAT_SITE_DISABLED'];

/**
 * Follows the chat until it ends, is refused or `signal` aborts. `onRefused`
 * gets no code when the server stayed unreachable: a deleted site or a foreign
 * origin is refused without CORS headers, so the browser cannot read why.
 */
export async function watchChat(
  client: ChatClient,
  afterSeq: () => bigint,
  apply: (event: ChatEvent) => void,
  onRefused: (code: string | undefined) => void,
  signal: AbortSignal,
): Promise<void> {
  const nextDelay = reconnectDelays();
  while (!signal.aborted) {
    const { ended, openedAt, code } = await connectOnce(client, afterSeq(), apply, signal);
    if (ended || signal.aborted) {
      return;
    }
    if (code && FINAL_CODES.includes(code)) {
      onRefused(code);
      return;
    }
    const delay = nextDelay(openedAt, code);
    if (delay === null) {
      onRefused(undefined);
      return;
    }
    apply({ kind: 'lost' });
    await pause(delay, signal);
  }
}

/**
 * One connection, from request to drop: whether the chat ended, when the first
 * frame came and what the server refused with.
 */
async function connectOnce(
  client: ChatClient,
  afterSeq: bigint,
  apply: (event: ChatEvent) => void,
  signal: AbortSignal,
): Promise<{ ended?: true; openedAt?: number; code?: string }> {
  const attempt = abortOnSilence(signal);
  let openedAt: number | undefined;
  // The server's first heartbeat opens the stream, its second closes the backlog.
  let heartbeats = 0;
  try {
    const stream = client.watch({ afterSeq }, { signal: attempt.signal });
    for await (const { event } of stream) {
      attempt.heard();
      openedAt ??= Date.now();
      if (event.case === 'heartbeat') {
        heartbeats += 1;
      }
      apply({ kind: 'watch', event, live: heartbeats > 1 });
      if (event.case === 'ended') {
        return { ended: true };
      }
    }
    return { openedAt };
  } catch (error) {
    return { openedAt, code: errorCode(error) };
  } finally {
    attempt.done();
  }
}

/**
 * How long to wait after each dropped connection, null to give up. `openedAt` is
 * when its first frame came, `code` what the server said.
 */
function reconnectDelays() {
  let delay = RETRY_MIN_MS;
  let unreachableSince: number | undefined;
  return (openedAt: number | undefined, code: string | undefined): number | null => {
    const now = Date.now();
    if (openedAt !== undefined && now - openedAt >= PROVEN_AFTER_MS) {
      delay = RETRY_MIN_MS;
    }
    // Only silence counts: an answer, or a browser that knows it is offline, starts over.
    const silent = openedAt === undefined && !code && navigator.onLine;
    unreachableSince = silent ? (unreachableSince ?? now) : undefined;
    if (unreachableSince !== undefined && now - unreachableSince >= UNREACHABLE_AFTER_MS) {
      return null;
    }
    const current = delay;
    delay = Math.min(delay * 2, RETRY_MAX_MS);
    return current;
  };
}

/** A signal for one connection: aborts with the caller's, or after too long without a frame. */
function abortOnSilence(caller: AbortSignal) {
  const connection = new AbortController();
  const abort = () => connection.abort();
  caller.addEventListener('abort', abort);
  let timer = setTimeout(abort, SILENCE_LIMIT_MS);
  return {
    signal: connection.signal,
    heard() {
      clearTimeout(timer);
      timer = setTimeout(abort, SILENCE_LIMIT_MS);
    },
    done() {
      clearTimeout(timer);
      caller.removeEventListener('abort', abort);
      abort();
    },
  };
}

/** Waits, cut short by an abort or by the browser coming back online. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const wake = () => {
      clearTimeout(timer);
      window.removeEventListener('online', wake);
      signal.removeEventListener('abort', wake);
      resolve();
    };
    const timer = setTimeout(wake, ms);
    window.addEventListener('online', wake);
    signal.addEventListener('abort', wake);
  });
}
