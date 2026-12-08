import type { Line } from '../session/state';
import { element } from './elements';
import type { ChatStrings } from './strings';

/**
 * The transcript, a polite live region. A line keeps its node for life, so only
 * new lines are announced.
 */
export class MessageLog {
  readonly root = element('div', 'log');
  private nodes = new Map<string, HTMLElement>();

  constructor(private readonly strings: ChatStrings) {
    this.root.setAttribute('role', 'log');
    this.root.setAttribute('aria-live', 'polite');
    // Scrollable regions must be reachable by keyboard.
    this.root.tabIndex = 0;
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
      this.nodes.set(key, node);
      previous.delete(key);
      if (this.root.children[index] !== node) {
        this.root.insertBefore(node, this.root.children[index] ?? null);
      }
    });
    for (const node of previous.values()) {
      node.remove();
    }
    if (added) {
      this.scrollToNewest();
    }
  }

  /** Does nothing while hidden, so whoever reveals the log calls it again. */
  scrollToNewest(): void {
    this.root.scrollTop = this.root.scrollHeight;
  }

  private build(line: Line): HTMLElement {
    const node = element('div', 'line');
    node.setAttribute('data-from', line.from);
    const who = element('span', 'who');
    who.textContent = line.from === 'visitor' ? this.strings.you : line.name || this.strings.agent;
    const time = element('time', 'time');
    time.dateTime = line.at.toISOString();
    time.textContent = line.at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    node.append(who, time, element('p', 'body', line.body));
    return node;
  }
}
