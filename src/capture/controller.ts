import { probe, probeActive } from '../debug-probe';
import { ingestUrl, isRetryableStatus } from '../shared/transport';
import { SegmentBuffer } from './buffer';
import { pickStrings, submitErrorMessage, type Strings } from './strings';
import type { Recorder } from './recorder';
import { captureScreenshot } from './screenshot';
import { SummaryLog, type LogSummary } from '../shared/summary';
import type { WidgetStatus, WidgetPosition, WidgetUser, CaptureOptions } from '../types';
import type { ReplayEvent } from './types';
import { CaptureUi } from './ui/index';
import { buildForm, submitCapture, type SubmitResult } from '../shared/report';
import { compressReplay, type ReplayAttachment } from './replay';

export type CaptureHost = {
  baseUrl: string;
  siteKey: string;
  position: WidgetPosition;
  bottomOffset: number;
  user: WidgetUser;
  options: CaptureOptions;
  hostContext: () => Record<string, string>;
  onStatus: (status: WidgetStatus) => void;
  onClose: () => void;
};
export type CaptureController = {
  setBottomOffset(offset: number): void;
  resume(): Promise<void>;
  suspend(): void;
  open(): void;
  close(): void;
  destroy(): void;
};
const MAX_REPRO_MS = 5 * 60 * 1000;
const SENT_CLOSE_MS = 1500;
// The host's transient result label stays visible longer than the panel's sent screen.
const OPTIMISTIC_REVERT_MS = 2500;

/** Kept across retries so the report retains the original replay, screenshot and diagnostics. */
type CaptureAttempt = ReplayAttachment & {
  includeBuffer: boolean;
  screenshot: Blob | null;
  summary: LogSummary;
};

const PROBE_INTERVAL_MS = 500;

