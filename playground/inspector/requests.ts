import type { MockEntry } from '../mock/parse';
import { el } from './dom';
import { formatBytes } from './data-flow';

export function renderRequests(entries: MockEntry[]): HTMLElement {
  if (entries.length === 0) {
    return el(
      'p',
      { className: 'insp-muted' },
      'No uploads yet. Submit a report to see what arrives.',
    );
  }
  const list = el('ul', { className: 'insp-requests' });
  for (const entry of [...entries].reverse()) {
    const ok = entry.status === 201;
    const summary = el(
      'summary',
      {},
      el(
        'span',
        { className: ok ? 'insp-badge insp-ok' : 'insp-badge insp-bad' },
        ok ? 'Received' : `Failed ${entry.status}`,
      ),
      ` ${new Date(entry.at).toLocaleTimeString()} · ${describe(entry)}`,
    );
    list.append(
      el('li', {}, el('details', {}, summary, el('pre', {}, JSON.stringify(entry, null, 2)))),
    );
  }
  return list;
}

function describe(entry: MockEntry): string {
  const parts = [entry.replay ? `replay ${formatBytes(entry.replay.bytes)}` : 'no replay'];
  if (entry.screenshot) {
    parts.push(`screenshot ${formatBytes(entry.screenshot.bytes)}`);
  }
  if (entry.parseError) {
    parts.push(`parse error: ${entry.parseError}`);
  }
  return parts.join(', ');
}
