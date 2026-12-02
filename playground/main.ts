import { destroy, getState, identify, init, open, setContext, subscribe } from '../src/index';
import { type ProbeEvent, setProbe } from '../src/debug-probe';
import { mountDashboard } from './dashboard/dashboard';
import { type InspectorData, mountInspector } from './inspector/inspector';
import { MOCK_SITE_KEY, type Settings, featureList, parseContext } from './inspector/settings';
import './app.css';

const settings: Settings = {
  features: 'both',
  backend: 'mock',
  realSiteKey: import.meta.env.VITE_CAPTURE_SITE_KEY?.trim() ?? '',
  identified: true,
  contextJson: '{"playground":"true"}',
};
const REAL_BASE_URL = 'https://app.heldopen.com';

const data: InspectorData = { widget: getState(), buffer: null, summary: null };

mountDashboard(document.getElementById('dashboard')!);
const inspector = mountInspector(
  document.getElementById('inspector')!,
  settings,
  { onSettings: (next) => configure(next), openWidget: (mode) => open(mode) },
  data,
);

function configure(next: Settings): void {
  Object.assign(settings, next);
  const real = settings.backend === 'real';
  destroy();
  if (real && !settings.realSiteKey) {
    return; // nothing to send to yet; the controls stay usable
  }
  init({
    siteKey: real ? settings.realSiteKey : MOCK_SITE_KEY,
    baseUrl: real ? REAL_BASE_URL : `${location.origin}/mock`,
    features: featureList(settings.features),
    position: 'bottom-left',
  });
  setContext(parseContext(settings.contextJson) ?? {});
  identify(
    settings.identified ? { email: 'reviewer@example.com', name: 'Playground reviewer' } : null,
  );
}

setProbe((event: ProbeEvent) => {
  if (event.topic === 'buffer') {
    data.buffer = { segments: event.segments, events: event.events, bytes: event.bytes };
  } else {
    data.summary = { console: event.console, requests: event.requests };
  }
  inspector.update({ ...data });
});
const unsubscribe = subscribe((widget) => {
  data.widget = widget;
  inspector.update({ ...data });
});

configure(settings);

import.meta.hot?.dispose(() => {
  unsubscribe();
  setProbe(null);
  destroy();
});
