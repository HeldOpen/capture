import { primaryLang } from './i18n';
const en = {
  title: 'Feedback',
  capture: 'Report a problem',
  annotation: 'Annotate page',
  close: 'Close',
  leave: 'Leave feedback',
  chat: 'Chat',
  unread: 'new message',
};
const de: typeof en = {
  title: 'Feedback',
  capture: 'Problem melden',
  annotation: 'Seite kommentieren',
  close: 'Schließen',
  leave: 'Feedback geben',
  chat: 'Chat',
  unread: 'neue Nachricht',
};
export const launcherStrings = (lang: string): typeof en => (primaryLang(lang) === 'de' ? de : en);
