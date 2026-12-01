import { primaryLang } from '../../shared/i18n';

// Annotation copy stays in the feature's lazy chunk.
const en = {
  toolbar: 'Annotation mode',
  pick: 'Pick',
  pickHint: 'Click an element to pin it. Alt+click uses the page; Esc stops.',
  send: 'Send ({n})',
  sending: 'Sending…',
  sent: 'Sent. A teammate assigns the review to whoever works on it.',
  list: 'Pins',
  exit: 'Exit annotation mode',
  endReview: 'End review',
  comment: 'Comment',
  commentPlaceholder: 'What should change here?',
  save: 'Save',
  cancel: 'Cancel',
  close: 'Close',
  delete: 'Delete',
  privateArea: 'Private area',
  privateRefused: "This area is private and can't be pinned.",
  frame: 'iframe: pin the frame (contents not supported)',
  queued: 'Queued',
  statusSent: 'Sent',
  resolved: 'Resolved: {note}',
  wontfix: "Won't fix: {note}",
  onOtherPage: 'on {path}',
  empty: 'No pins yet. Press Pick, then click something on the page.',
  sendFailed: 'Could not send. Your pins are kept; try again.',
  sendRateLimited: 'Too many sends right now. Try again in a few minutes.',
  sendTooLarge: 'Too much at once: send fewer pins.',
  sendRejected: 'These pins were not accepted. The site may not allow annotations.',
  pinLabel: 'Pin {n}',
  queuedPin: 'Queued pin',
  leaveWarning: 'You have pins that were not sent.',
};

export type AnnotationStrings = typeof en;

const de: AnnotationStrings = {
  toolbar: 'Anmerkungsmodus',
  pick: 'Auswählen',
  pickHint: 'Ein Element anklicken, um es zu markieren. Alt+Klick bedient die Seite; Esc beendet.',
  send: 'Senden ({n})',
  sending: 'Wird gesendet…',
  sent: 'Gesendet. Jemand im Team weist die Prüfung der Person zu, die sie bearbeitet.',
  list: 'Markierungen',
  exit: 'Anmerkungsmodus verlassen',
  endReview: 'Prüfung beenden',
  comment: 'Kommentar',
  commentPlaceholder: 'Was soll sich hier ändern?',
  save: 'Speichern',
  cancel: 'Abbrechen',
  close: 'Schließen',
  delete: 'Löschen',
  privateArea: 'Privater Bereich',
  privateRefused: 'Dieser Bereich ist privat und kann nicht markiert werden.',
  frame: 'iframe: markiert den Rahmen (Inhalt nicht unterstützt)',
  queued: 'Wartet',
  statusSent: 'Gesendet',
  resolved: 'Erledigt: {note}',
  wontfix: 'Wird nicht geändert: {note}',
  onOtherPage: 'auf {path}',
  empty: 'Noch keine Markierungen. Auswählen drücken und etwas auf der Seite anklicken.',
  sendFailed: 'Senden fehlgeschlagen. Die Markierungen bleiben erhalten; bitte erneut versuchen.',
  sendRateLimited: 'Gerade zu viele Sendungen. Bitte in ein paar Minuten erneut versuchen.',
  sendTooLarge: 'Zu viel auf einmal: weniger Markierungen senden.',
  sendRejected:
    'Diese Markierungen wurden nicht angenommen. Die Seite erlaubt eventuell keine Anmerkungen.',
  pinLabel: 'Markierung {n}',
  queuedPin: 'Wartende Markierung',
  leaveWarning: 'Es gibt Markierungen, die noch nicht gesendet wurden.',
};

export function annotationStrings(lang: string | null | undefined): AnnotationStrings {
  return primaryLang(lang) === 'de' ? de : en;
}

export function fmt(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? ''));
}
