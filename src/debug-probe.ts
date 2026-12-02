/**
 * Internal inspection seam for the playground. Not exported from index.ts, so
 * it is not public API. Events carry counts and byte estimates only, never
 * recorded content, and nothing runs unless a probe is set.
 */
export type ProbeEvent =
  | { topic: 'buffer'; segments: number; events: number; bytes: number }
  | { topic: 'summary'; console: number; requests: number };

let current: ((event: ProbeEvent) => void) | null = null;

export function setProbe(listener: ((event: ProbeEvent) => void) | null): void {
  current = listener;
}

export function probeActive(): boolean {
  return current !== null;
}

export function probe(event: ProbeEvent): void {
  current?.(event);
}
