/** Only mutations may be queued; reads and subscriptions are handled by the loader. */
export const API_METHODS = ['identify', 'setContext', 'open', 'close', 'destroy'] as const;
export type QueuedCall = [name: string, args: ArrayLike<unknown>];

/** Replay mutations in order, isolating malformed calls and host-page errors. */
export function drain(calls: QueuedCall[], api: object): void {
  while (calls.length > 0) {
    const call: unknown = calls.shift();
    if (!Array.isArray(call)) {
      continue;
    }
    const [name, args] = call;
    if (typeof name !== 'string' || !(API_METHODS as readonly string[]).includes(name)) {
      continue;
    }
    try {
      const method = (api as Record<string, unknown>)[name];
      if (typeof method !== 'function') {
        continue;
      }
      method.apply(api, Array.from((args ?? []) as ArrayLike<unknown>));
    } catch (err) {
      console.warn(`[heldopen/capture] queued ${name}() failed`, err);
    }
  }
}
