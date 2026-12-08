import type { ChatClient } from './api/client';
import { errorCode, isTransient } from './api/errors';
import { reportActivity } from './session/activity';
import { flushOutbox } from './session/outbox';
import { recoverToken } from './session/start';
import { streamTurn } from './session/tabs/stream-turn';
import type { ChatEvent, ChatState, Line } from './session/state';
import type { ChatStore } from './session/storage';
import { watchChat } from './session/watch';

/** How long a visitor waits for a first answer before hearing that agents are busy. */
const BUSY_AFTER_MS = 120_000;
/** A call can fail while nothing else will repeat it (rate limit), so it retries on its own. */
const RETRY_MS = 5_000;
/** The site or workspace switched chat off, which ends running chats. */
const SWITCHED_OFF = ['CHAT_FLAG_OFF', 'CHAT_SITE_DISABLED'];

/** What a running chat needs from whoever shows it. */
export type LiveView = {
  state(): ChatState;
  apply(event: ChatEvent): void;
  isOpen(): boolean;
  /** `busy` changed. */
  render(): void;
  onUnread(): void;
  onMessageRefused(): void;
  /** Storage no longer holds this chat: another tab changed it. */
  onReplaced(): void;
  onFailed(): void;
};

/**
 * One started chat, from connecting until it ends: the stream, the outbox,
 * activity reports and their timers. `stop` releases all of them.
 */
export class LiveChat {
  /** No agent has answered in time. */
  busy = false;
  readonly chatId: string;
  private stopped = false;
  private connected = false;
  private stream = new AbortController();
  private turn: ReturnType<typeof streamTurn> | undefined;
  /** False while another hidden tab has the stream. */
  private mayStream = false;
  private busyTimer: ReturnType<typeof setTimeout> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private recoverTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly activity: ReturnType<typeof reportActivity>;

  constructor(
    private readonly client: ChatClient,
    private readonly store: ChatStore,
    private readonly view: LiveView,
  ) {
    const chat = store.read()!;
    this.chatId = chat.clientChatId;
    this.activity = reportActivity(client, {
      tabsKey: store.key,
      isOpen: () => view.isOpen(),
      latestShown: () => view.state().lastSeq,
      readBefore: BigInt(chat.seenSeq ?? 0),
      onRead: (seq) => this.remember(seq),
    });
  }

  connect(): void {
    for (const { clientId, body } of this.store.read()?.outbox ?? []) {
      this.showPending(clientId, body);
    }
    this.waitForAnswer();
    this.turn = streamTurn(this.store.key, (mine) => {
      this.mayStream = mine;
      this.follow();
    });
    this.flush();
  }

  /** False if the message was not taken. */
  send(body: string): boolean {
    const chat = this.mine();
    if (!chat?.token) {
      this.view.onReplaced();
      return false;
    }
    const item = { clientId: crypto.randomUUID(), body };
    this.store.write({ ...chat, outbox: [...chat.outbox, item] });
    this.showPending(item.clientId, body);
    this.waitForAnswer();
    this.flush();
    return true;
  }

  /** What an open panel on a visible page shows counts as read. */
  seen(): void {
    this.activity.shown();
  }

  stop(): void {
    this.stopped = true;
    this.stream.abort();
    this.turn?.stop();
    this.activity.stop();
    clearTimeout(this.busyTimer);
    clearTimeout(this.retryTimer);
    clearTimeout(this.recoverTimer);
  }

  /** Over for good: shows it as ended, and forgets it once nothing in it is unread. */
  finish(): void {
    const chat = this.mine();
    this.stop();
    this.view.apply({ kind: 'show', view: 'ended' });
    if (!chat) {
      return;
    }
    const seen = BigInt(chat.seenSeq ?? 0);
    if (this.view.state().lines.some((line) => line.from === 'agent' && line.seq! > seen)) {
      this.store.write({ ...chat, ended: true, start: undefined, outbox: [] });
    } else {
      this.store.clear();
    }
  }

  /** The stored chat, if it is still this one: all tabs share the storage. */
  private mine() {
    const chat = this.store.read();
    return chat?.clientChatId === this.chatId ? chat : null;
  }

  private remember(seq: bigint): void {
    const chat = this.mine();
    if (chat?.ended && this.view.state().view === 'ended') {
      this.store.clear();
    } else if (chat) {
      this.store.write({ ...chat, seenSeq: Number(seq) });
    }
  }

