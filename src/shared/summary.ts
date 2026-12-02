import type { NetworkEvent } from './network';

export type ConsoleEntry = { level: string; message: string; atMs: number };
export type FailedRequest = {
  method: string;
  url: string;
  status: number;
  durationMs: number;
  atMs: number;
};
export type LogSummary = { console: ConsoleEntry[]; requests: FailedRequest[] };

const MAX_ENTRIES = 50;
const MAX_ENTRY_BYTES = 1024;
const MAX_TOTAL_BYTES = 64 * 1024;
const encoder = new TextEncoder();
const byteLength = (text: string) => encoder.encode(text).length;

/** Cuts text so its UTF-8 encoding fits maxBytes, without splitting a code point. */
function truncateBytes(text: string, maxBytes: number): string {
  // Every UTF-16 unit is at least one byte, so anything past maxBytes units is cut anyway;
  // this keeps a multi-megabyte console message from being encoded whole.
  const head = text.length > maxBytes ? text.slice(0, maxBytes) : text;
  if (byteLength(head) <= maxBytes) {
    return head;
  }
  let truncated = '';
  let usedBytes = 0;
  for (const character of head) {
    const characterBytes = byteLength(character);
    if (usedBytes + characterBytes > maxBytes) {
      break;
    }
    truncated += character;
    usedBytes += characterBytes;
  }
  return truncated;
}

/**
 * The digest that outlives the replay: last 50 console warnings/errors and
 * last 50 failed requests, each bounded, the whole thing under 64 KB.
 */
export class SummaryLog {
  private consoleEntries: ConsoleEntry[] = [];
  private requests: FailedRequest[] = [];

  addConsole(level: string, message: string, atMs: number): void {
    if (level !== 'warn' && level !== 'error') {
      return;
    }
    this.consoleEntries.push({
      level,
      message: truncateBytes(message, MAX_ENTRY_BYTES),
      atMs,
    });
    if (this.consoleEntries.length > MAX_ENTRIES) {
      this.consoleEntries.shift();
    }
  }

  addRequest(event: NetworkEvent, atMs: number): void {
    if (!event.failed) {
      return;
    }
    this.requests.push({
      method: event.method,
      // Leave headroom in the 1 KB entry for method, status, timings and JSON framing.
      url: truncateBytes(event.url, MAX_ENTRY_BYTES - 128),
      status: event.status,
      durationMs: event.durationMs,
      atMs,
    });
    if (this.requests.length > MAX_ENTRIES) {
      this.requests.shift();
    }
  }

  snapshot(): LogSummary {
    const summary: LogSummary = {
      console: [...this.consoleEntries],
      requests: [...this.requests],
    };
    // Drop oldest, from whichever list is longer, until the JSON fits.
    while (byteLength(JSON.stringify(summary)) > MAX_TOTAL_BYTES) {
      const entries =
        summary.console.length >= summary.requests.length ? summary.console : summary.requests;
      if (entries.length === 0) {
        break;
      }
      entries.shift();
    }
    return summary;
  }

  counts(): { console: number; requests: number } {
    return { console: this.consoleEntries.length, requests: this.requests.length };
  }

  clear(): void {
    this.consoleEntries = [];
    this.requests = [];
  }
}
