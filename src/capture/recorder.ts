import { record } from '@rrweb/record';
import {
  getRecordConsolePlugin,
  PLUGIN_NAME as CONSOLE_PLUGIN,
} from '@rrweb/rrweb-plugin-console-record';
import { BLOCK_ATTR, MASK_ATTR } from '../shared/attrs';
import { installNetworkCapture } from '../shared/network';
import type { NetworkEvent } from '../shared/network';
import type { ReplayEvent } from './types';

export type RecorderHooks = {
  onEvent(replayEvent: ReplayEvent, isCheckout: boolean): void;
  onConsole(level: string, message: string, atMs: number): void;
  onNetwork(event: NetworkEvent, atMs: number): void;
  ignoreUrl(url: string): boolean;
};

export type Recorder = {
  /**
   * false when rrweb failed to start (its record() swallows startup errors and
   * returns undefined): only the network/console summary is being collected, and
   * there is no replay to send. snapshot() is then a no-op.
   */
  readonly replaying: boolean;
  /** Forces a full snapshot; rrweb emits it with isCheckout = true. */
  snapshot(): void;
  stop(): void;
};

// rrweb EventType.Plugin.
const PLUGIN_EVENT = 6;

const CHECKOUT_MS = 30_000;
/**
 * Either 30 seconds or 5000 incremental events triggers a new full snapshot.
 * The event limit bounds busy pages that could otherwise produce one huge
 * segment before the timer fires. It counts events, not bytes; submission
 * separately trims a copy of the segments to the compressed replay size cap.
 */
export const CHECKOUT_EVERY_NTH = 5000;

/**
 * rrweb's console plugin counts every log for the life of the recording and
 * stops (after one warning) once `lengthThreshold` is reached — it is a
 * session-wide count, not a length. The widget records continuously, so it
 * must never trip.
 */
const NO_LOG_LIMIT = Number.MAX_SAFE_INTEGER;

// rrweb EventType FullSnapshot: the end of a (re)start's initial snapshot.
const FULL_SNAPSHOT_EVENT = 2;

/**
 * Drop what a replay never shows from every full snapshot: scripts, comments
 * and <head> metadata. Title changes stay; they name the page in the replay.
 */
const SLIM_DOM = {
  script: true,
  comment: true,
  headFavicon: true,
  headWhitespace: true,
  headMetaSocial: true,
  headMetaRobots: true,
  headMetaHttpEquiv: true,
  headMetaAuthorship: true,
  headMetaVerification: true,
  headMetaDescKeywords: true,
};

type ConsoleData = {
  plugin?: string;
  payload?: { level?: string; payload?: string[] };
};

export function startRecorder(hooks: RecorderHooks): Recorder {
  // rrweb is stopped while the tab is hidden (background tabs still re-render
  // on live updates; observing them is wasted work) and restarted when it
  // comes back. The restart's initial snapshot is passed on as a checkout, so
  // the buffer starts a new segment rather than resuming mid-stream.
  let tabHidden = document.hidden;
  // stop() ends this recorder permanently; visibility changes only pause rrweb.
  let stopped = false;
  // A restart emits Meta then FullSnapshot; both must belong to a new segment.
  let awaitingRestartSnapshot = false;

  /** rrweb throws when asked to snapshot/annotate before it has started or after it stopped. */
  const takeSnapshot = () => {
    try {
      record.takeFullSnapshot(true);
    } catch {
      // not recording (yet/any more): nothing to snapshot
    }
  };

  const startRrweb = () =>
    record({
      emit(event, isCheckout) {
        if (tabHidden || stopped) {
          return;
        }
        const replayEvent = event as unknown as ReplayEvent;
        if (awaitingRestartSnapshot) {
          isCheckout = true;
          if (replayEvent.type === FULL_SNAPSHOT_EVENT) {
            awaitingRestartSnapshot = false;
          }
        }
        if (replayEvent.type === PLUGIN_EVENT) {
          const consoleData = replayEvent.data as ConsoleData | null;
          if (consoleData?.plugin === CONSOLE_PLUGIN && consoleData.payload?.level) {
            hooks.onConsole(
              consoleData.payload.level,
              (consoleData.payload.payload ?? []).join(' '),
              replayEvent.timestamp,
            );
          }
        }
        hooks.onEvent(replayEvent, isCheckout === true);
      },
      checkoutEveryNms: CHECKOUT_MS,
      checkoutEveryNth: CHECKOUT_EVERY_NTH,
      maskAllInputs: true,
      blockSelector: `[${BLOCK_ATTR}]`,
      maskTextSelector: `[${MASK_ATTR}]`,
      recordCanvas: false,
      inlineImages: false,
      inlineStylesheet: true,
      sampling: { mousemove: 50, scroll: 150, input: 'last' },
      slimDOMOptions: SLIM_DOM,
      plugins: [
        getRecordConsolePlugin({
          level: ['log', 'info', 'warn', 'error'],
          lengthThreshold: NO_LOG_LIMIT,
          stringifyOptions: {
            stringLengthLimit: 1000,
            numOfKeysLimit: 50,
            depthOfLimit: 3,
          },
        }),
      ],
    });
  let stopRrweb = tabHidden ? undefined : startRrweb();
  // record() swallows its own startup errors (logging a warning) and returns
  // undefined. The request summary is still worth having, so carry on without
  // replay: snapshot()/addCustomEvent below are already no-ops in that state.
  // `replaying` lets the capture controller explain when a replay is unavailable.
  const replaying = tabHidden || stopRrweb !== undefined;

  const uninstallNetwork = installNetworkCapture(
    window,
    (networkEvent) => {
      if (tabHidden || stopped) {
        return;
      }
      const atMs = Date.now();
      try {
        record.addCustomEvent('ho.network', networkEvent);
      } catch {
        // rrweb not recording: the summary below still gets it
      }
      hooks.onNetwork(networkEvent, atMs);
    },
    hooks.ignoreUrl,
  );

  const onVisibilityChange = () => {
    if (document.hidden) {
      tabHidden = true;
      stopRrweb?.();
      stopRrweb = undefined;
    } else if (tabHidden) {
      tabHidden = false;
      awaitingRestartSnapshot = true;
      stopRrweb = startRrweb();
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  return {
    replaying,
    snapshot: takeSnapshot,
    stop() {
      if (stopped) {
        return;
      }
      stopped = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      uninstallNetwork();
      stopRrweb?.();
    },
  };
}
