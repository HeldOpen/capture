import { primaryLang } from './i18n';
const en = {
  title: 'Feedback',
  capture: 'Report a problem',
  annotation: 'Annotate page',
  close: 'Close',
  leave: 'Leave feedback',
};
const de: typeof en = {
  title: 'Feedback',
  capture: 'Problem melden',
  annotation: 'Seite kommentieren',
  close: 'Schließen',
  leave: 'Feedback geben',
};
export const launcherStrings = (lang: string): typeof en => (primaryLang(lang) === 'de' ? de : en);
