import { primaryLang } from '../../shared/i18n';

const english = {
  title: 'Chat',
  close: 'Close',
  you: 'You',
  agent: 'Support',
  name: 'Name',
  email: 'Email',
  message: 'Message',
  optional: '(optional)',
  start: 'Start chat',
  send: 'Send',
  leaveMessage: 'Send message',
  end: 'End chat',
  newChat: 'Start new chat',
  retry: 'Try again',
  notSent: 'Not sent',
  nameRequired: 'Enter your name.',
  emailInvalid: 'Enter a valid email address.',
  messageRequired: 'Write a message.',
  loading: 'Loading…',
  waiting: 'Waiting for an agent.',
  reconnecting: 'Reconnecting…',
  ended: 'This chat has ended.',
  offline: 'Nobody is available right now. Leave a message and we will reply by email.',
  sent: 'Message sent. We will reply by email.',
  busy: 'Our agents are busy. Your chat stays open.',
  askEmail: 'Leave your email so we can reply if you go.',
  saveEmail: 'Save email',
  failed: 'Something went wrong. Check your connection and try again.',
  messageRefused: 'That message could not be sent.',
};

export type ChatStrings = typeof english;

const german: ChatStrings = {
  title: 'Chat',
  close: 'Schließen',
  you: 'Du',
  agent: 'Support',
  name: 'Name',
  email: 'E-Mail',
  message: 'Nachricht',
  optional: '(optional)',
  start: 'Chat starten',
  send: 'Senden',
  leaveMessage: 'Nachricht senden',
  end: 'Chat beenden',
  newChat: 'Neuen Chat starten',
  retry: 'Erneut versuchen',
  notSent: 'Nicht gesendet',
  nameRequired: 'Bitte den Namen eingeben.',
  emailInvalid: 'Bitte eine gültige E-Mail-Adresse eingeben.',
  messageRequired: 'Bitte eine Nachricht schreiben.',
  loading: 'Wird geladen…',
  waiting: 'Warten auf eine Antwort.',
  reconnecting: 'Verbindung wird wiederhergestellt…',
  ended: 'Dieser Chat ist beendet.',
  offline: 'Gerade ist niemand erreichbar. Hinterlasse eine Nachricht, wir antworten per E-Mail.',
  sent: 'Nachricht gesendet. Wir antworten per E-Mail.',
  busy: 'Gerade ist viel los. Dein Chat bleibt offen.',
  askEmail: 'Hinterlasse deine E-Mail, damit wir dir auch später antworten können.',
  saveEmail: 'E-Mail speichern',
  failed: 'Etwas ist schiefgelaufen. Verbindung prüfen und erneut versuchen.',
  messageRefused: 'Diese Nachricht konnte nicht gesendet werden.',
};

export const chatStrings = (lang: string): ChatStrings =>
  primaryLang(lang) === 'de' ? german : english;

export const typingText = (lang: string, name: string): string =>
  primaryLang(lang) === 'de' ? `${name} schreibt…` : `${name} is typing…`;