/** Owns one person's replay, diagnostics and report draft. */
export function createCaptureController(host: CaptureHost): CaptureController {
  let status: WidgetStatus = 'disabled';
  let active = false;
  // A controller belongs to one identity. Destroying it also cancels its pending async work.
  let destroyed = false;
  let recorder: Recorder | null = null;
  let ui: CaptureUi | null = null;
  let strings: Strings | null = null;
  let resuming: Promise<void> | null = null;
  let formOpen = false;
  let hasRepro = false;
  let reproStartedAt = 0;
  let reproTimer: ReturnType<typeof setInterval> | null = null;
  let closeTimer: ReturnType<typeof setTimeout> | null = null;
  let attempt: CaptureAttempt | null = null;

  const buffer = new SegmentBuffer<ReplayEvent>();
  const summary = new SummaryLog();
  let probeTimer: ReturnType<typeof setTimeout> | null = null;
  const warned = new Set<string>();

  return { resume, suspend, open, close, destroy, setBottomOffset };

  function setBottomOffset(offset: number): void {
    if (ui) {
      ui.host.style.bottom = `${offset}px`;
    }
  }

  function resume(): Promise<void> {
    if (destroyed) {
      return Promise.resolve();
    }
    active = true;
    ui?.setHidden(false);
    if (recorder) {
      return Promise.resolve();
    }
    if (resuming) {
      return resuming;
    }
    resuming = start().finally(() => {
      resuming = null;
    });
    return resuming;
  }

  function suspend(): void {
    active = false;
    if (status === 'sent' || status === 'failed') {
      status = 'idle';
    }
    if (status === 'recording') {
      stopRepro();
    }
    stopTimers();
    recorder?.stop();
    recorder = null;
    ui?.setHidden(true);
  }

  function open(): void {
    try {
      if (!active || !ui || status !== 'idle' || formOpen) {
        return;
      }
      formOpen = true;
      attempt = null;
      buffer.hold(); // the moment of the click is preserved while the form is open
      ui.setView('form', {
        hasRepro,
        message: replayAvailable() ? undefined : strings?.noReplay,
      });
    } catch (err) {
      warnOnce('open() failed', err);
    }
  }

  /** An optimistic submit closes the panel while keeping its in-flight status. */
  function close(keepStatus = false): void {
    if (!keepStatus && status === 'submitting') {
      return;
    }
    stopTimers();
    buffer.release();
    hasRepro = false;
    formOpen = false;
    attempt = null;
    ui?.setView('closed');
    if (!keepStatus && status !== 'disabled') {
      setStatus('idle');
    }
  }

  function destroy(): void {
    if (destroyed) {
      return;
    }
    destroyed = true;
    suspend();
    ui?.unmount();
    ui = null;
    strings = null;
    attempt = null;
    buffer.release();
    buffer.clear();
    summary.clear();
    if (probeTimer) {
      clearTimeout(probeTimer);
      probeTimer = null;
    }
    reportProbe();
  }

  /** Recorder events are frequent and stats walk the buffer, so report at most twice a second. */
  function scheduleProbe(): void {
    if (probeTimer || !probeActive()) {
      return;
    }
    probeTimer = setTimeout(() => {
      probeTimer = null;
      reportProbe();
    }, PROBE_INTERVAL_MS);
  }

  function reportProbe(): void {
    if (!probeActive()) {
      return;
    }
    probe({ topic: 'buffer', ...buffer.stats() });
    probe({ topic: 'summary', ...summary.counts() });
  }

  async function start(): Promise<void> {
    try {
      const { startRecorder } = await import('./recorder');
      if (!active || destroyed) {
        return;
      }

      const { baseUrl, siteKey, position } = host;
      strings = pickStrings(document.documentElement.lang || navigator.language);
      const uploadUrl = new URL(ingestUrl(baseUrl, siteKey)).href;
      try {
        recorder = startRecorder({
          onEvent: (event, isCheckout) => {
            buffer.push(event, isCheckout);
            scheduleProbe();
          },
          onConsole: (level, message, atMs) => {
            summary.addConsole(level, message, atMs);
            scheduleProbe();
          },
          onNetwork: (event, atMs) => {
            summary.addRequest(event, atMs);
            scheduleProbe();
          },
          // The widget's own upload must not show up in the customer's report.
          ignoreUrl: (url) => {
            try {
              return new URL(url, location.href).href === uploadUrl;
            } catch {
              return false;
            }
          },
        });
      } catch (err) {
        // No replay, but the note and screenshot are still worth offering.
        warnOnce('could not start the recorder; reports will have no replay', err);
        recorder = null;
      }
      if (ui) {
        host.onStatus(status);
        return;
      }
      let view: CaptureUi;
      try {
        view = new CaptureUi(
          { position, bottomOffset: host.bottomOffset, strings },
          {
            onClose: guarded(() => {
              if (status !== 'submitting') {
                close();
                host.onClose();
              }
            }),
            onSubmit: (note, includeBuffer) =>
              void submit(note, includeBuffer).catch((err) =>
                warnOnce('sending the report failed', err),
              ),
            onStartRepro: guarded(startRepro),
            onStopRepro: guarded(stopRepro),
          },
        );
        view.mount();
      } catch (err) {
        // Do not leave rrweb and the patched fetch/XHR running behind a widget that never appeared.
        recorder?.stop();
        recorder = null;
        throw err;
      }
      ui = view;
      setStatus('idle');
    } catch (err) {
      warnOnce('could not start', err);
    }
  }

  function startRepro(): void {
    if (!ui || !formOpen || status !== 'idle') {
      return;
    }
    if (!recorder || !replayAvailable()) {
      ui.setView('form', { message: strings?.noReplay });
      return;
    }
    attempt = null;
    buffer.cancelMark(); // "Record again" replaces the earlier reproduction
    buffer.markNextCheckout();
    recorder.snapshot();
    reproStartedAt = Date.now();
    setStatus('recording');
    ui.setView('recording', { elapsedMs: 0 });
    reproTimer = setInterval(() => {
      const elapsed = Date.now() - reproStartedAt;
      if (elapsed >= MAX_REPRO_MS) {
        stopRepro();
      } else {
        ui?.setView('recording', { elapsedMs: elapsed });
      }
    }, 1000);
  }

  function stopRepro(): void {
    if (status !== 'recording') {
      return;
    }
    if (reproTimer) {
      clearInterval(reproTimer);
    }
    reproTimer = null;
    hasRepro = buffer.hasMark(); // false if no snapshot arrived (e.g. the tab was hidden throughout)
    if (!hasRepro) {
      buffer.cancelMark(); // a later background checkout must not become the "reproduction"
    }
    setStatus('idle');
    ui?.setView('form', { hasRepro });
  }

  async function submit(note: string, includeBuffer: boolean): Promise<void> {
    if (destroyed || !active || !ui || !formOpen || status !== 'idle') {
      return;
    }
    setStatus('submitting');
    ui.setView('submitting');

    let result: SubmitResult;
    let report: CaptureAttempt | null = null;
    try {
      if (!attempt || attempt.includeBuffer !== includeBuffer) {
        const [replay, screenshot] = await Promise.all([
          compressReplay(buffer.snapshotSegments(includeBuffer)),
          captureScreenshot().catch(() => null),
        ]);
        if (destroyed) {
          return;
        }
        attempt = {
          includeBuffer,
          ...replay,
          screenshot,
          summary: summary.snapshot(),
        };
      }
      report = attempt;
      if (!note && !report.replay) {
        // Without a note or a replay the server answers 400 for good; don't send, ask for a note.
        setStatus('idle');
        ui.setView('error', {
          message: report.dropped ? strings!.noteRequiredNoReplay : strings!.noteRequired,
        });
        return;
      }
      if (host.options.closeOnSubmit) {
        // Closing clears the retry cache; this submission keeps its own prepared payload.
        close(true);
      }
      const form = buildForm({
        note,
        user: host.user,
        pageUrl: location.href,
        userAgent: navigator.userAgent,
        viewport: { w: window.innerWidth, h: window.innerHeight },
        locale: navigator.language,
        hostContext: host.hostContext(),
        summary: report.summary,
        replay: report.replay,
        replayDurationMs: report.durationMs,
        screenshot: report.screenshot,
      });
      result = await submitCapture(host.baseUrl, host.siteKey, form);
    } catch (err) {
      if (destroyed) {
        return;
      }
      warnOnce('sending the report failed', err);
      result = { ok: false, status: 0 };
    }
    if (destroyed) {
      return;
    }

    settleSubmission(result, report);
  }

  function settleSubmission(result: SubmitResult, report: CaptureAttempt | null): void {
    if (!ui || !strings) {
      return;
    }
    if (host.options.closeOnSubmit) {
      // The panel is closed. Report failures to the host through a transient status and log.
      if (result.ok) {
        setStatus('sent');
      } else {
        logFailure(`report submit failed (status ${result.status})`);
        setStatus('failed');
      }
      closeTimer = setTimeout(
        guarded(() => setStatus('idle')),
        OPTIMISTIC_REVERT_MS,
      );
      return;
    }

    setStatus('idle');
    if (result.ok) {
      attempt = null;
      ui.setView('sent', report?.dropped ? { message: strings.sentNoReplay } : {});
      closeTimer = setTimeout(
        guarded(() => {
          close();
          host.onClose();
        }),
        SENT_CLOSE_MS,
      );
      return;
    }
    const code = result.status;
    if (code === 413 && report && (report.replay || report.screenshot)) {
      // Too large: the next Retry sends the note alone. Cheap, and better than losing the report.
      attempt = {
        ...report,
        replay: null,
        durationMs: 0,
        screenshot: null,
        dropped: report.dropped || report.replay !== null,
      };
      ui.setView('error', { message: strings.errorTooLarge });
      return;
    }
    if (isRetryableStatus(code)) {
      // Keep the draft and prepared payload for Retry.
      if (code === 0) {
        warnOnce(
          "the report request got no readable response (status 0). Besides a lost connection or a blocked request, this also happens with a wrong siteKey or when this page's origin is not in the site's allowed origins: the server's 403/404 carries no CORS headers, so the browser hides it.",
        );
      }
      ui.setView('error', { message: submitErrorMessage(strings, code) });
      return;
    }
    // Retrying cannot help: say so, and tell the developer what to check.
    warnOnce(rejectionHint(code));
    ui.setView('failed', {
      message: code === 413 ? strings.errorRejected : submitErrorMessage(strings, code),
    });
  }

  /** The widget never throws into the host page; problems are logged once. */
  function warnOnce(message: string, err?: unknown): void {
    if (warned.has(message)) {
      return;
    }
    warned.add(message);
    try {
      if (err === undefined) {
        console.warn(`[heldopen-capture] ${message}`);
      } else {
        console.warn(`[heldopen-capture] ${message}`, err);
      }
    } catch {
      // console unavailable
    }
  }

  /** A closed panel cannot show failures; log every occurrence for the host. */
  function logFailure(message: string): void {
    try {
      console.error(`[heldopen-capture] ${message}`);
    } catch {
      // console unavailable
    }
  }

  function setStatus(next: WidgetStatus): void {
    if (status === next) {
      return;
    }
    status = next;
    if (!destroyed && active) {
      host.onStatus(next);
    }
  }

  /** Handlers the UI calls must not throw into the host's event loop. */
  function guarded(fn: () => void): () => void {
    return () => {
      try {
        fn();
      } catch (err) {
        warnOnce('an action failed', err);
      }
    };
  }

  function stopTimers(): void {
    if (reproTimer) {
      clearInterval(reproTimer);
    }
    if (closeTimer) {
      clearTimeout(closeTimer);
    }
    reproTimer = null;
    closeTimer = null;
  }

  /** Whether a replay can be attached at all: rrweb is running and the browser can gzip. */
  function replayAvailable(): boolean {
    return recorder?.replaying === true && typeof CompressionStream !== 'undefined';
  }

  function rejectionHint(status: number): string {
    if (status === 403 || status === 404) {
      return `the server answered ${status}: check siteKey and that this page's origin is in the site's allowed origins.`;
    }
    if (status === 400) {
      return 'the server answered 400: the identified email or the report payload was rejected.';
    }
    if (status === 413) {
      return 'the server answered 413 even for a note-only report: the note or host context is too large.';
    }
    return `the server answered ${status} and will not accept this report.`;
  }
}
