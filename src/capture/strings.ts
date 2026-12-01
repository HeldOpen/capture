import { primaryLang } from '../shared/i18n';
import { isRetryableStatus } from '../shared/transport';

const english = {
  title: 'Report a problem',
  notePlaceholder: 'What happened? What did you expect?',
  include: 'Include the last minute',
  record: 'Record a reproduction',
  recordAgain: 'Record again',
  reproAttached: 'Reproduction attached',
  recording: 'Recording',
  stop: 'Stop',
  submit: 'Send',
  retry: 'Try again',
  cancel: 'Cancel',
  sending: 'Sending…',
  sent: 'Sent. Thank you.',
  sentNoReplay: 'Sent without the recording (it could not be attached). Thank you.',
  noteRequired: 'Add a note or record a reproduction.',
  errorGeneric: 'Could not send. Check your connection and try again.',
  errorRate: 'Too many reports right now. Try again later.',
  errorTooLarge:
    'The report was too large. Try again to send it without the recording and screenshot.',
  errorRejected:
    "This report could not be accepted and cannot be sent from here. Please contact the site's support.",
  noteRequiredNoReplay:
    'The reproduction could not be attached. Add a note describing the problem.',
  noReplay: 'This browser cannot attach a recording; your note and screenshot will be sent.',
};

export type Strings = typeof english;

const german: Strings = {
  title: 'Problem melden',
  notePlaceholder: 'Was ist passiert? Was hast du erwartet?',
  include: 'Die letzte Minute anhängen',
  record: 'Ablauf aufnehmen',
  recordAgain: 'Erneut aufnehmen',
  reproAttached: 'Aufnahme angehängt',
  recording: 'Aufnahme läuft',
  stop: 'Stopp',
  submit: 'Senden',
  retry: 'Erneut versuchen',
  cancel: 'Abbrechen',
  sending: 'Wird gesendet…',
  sent: 'Gesendet. Danke.',
  sentNoReplay: 'Ohne Aufnahme gesendet (sie ließ sich nicht anhängen). Danke.',
  noteRequired: 'Bitte eine Notiz schreiben oder einen Ablauf aufnehmen.',
  errorGeneric: 'Senden fehlgeschlagen. Verbindung prüfen und erneut versuchen.',
  errorRate: 'Im Moment zu viele Meldungen. Bitte später erneut versuchen.',
  errorTooLarge:
    'Die Meldung war zu groß. Erneut versuchen sendet sie ohne Aufnahme und Screenshot.',
  errorRejected:
    'Diese Meldung wurde abgelehnt und kann von hier nicht gesendet werden. Bitte den Support der Seite kontaktieren.',
  noteRequiredNoReplay:
    'Die Aufnahme ließ sich nicht anhängen. Bitte eine Notiz zum Problem schreiben.',
  noReplay: 'Dieser Browser kann keine Aufnahme anhängen; Notiz und Screenshot werden gesendet.',
};

const catalogs: Record<string, Strings> = { en: english, de: german };

export function pickStrings(lang: string | null | undefined): Strings {
  return catalogs[primaryLang(lang)] ?? english;
}

/**
 * The text for a failed submit, from the HTTP status (0 = no readable response).
 * 413 and 429 have their own remedies; other retryable failures (network error,
 * 5xx) read as "could not send, try again"; anything else (400/403/404...) is a
 * rejection that retrying cannot fix.
 */
export function submitErrorMessage(strings: Strings, status: number): string {
  if (status === 429) {
    return strings.errorRate;
  }
  if (status === 413) {
    return strings.errorTooLarge;
  }
  return isRetryableStatus(status) ? strings.errorGeneric : strings.errorRejected;
}
