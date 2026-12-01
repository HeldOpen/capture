import type { WidgetUser } from '../types';
import type { LogSummary } from '../shared/summary';
import { contextJson, ingestUrl, px } from '../shared/transport';

export const MAX_REPLAY_BYTES = 20 * 1024 * 1024;

export type CapturePayload = {
  note: string;
  user: WidgetUser;
  pageUrl: string;
  userAgent: string;
  viewport: { w: number; h: number };
  locale: string;
  hostContext: Record<string, string>;
  summary: LogSummary;
  replay: Blob | null;
  replayDurationMs: number;
  screenshot: Blob | null;
};

/** status 0 = the request never got a readable response (network error, or a connection reset mid-upload). */
export type SubmitResult = { ok: true; captureId: string } | { ok: false; status: number };

export function buildForm(payload: CapturePayload): FormData {
  const form = new FormData();
  form.set('note', payload.note);
  form.set(
    'identity',
    JSON.stringify({ email: payload.user.email, name: payload.user.name ?? '' }),
  );
  form.set('context', contextJson(payload));
  form.set('summary', JSON.stringify(payload.summary));
  if (payload.replay) {
    form.set('replay', payload.replay, 'replay.json.gz');
    form.set('replayDurationMs', String(px(payload.replayDurationMs)));
  }
  if (payload.screenshot) {
    form.set('screenshot', payload.screenshot, 'screenshot.png');
  }
  return form;
}

/**
 * One multipart POST. credentials: "omit" — the endpoint is keyed, not
 * session-authenticated, and must never receive the host app's cookies. No
 * custom headers, so the browser sends it as a CORS "simple request".
 */
export async function submitCapture(
  baseUrl: string,
  siteKey: string,
  form: FormData,
  fetchImpl: typeof fetch = fetch,
): Promise<SubmitResult> {
  let response: Response;
  try {
    response = await fetchImpl(ingestUrl(baseUrl, siteKey), {
      method: 'POST',
      body: form,
      credentials: 'omit',
      mode: 'cors',
    });
  } catch {
    return { ok: false, status: 0 };
  }
  if (response.status !== 201) {
    return { ok: false, status: response.status };
  }
  // The capture exists now; an unreadable body must not read as a failure, or a retry would file it twice.
  try {
    const body = (await response.json()) as { captureId?: string };
    return { ok: true, captureId: body.captureId ?? '' };
  } catch {
    return { ok: true, captureId: '' };
  }
}