  private follow(): void {
    const token = this.mine()?.token;
    this.stream.abort();
    this.stream = new AbortController();
    this.connected = false;
    if (!this.mayStream) {
      return;
    }
    void watchChat(
      this.client,
      () => this.view.state().lastSeq,
      (event) => this.received(event),
      (code) => void this.refused(code, token),
      this.stream.signal,
    );
  }

  private received(event: ChatEvent): void {
    const { lastSeq } = this.view.state();
    this.view.apply(event);
    if (event.kind !== 'watch') {
      this.connected = false;
      return;
    }
    if (!this.connected) {
      this.connected = true;
      this.confirmStart();
      this.activity.reconnected();
      this.flush();
    }
    if (event.event.case === 'ended') {
      this.finish();
    } else if (event.event.case === 'message' && event.event.value.seq > lastSeq) {
      this.arrived(this.view.state().lines.find((line) => line.seq === this.view.state().lastSeq)!);
    }
  }

  private arrived(line: Line): void {
    if (line.from === 'agent') {
      clearTimeout(this.busyTimer);
      this.busy = false;
      if (!this.view.isOpen() && line.seq! > BigInt(this.store.read()?.seenSeq ?? 0)) {
        this.view.onUnread();
      }
      this.view.render();
    }
    this.waitForAnswer();
    this.seen();
  }

  /** The stream answered with this chat's token, so StartChat need never be repeated. */
  private confirmStart(): void {
    const chat = this.mine();
    if (chat?.start) {
      this.store.write({ ...chat, start: undefined });
    }
  }

  private showPending(clientId: string, body: string): void {
    if (!this.view.state().lines.some((line) => line.clientId === clientId)) {
      const line = { clientId, from: 'visitor' as const, name: '', body, at: new Date() };
      this.view.apply({ kind: 'queued', line: { ...line, sending: true } });
    }
  }

  private waitForAnswer(): void {
    const { lines } = this.view.state();
    const first = lines.find((line) => line.from === 'visitor');
    if (!first || lines.some((line) => line.from === 'agent')) {
      return;
    }
    clearTimeout(this.busyTimer);
    if (!this.busy) {
      this.busyTimer = setTimeout(
        () => {
          this.busy = true;
          this.view.render();
        },
        Math.max(0, this.waitingSince() + BUSY_AFTER_MS - Date.now()),
      );
    }
  }

  /** Kept across page loads. The messages' own times are the server's, and its clock may differ. */
  private waitingSince(): number {
    const chat = this.mine();
    const since = chat?.waitingSince ?? Date.now();
    if (chat && !chat.waitingSince) {
      this.store.write({ ...chat, waitingSince: since });
    }
    return since;
  }

  private flush(): void {
    const chat = this.mine();
    if (!chat) {
      return;
    }
    const apply = (event: ChatEvent) => {
      if (this.stopped) {
        return;
      }
      this.view.apply(event);
      if (event.kind === 'dropped') {
        this.view.onMessageRefused();
      }
    };
    clearTimeout(this.retryTimer);
    flushOutbox(this.client, this.store, apply).catch((error) =>
      this.sendFailed(error, chat.token),
    );
  }

  private sendFailed(error: unknown, token: string | undefined): void {
    if (this.stopped) {
      return;
    }
    const code = errorCode(error);
    if (code === 'CHAT_SESSION_INVALID') {
      void this.refused(code, token);
    } else if (code !== 'CHAT_SESSION_ENDED') {
      // An ended chat is left to the stream, which still delivers the last replies.
      clearTimeout(this.retryTimer);
      this.retryTimer = setTimeout(() => this.flush(), RETRY_MS);
    }
  }

  private async refused(code: string | undefined, token: string | undefined): Promise<void> {
    if (SWITCHED_OFF.includes(code ?? '')) {
      this.finish();
      return;
    }
    if (code !== 'CHAT_SESSION_INVALID') {
      this.fail();
      return;
    }
    try {
      const recovered = await recoverToken(this.client, this.store, this.chatId, token);
      if (this.stopped) {
        return;
      }
      if (recovered) {
        this.follow();
        this.flush();
      } else if (this.store.read()?.token) {
        this.view.onReplaced();
      } else {
        this.finish();
      }
    } catch (error) {
      if (this.stopped) {
        return;
      }
      if (!isTransient(errorCode(error))) {
        this.fail();
        return;
      }
      this.view.apply({ kind: 'lost' });
      clearTimeout(this.recoverTimer);
      this.recoverTimer = setTimeout(() => void this.refused(code, token), RETRY_MS);
    }
  }

  private fail(): void {
    this.stop();
    this.view.onFailed();
  }
}
