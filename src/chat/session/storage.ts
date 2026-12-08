/** What survives a reload. Messages never do: the stream sends them again. */
export type StoredChat = {
  clientChatId: string;
  token?: string;
  /** Email of the identified person the chat belongs to; unset while anonymous. */
  owner?: string;
  hasEmail: boolean;
  /** A StartChat not yet confirmed by the stream; repeating it recovers a lost response. */
  start?: {
    name: string;
    email: string;
    message: string;
    clientMessageId: string;
    pageUrl: string;
    /** When the visitor sent it. */
    at: number;
  };
  outbox: { clientId: string; body: string }[];
  /** Last message the visitor had the panel open for; newer ones are unread. */
  seenSeq?: number;
  /** Over, but kept until the visitor has seen its last replies. */
  ended?: boolean;
  /** When the visitor first waited for an answer, by this browser's clock. */
  waitingSince?: number;
  /** Email of the identified visitor the server has been told about. */
  introduced?: string;
};

export type ChatStore = ReturnType<typeof chatStorage>;

export const newChat = (): StoredChat => ({
  clientChatId: crypto.randomUUID(),
  hasEmail: false,
  outbox: [],
});

/**
 * One chat per site in localStorage, shared by the site's tabs. `owner` is read
 * on every access: another person's chat reads as none. Where storage is
 * blocked, the chat lives in memory for this page.
 */
export function chatStorage(siteKey: string, owner: () => string | undefined) {
  const key = `ho-chat:${siteKey}`;
  const forgottenKey = `${key}:forgotten`;
  let memory: string | null = null;
  let blocked = false;
  const access = <T>(use: () => T): T | undefined => {
    try {
      return use();
    } catch {
      blocked = true;
      return undefined;
    }
  };
  return {
    /** The localStorage item, also the prefix of what the tabs share beside it. */
    key,
    /** Changes when a person is forgotten, for other tabs to hear of in a `storage` event. */
    forgottenKey,
    read(): StoredChat | null {
      const stored = access(() => localStorage.getItem(key));
      const chat = parse(blocked ? memory : (stored ?? null));
      return chat && (!chat.owner || chat.owner === owner()) ? chat : null;
    },
    /** Whether the stored chat is an identified person's, whoever is asking. */
    isOwned(): boolean {
      return Boolean(parse(access(() => localStorage.getItem(key)) ?? memory)?.owner);
    },
    write(chat: StoredChat): void {
      memory = JSON.stringify({ ...chat, owner: owner() });
      access(() => localStorage.setItem(key, memory!));
    },
    clear(): void {
      memory = null;
      access(() => localStorage.removeItem(key));
    },
    /** A logout or change of person: no tab may go on showing the chat. */
    forget(): void {
      this.clear();
      access(() => localStorage.setItem(forgottenKey, crypto.randomUUID()));
    },
  };
}

function parse(json: string | null): StoredChat | null {
  try {
    const chat = JSON.parse(json ?? 'null') as StoredChat | null;
    return typeof chat?.clientChatId === 'string' && Array.isArray(chat.outbox) ? chat : null;
  } catch {
    return null;
  }
}
