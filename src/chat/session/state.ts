import { timestampDate } from '@bufbuild/protobuf/wkt';
import {
  ChatAuthorKind,
  type ChatMessage,
  type WatchResponse,
} from '../api/gen/heldopen/v1/chat_pb';

export type ChatView =
  | 'loading'
  | 'offline'
  | 'prechat'
  | 'waiting'
  | 'live'
  | 'reconnecting'
  | 'ended'
  | 'error';

export type Line = {
  seq?: bigint;
  clientId?: string;
  from: 'visitor' | 'agent';
  name: string;
  body: string;
  at: Date;
  sending?: boolean;
  /** The chat ended before the server took it. */
  failed?: boolean;
  /** Sent or received while shown, not history: its bubble pops in. */
  fresh?: boolean;
};

export type ChatState = {
  view: ChatView;
  lines: Line[];
  /** Cursor of the live stream: only a message received on it moves it. */
  lastSeq: bigint;
  agentName: string;
  agentTyping: boolean;
};

export type ChatEvent =
  /** `live`: after the connection's backlog. */
  | { kind: 'watch'; event: WatchResponse['event']; live?: boolean }
  | { kind: 'queued'; line: Line }
  | { kind: 'sent'; message: ChatMessage; fresh?: boolean }
  | { kind: 'dropped'; clientId: string }
  | { kind: 'lost' }
  | { kind: 'show'; view: ChatView };

export const initialChat: ChatState = {
  view: 'loading',
  lines: [],
  lastSeq: 0n,
  agentName: '',
  agentTyping: false,
};

/** The views that follow the stream; the others are left only by a `show`. */
const STREAMING: readonly ChatView[] = ['loading', 'waiting', 'live', 'reconnecting'];

export function reduce(state: ChatState, event: ChatEvent): ChatState {
  switch (event.kind) {
    case 'watch':
      return applyFrame(state, event.event, event.live);
    case 'queued':
      return { ...state, lines: [...state.lines, event.line] };
    case 'sent':
      return { ...state, lines: withLine(state.lines, toLine(event.message, event.fresh)) };
    case 'dropped':
      return { ...state, lines: state.lines.filter((line) => line.clientId !== event.clientId) };
    case 'lost':
      return STREAMING.includes(state.view)
        ? { ...state, view: 'reconnecting', agentTyping: false }
        : state;
    case 'show':
      return event.view === 'ended' ? ended(state) : { ...state, view: event.view };
  }
}

function applyFrame(state: ChatState, event: WatchResponse['event'], live?: boolean): ChatState {
  switch (event.case) {
    case 'message': {
      if (event.value.seq <= state.lastSeq) {
        return state;
      }
      const line = toLine(event.value, live);
      return streaming({
        ...state,
        lines: withLine(state.lines, line),
        lastSeq: event.value.seq,
        agentTyping: line.from === 'agent' ? false : state.agentTyping,
      });
    }
    case 'agentJoined':
      // Repeated after every reconnect.
      return streaming(
        state.agentName === event.value.firstName
          ? state
          : { ...state, agentName: event.value.firstName },
      );
    case 'typing':
      return streaming(
        state.agentTyping === event.value.typing
          ? state
          : { ...state, agentTyping: event.value.typing },
      );
    case 'ended':
      return ended(state);
    default:
      return streaming(state);
  }
}

function ended(state: ChatState): ChatState {
  const lines = state.lines.map((line) =>
    line.sending ? { ...line, sending: false, failed: true } : line,
  );
  return { ...state, view: 'ended', lines, agentTyping: false };
}

/** A frame proves the stream is up; whether an agent has appeared picks the view. */
function streaming(state: ChatState): ChatState {
  if (!STREAMING.includes(state.view)) {
    return state;
  }
  const answered = state.agentName !== '' || state.lines.some((line) => line.from === 'agent');
  const view = answered ? 'live' : 'waiting';
  return state.view === view ? state : { ...state, view };
}

/** Replaces the same message if shown already; confirmed lines stay in seq order, pending last. */
function withLine(lines: Line[], line: Line): Line[] {
  const others = lines.filter(
    (other) => other.seq !== line.seq && (!line.clientId || other.clientId !== line.clientId),
  );
  const after = others.findIndex((other) => other.seq === undefined || other.seq > line.seq!);
  others.splice(after === -1 ? others.length : after, 0, line);
  return others;
}

function toLine(message: ChatMessage, fresh?: boolean): Line {
  return {
    fresh,
    seq: message.seq,
    clientId: message.clientMessageId || undefined,
    from: message.author === ChatAuthorKind.AGENT ? 'agent' : 'visitor',
    name: message.agentFirstName,
    body: message.body,
    at: message.createdAt ? timestampDate(message.createdAt) : new Date(),
  };
}
