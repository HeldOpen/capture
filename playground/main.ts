import { destroy, getState, identify, init, open, setContext, subscribe } from '../src/index';
import type { WidgetMode, WidgetState } from '../src/types';
import './style.css';

const featureSelect = document.querySelector<HTMLSelectElement>('#features')!;
const reportButton = document.querySelector<HTMLButtonElement>('#report')!;
const annotateButton = document.querySelector<HTMLButtonElement>('#annotate')!;
const statusOutput = document.querySelector<HTMLOutputElement>('#status')!;
const connectionMessage = document.querySelector<HTMLParagraphElement>('#connection')!;
const taskButton = document.querySelector<HTMLButtonElement>('#counter')!;
const siteKey = import.meta.env.VITE_CAPTURE_SITE_KEY?.trim() || 'hoc_example';

connectionMessage.textContent =
  siteKey === 'hoc_example'
    ? 'Demo site key. Set VITE_CAPTURE_SITE_KEY to your Held Open site key to test sending reports.'
    : 'Connected to app.heldopen.com. Allow this page’s origin on your capture site to test sending.';

function renderState(state: WidgetState): void {
  statusOutput.textContent = `${state.mode ?? 'none'} · ${state.status}`;
  featureSelect.disabled = state.status === 'submitting';
}

function configure(): void {
  const enabledFeatures: WidgetMode[] =
    featureSelect.value === 'both'
      ? ['capture', 'annotation']
      : [featureSelect.value as WidgetMode];
  destroy();
  init({ siteKey, features: enabledFeatures, position: 'bottom-right' });
  identify({ email: 'reviewer@example.com', name: 'Example reviewer' });
  setContext({ example: 'vite-playground' });
  reportButton.disabled = !enabledFeatures.includes('capture');
  annotateButton.disabled = !enabledFeatures.includes('annotation');
}

featureSelect.addEventListener('change', configure);
reportButton.addEventListener('click', () => open('capture'));
annotateButton.addEventListener('click', () => open('annotation'));
let taskCount = 0;
taskButton.addEventListener('click', () => {
  taskCount += 1;
  taskButton.textContent = `Add a task · ${taskCount}`;
});

const unsubscribe = subscribe(renderState);
renderState(getState());
configure();

import.meta.hot?.dispose(() => {
  unsubscribe();
  destroy();
});
