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
  let delay = RETRY_MIN_MS;
  let unreachableSince: number | undefined;
  while (!signal.aborted) {
    const attempt = abortOnSilence(signal);
    let openedAt: number | undefined;
    let code: string | undefined;
    try {
      const stream = client.watch({ afterSeq: afterSeq() }, { signal: attempt.signal });
      for await (const { event } of stream) {
        attempt.heard();
        openedAt ??= Date.now();
        unreachableSince = undefined;
        apply({ kind: 'watch', event });
        if (event.case === 'ended') {
          return;
        }
      }
    } catch (error) {
      code = errorCode(error);
      if (!signal.aborted && code && FINAL_CODES.includes(code)) {
        onRefused(code);
        return;
      }
    } finally {
      attempt.done();
    }
    if (signal.aborted) {
      return;
    }
    if (openedAt !== undefined && Date.now() - openedAt >= PROVEN_AFTER_MS) {
      delay = RETRY_MIN_MS;
    }
    unreachableSince =
      code || !navigator.onLine ? undefined : (unreachableSince ?? Date.now());
    if (unreachableSince !== undefined && Date.now() - unreachableSince >= UNREACHABLE_AFTER_MS) {
      onRefused(undefined);
      return;
    }
    apply({ kind: 'lost' });
    await pause(delay, signal);
    delay = Math.min(delay * 2, RETRY_MAX_MS);
  }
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
