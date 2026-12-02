import type { WidgetState } from '../../src/types';
import { buildControls, type ControlActions } from './controls';
import { type FlowInputs, classify, scanDom } from './data-flow';
import { el } from './dom';
import { type MockLog, fetchMockLog } from './mock-client';
import { REDACTION_LABELS } from './redaction';
import { renderRequests } from './requests';
import type { Settings } from './settings';
import './inspector.css';

const LOG_POLL_MS = 1000;
const STORAGE_PREFIXES = ['ho-annotate'];

export type InspectorData = {
  widget: WidgetState;
  buffer: FlowInputs['buffer'];
  summary: FlowInputs['summary'];
};

export type Inspector = { update(data: InspectorData): void };

export function mountInspector(
  root: HTMLElement,
  initial: Settings,
  showLayer: boolean,
  actions: ControlActions,
  initialData: InspectorData,
): Inspector {
  let data = initialData;
  let log: MockLog | null = null;
  let tab: 'inspector' | 'flow' = 'inspector';

  const status = el('p', { className: 'insp-status', role: 'status' });
  const stats = el('div', {});
  const requests = el('div', {});
  const unavailable = el(
    'p',
    { className: 'insp-muted', hidden: true },
    'Mock ingest unavailable in this build. Run pnpm dev to use it.',
  );
  const inspectorTab = el(
    'section',
    {},
    status,
    buildControls(initial, showLayer, actions),
    unavailable,
    stats,
    el('h3', {}, 'Uploads'),
    requests,
  );
  const flowTab = el('section', { hidden: true });

  const tabButtons = (['inspector', 'flow'] as const).map((id) => {
    const button = el(
      'button',
      { type: 'button', role: 'tab' },
      id === 'inspector' ? 'Inspector' : 'Data flow',
    );
    button.addEventListener('click', () => {
      tab = id;
      render();
    });
    return [id, button] as const;
  });

  root.replaceChildren(
    el(
      'div',
      { className: 'insp-tabs', role: 'tablist' },
      ...tabButtons.map(([, button]) => button),
    ),
    inspectorTab,
    flowTab,
  );

  function render(): void {
    for (const [id, button] of tabButtons) {
      button.setAttribute('aria-selected', String(id === tab));
    }
    inspectorTab.hidden = tab !== 'inspector';
    flowTab.hidden = tab !== 'flow';
    status.textContent = `Widget: ${data.widget.mode ?? 'none'} · ${data.widget.status}`;
    unavailable.hidden = log !== null;
    stats.replaceChildren(statsView(data));
    requests.replaceChildren(renderRequests(log?.entries ?? []));
    flowTab.replaceChildren(flowView(data, log));
  }

  const poll = async () => {
    log = await fetchMockLog();
    render();
  };
  void poll();
  setInterval(poll, LOG_POLL_MS);
  render();

  return {
    update(next) {
      data = next;
      render();
    },
  };
}

function statsView(data: InspectorData): HTMLElement {
  const { buffer, summary } = data;
  return el(
    'dl',
    { className: 'insp-stats' },
    ...stat(
      'Replay buffer',
      buffer ? `${buffer.segments} segment(s) · ${buffer.events} events` : 'waiting for recorder',
    ),
    ...stat('Console warnings/errors', summary ? String(summary.console) : '–'),
    ...stat('Failed requests', summary ? String(summary.requests) : '–'),
  );
}

function stat(label: string, value: string): [HTMLElement, HTMLElement] {
  return [el('dt', {}, label), el('dd', {}, value)];
}

function flowView(data: InspectorData, log: MockLog | null): HTMLElement {
  const dom = scanDom(document.getElementById('dashboard') ?? document);
  const rows = classify({
    lastSent: [...(log?.entries ?? [])].reverse().find((entry) => entry.status === 201) ?? null,
    buffer: data.buffer,
    summary: data.summary,
    storageKeys: storageKeys(),
    dom,
  });
  const table = el(
    'table',
    { className: 'insp-flow' },
    el('thead', {}, el('tr', {}, el('th', {}, 'Item'), el('th', {}, 'Where'), el('th', {}, 'Why'))),
  );
  const body = el('tbody', {});
  for (const row of rows) {
    const label = { sent: 'Sent', local: 'Stays local', redacted: 'Redacted' }[row.where];
    body.append(
      el(
        'tr',
        {},
        el('td', {}, row.size ? `${row.item} (${row.size})` : row.item),
        el('td', {}, el('span', { className: `insp-badge insp-${row.where}` }, label)),
        el('td', {}, row.reason),
      ),
    );
  }
  table.append(body);
  return el(
    'div',
    {},
    legend(dom),
    el(
      'p',
      { className: 'insp-muted' },
      'Sent rows come from what the mock endpoint last received. Local rows are what the widget is holding right now.',
    ),
    table,
  );
}

function storageKeys(): string[] {
  const keys: string[] = [];
  for (const storage of [localStorage, sessionStorage]) {
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (key && STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix))) {
        keys.push(key);
      }
    }
  }
  return keys;
}

/** Key for the redaction layer drawn over the page: same labels, same border styles. */
function legend(counts: ReturnType<typeof scanDom>): HTMLElement {
  const entries: [keyof typeof REDACTION_LABELS, number][] = [
    ['blocked', counts.blocked],
    ['password', counts.passwords],
    ['field', counts.fields],
    ['text', counts.maskedText],
  ];
  return el(
    'ul',
    { className: 'insp-legend', ariaLabel: 'Redaction layer key' },
    ...entries.map(([kind, count]) =>
      el(
        'li',
        {},
        el('span', { className: `insp-key insp-key-${kind}` }),
        `${REDACTION_LABELS[kind]} · ${count}`,
      ),
    ),
  );
}
