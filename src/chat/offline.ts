import { sanitizeUrl } from '../shared/network';
import { buildForm, type SubmitResult, submitCapture } from '../shared/report';
import type { VisitorEntry } from './ui/form';

/** With nobody to chat with, the message becomes an ordinary report, answered by email. */
export function leaveMessage(
  baseUrl: string,
  siteKey: string,
  entry: VisitorEntry,
  hostContext: Record<string, string>,
): Promise<SubmitResult> {
  const form = buildForm({
    note: entry.message,
    user: { email: entry.email, name: entry.name },
    pageUrl: sanitizeUrl(location.href, location.href),
    userAgent: navigator.userAgent,
    viewport: { w: window.innerWidth, h: window.innerHeight },
    locale: navigator.language,
    hostContext,
    summary: { console: [], requests: [] },
    replay: null,
    replayDurationMs: 0,
    screenshot: null,
  });
  return submitCapture(baseUrl, siteKey, form);
}
