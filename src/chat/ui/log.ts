import type { Line } from '../session/state';
import { element, setText } from './elements';
import type { ChatStrings } from './strings';

/** A pause this long starts a new group of bubbles, under its own time. */
const PAUSE_MS = 5 * 60_000;
/** Zoomed pages leave fractional scroll positions just short of the end. */
const BOTTOM_SLACK_PX = 4;

const startsAfterPause = (previous: Line | undefined, line: Line) =>
  !previous || line.at.getTime() - previous.at.getTime() >= PAUSE_MS;

const sameGroup = (first: Line | undefined, second: Line | undefined) =>
  second !== undefined &&
  first?.from === second.from &&
  first.name === second.name &&
  !startsAfterPause(first, second);

/** The time of day, with the date for a line from before today. */
function timeLabel(at: Date): string {
  const clock = { hour: '2-digit', minute: '2-digit' } as const;
  return at.toDateString() === new Date().toDateString()
    ? at.toLocaleTimeString([], clock)
    : at.toLocaleString([], { month: 'short', day: 'numeric', ...clock });
}

/**
 * The transcript, a polite live region. A line keeps its node for life, so only
 * new lines are announced. It stays at the newest line until the reader scrolls
 * away, and again once they return or a line arrives.
 */
export class MessageLog {
  readonly root = element('div', 'log');
  private nodes = new Map<string, HTMLElement>();
  private atBottom = true;
  /** Where we last scrolled to, unset once the reader moves away from it. */
  private pinnedTop: number | undefined;

  constructor(private readonly strings: ChatStrings) {
    this.root.setAttribute('role', 'log');
    this.root.setAttribute('aria-live', 'polite');
    // Scrollable regions must be reachable by keyboard.
    this.root.tabIndex = 0;
    this.root.addEventListener('scroll', () => this.readScroll());
    // The log shrinks as its neighbours appear or grow, and has no size while hidden.
    // jsdom has no ResizeObserver.
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => this.stickToBottom()).observe(this.root);
    }
  }

  show(lines: readonly Line[]): void {
    const previous = this.nodes;
    this.nodes = new Map();
    let added = false;
    lines.forEach((line, index) => {
      // A visitor line is keyed by its own id before and after the server confirms it.
      const key = line.clientId ?? String(line.seq);
      const node = previous.get(key) ?? this.build(line);
      added ||= !previous.has(key);
      node.toggleAttribute('data-sending', line.sending === true);
      if (line.failed && !node.querySelector('[data-role=not-sent]')) {
        node.append(element('span', 'not-sent', this.strings.notSent));
      }
      // The server's line replaces the optimistic one, with its own time.
      const time = node.querySelector('time')!;
      time.dateTime = line.at.toISOString();
      setText(time, timeLabel(line.at));
      node.toggleAttribute('data-time', startsAfterPause(lines[index - 1], line));
      node.toggleAttribute('data-first', !sameGroup(lines[index - 1], line));
      node.toggleAttribute('data-last', !sameGroup(line, lines[index + 1]));
      this.nodes.set(key, node);
      previous.delete(key);
      if (this.root.children[index] !== node) {
        this.root.insertBefore(node, this.root.children[index] ?? null);
      }
    });
    for (const node of previous.values()) {
      node.remove();
    }
    this.atBottom ||= added;
    this.stickToBottom();
  }

  /** Does nothing visible while hidden; the resize on reveal finishes it. */
  scrollToNewest(): void {
    this.atBottom = true;
    this.stickToBottom();
  }

  private stickToBottom(): void {
    if (this.atBottom) {
      this.root.scrollTop = this.root.scrollHeight;
      this.pinnedTop = this.root.scrollTop;
    }
  }

  private readScroll(): void {
    const { scrollTop, scrollHeight, clientHeight } = this.root;
    // Our own scroll is reported a frame late, when the log may have shrunk again.
    if (scrollTop !== this.pinnedTop) {
      this.pinnedTop = undefined;
      this.atBottom = scrollHeight - scrollTop - clientHeight <= BOTTOM_SLACK_PX;
    }
  }

  private build(line: Line): HTMLElement {
    const node = element('div', 'line');
    node.setAttribute('data-from', line.from);
    const who = element('span', 'who');
    who.textContent = line.from === 'visitor' ? this.strings.you : line.name || this.strings.agent;
    node.append(element('time', 'time'), who, element('p', 'body', line.body));
    // A closed panel would replay it on opening, as would an attribute left behind.
    if (line.fresh && !this.root.closest('[hidden]')) {
      node.setAttribute('data-pop', '');
      node.addEventListener('animationend', () => node.removeAttribute('data-pop'));
    }
    return node;
  }
}
