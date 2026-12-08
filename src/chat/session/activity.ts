import type { ChatClient } from '../api/client';
import { tabsInUse } from './tabs/in-use';

const IDLE_AFTER_MS = 120_000;
/** A failed ack gets a reply emailed although it was read, so it is soon tried again. */
const ACK_RETRY_MS = 10_000;
const INPUT_EVENTS = ['pointerdown', 'keydown', 'scroll'];

/**
 * Tells the agent whether the visitor is there and what they have seen. Only the
 * fact of input is used, never what was typed or what the page shows. Every
 * request is best effort.
 *
 * The server keeps one presence per chat, so a hidden or idle tab says nothing
 * while another tab is in use.
 */
export function reportActivity(
  client: ChatClient,
  chat: {
    tabsKey: string;
    isOpen(): boolean;
    latestShown(): bigint;
    /** What an earlier page load showed; its ack may never have arrived. */
    readBefore: bigint;
    onRead(seq: bigint): void;
  },
) {
  const tabs = tabsInUse(chat.tabsKey);
  let idle = false;
  let read = chat.readBefore;
  let acked = 0n;
  let stopped = false;
  let ackTimer: ReturnType<typeof setTimeout> | undefined;
  let reported = presence();
  let idleTimer = setTimeout(becomeIdle, IDLE_AFTER_MS);
  claim(reported);

  function presence() {
    return { pageVisible: document.visibilityState === 'visible', idle };
  }
  function claim(now: ReturnType<typeof presence>): boolean {
    const inUse = now.pageVisible && !now.idle;
    if (inUse) {
      tabs.mark(Date.now() + IDLE_AFTER_MS);
    } else {
      tabs.release();
    }
    return inUse;
  }
  function send(force = false) {
    const now = presence();
    const inUse = claim(now);
    if (force || now.pageVisible !== reported.pageVisible || now.idle !== reported.idle) {
      reported = now;
      if (inUse || !tabs.others()) {
        void client.reportActivity(now).catch(() => {});
      }
    }
  }
  function shown() {
    if (document.visibilityState === 'visible' && chat.isOpen()) {
      const seq = chat.latestShown();
      chat.onRead(seq);
      read = seq > read ? seq : read;
      ack();
    }
  }
  function ack() {
    clearTimeout(ackTimer);
    if (read <= acked) {
      return;
    }
    const previous = acked;
    acked = read;
    void client.ackMessages({ seq: acked }).catch(() => {
      acked = previous;
      if (!stopped) {
        ackTimer = setTimeout(ack, ACK_RETRY_MS);
      }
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
    /** The server no longer knows where the visitor is, and may have missed an ack. */
    reconnected() {
      send(true);
      ack();
    },
    stop() {
      stopped = true;
      tabs.release();
      clearTimeout(idleTimer);
      clearTimeout(ackTimer);
      for (const type of INPUT_EVENTS) {
        window.removeEventListener(type, input, listening);
      }
      document.removeEventListener('visibilitychange', visibilityChanged);
    },
  };
}
