import type { ChatClient } from '../api/client';

const IDLE_AFTER_MS = 120_000;
const INPUT_EVENTS = ['pointerdown', 'keydown', 'scroll'];

/**
 * Tells the agent whether the visitor is there and what they have seen. Only the
 * fact of input is used, never what was typed or what the page shows. Every
 * request is best effort.
 */
export function reportActivity(
  client: ChatClient,
  isOpen: () => boolean,
  latestShown: () => bigint,
) {
  let idle = false;
  let acked = 0n;
  let reported = presence();
  let idleTimer = setTimeout(becomeIdle, IDLE_AFTER_MS);

  function presence() {
    return { pageVisible: document.visibilityState === 'visible', idle };
  }
  function send(force = false) {
    const now = presence();
    if (force || now.pageVisible !== reported.pageVisible || now.idle !== reported.idle) {
      reported = now;
      void client.reportActivity(now).catch(() => {});
    }
  }
  function shown() {
    const seq = latestShown();
    if (document.visibilityState !== 'visible' || !isOpen() || seq <= acked) {
      return;
    }
    const previous = acked;
    acked = seq;
    void client.ackMessages({ seq }).catch(() => {
      acked = previous;
    });
  }
  function becomeIdle() {
    idle = true;
    send();
  }
  function input() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(becomeIdle, IDLE_AFTER_MS);
    idle = false;
    send();
  }
  function visibilityChanged() {
    send();
    shown();
  }

  const listening = { capture: true, passive: true };
  for (const type of INPUT_EVENTS) {
    window.addEventListener(type, input, listening);
  }
  document.addEventListener('visibilitychange', visibilityChanged);

  return {
    shown,
    /** After a reconnect the server no longer knows where the visitor is. */
    resend: () => send(true),
    stop() {
      clearTimeout(idleTimer);
      for (const type of INPUT_EVENTS) {
        window.removeEventListener(type, input, listening);
      }
      document.removeEventListener('visibilitychange', visibilityChanged);
    },
  };
}
