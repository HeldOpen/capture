import type { WidgetMode } from '../../src/types';
import type { MockConfig } from '../mock/plugin';
import { el } from './dom';
import { clearMockLog, setMockConfig } from './mock-client';
import { type Settings, parseContext } from './settings';

export type ControlActions = {
  onSettings(settings: Settings): void;
  onRedactionLayer(visible: boolean): void;
  openWidget(mode: WidgetMode): void;
};

/** Built once so typing in a field is never interrupted by a re-render. */
export function buildControls(
  initial: Settings,
  showLayer: boolean,
  actions: ControlActions,
): HTMLElement {
  let settings = initial;
  const apply = (patch: Partial<Settings>) => {
    settings = { ...settings, ...patch };
    actions.onSettings(settings);
  };

  const features = select(
    'Features',
    [
      ['both', 'Capture and annotation'],
      ['capture', 'Capture only'],
      ['annotation', 'Annotation only'],
      ['chat', 'Chat only'],
      ['all', 'Capture, annotation and chat'],
    ],
    settings.features,
    (value) => apply({ features: value as Settings['features'] }),
  );

  const backend = select(
    'Send reports to',
    [
      ['mock', 'Local mock (no account)'],
      ['real', 'app.heldopen.com (site key)'],
    ],
    settings.backend,
    (value) => apply({ backend: value as Settings['backend'] }),
  );

  const launcher = select(
    'Launcher',
    [
      ['floating', 'Floating in the corner'],
      ['embedded', 'Leave feedback button in the sidebar'],
    ],
    settings.launcher,
    (value) => apply({ launcher: value as Settings['launcher'] }),
  );

  const layer = el('input', { type: 'checkbox', checked: showLayer });
  layer.addEventListener('change', () => actions.onRedactionLayer(layer.checked));

  const siteKey = el('input', { value: settings.realSiteKey, placeholder: 'hoc_YOUR_SITE_KEY' });
  siteKey.addEventListener('change', () => apply({ realSiteKey: siteKey.value.trim() }));

  const identified = el('input', { type: 'checkbox', checked: settings.identified });
  identified.addEventListener('change', () => apply({ identified: identified.checked }));

  const contextError = el(
    'p',
    { className: 'insp-error', hidden: true },
    'Context must be a JSON object.',
  );
  const context = el('textarea', { rows: 3, value: settings.contextJson, spellcheck: false });
  context.addEventListener('change', () => {
    const valid = parseContext(context.value) !== null;
    contextError.hidden = valid;
    if (valid) {
      apply({ contextJson: context.value });
    }
  });

  const fault = select(
    'Mock response',
    [
      ['201', 'Accept (201)'],
      ['429', 'Rate limited (429)'],
      ['500', 'Server error (500)'],
    ],
    '201',
    () => pushFault(),
  );
  const latency = select(
    'Mock latency',
    [
      ['0', 'None'],
      ['1500', '1.5 s'],
      ['5000', '5 s'],
    ],
    '0',
    () => pushFault(),
  );
  function pushFault() {
    void setMockConfig({
      status: Number(fault.querySelector('select')!.value) as MockConfig['status'],
      latencyMs: Number(latency.querySelector('select')!.value),
    });
  }

  const report = el('button', { type: 'button' }, 'Open report');
  report.addEventListener('click', () => actions.openWidget('capture'));
  const annotate = el('button', { type: 'button' }, 'Open annotation');
  annotate.addEventListener('click', () => actions.openWidget('annotation'));
  const chat = el('button', { type: 'button' }, 'Open chat');
  chat.addEventListener('click', () => actions.openWidget('chat'));
  const clear = el('button', { type: 'button' }, 'Clear upload log');
  clear.addEventListener('click', () => void clearMockLog());

  return el(
    'form',
    { className: 'insp-controls', onsubmit: (event: Event) => event.preventDefault() },
    features,
    backend,
    launcher,
    el('label', {}, 'Site key (real backend)', siteKey),
    el('label', { className: 'insp-inline' }, identified, 'Identify the reporter'),
    el('label', { className: 'insp-inline' }, layer, 'Show redaction layer'),
    el('label', {}, 'Host context (JSON)', context),
    contextError,
    fault,
    latency,
    el('div', { className: 'insp-row' }, report, annotate, chat, clear),
  );
}

function select(
  label: string,
  options: [string, string][],
  value: string,
  onChange: (value: string) => void,
): HTMLLabelElement {
  const control = el(
    'select',
    {},
    ...options.map(([id, text]) => el('option', { value: id, selected: id === value }, text)),
  );
  control.addEventListener('change', () => onChange(control.value));
  return el('label', {}, label, control);
}
