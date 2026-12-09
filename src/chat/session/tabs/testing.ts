// jsdom has no Web Locks. This covers what the widget uses of them.
import { vi } from 'vitest';

type Options = { ifAvailable?: boolean; signal?: AbortSignal };
type Run = (lock: object | null) => unknown;

export function stubTabLocks(): void {
  const held = new Set<string>();
  const waiting: { name: string; grant(): void }[] = [];
  const release = (name: string) => {
    held.delete(name);
    const next = waiting.findIndex((request) => request.name === name);
    if (next !== -1) {
      waiting.splice(next, 1)[0]!.grant();
    }
  };
  const request = (name: string, ...args: [Run] | [Options, Run]) => {
    const [options, run] = args.length === 2 ? args : [{} as Options, args[0]];
    return new Promise((resolve, reject) => {
      const grant = () => {
        held.add(name);
        Promise.resolve()
          .then(() => run({ name }))
          .finally(() => release(name))
          .then(resolve, reject);
      };
      if (!held.has(name)) {
        grant();
      } else if (options.ifAvailable) {
        resolve(run(null));
      } else {
        const queued = { name, grant };
        waiting.push(queued);
        options.signal?.addEventListener('abort', () => {
          const at = waiting.indexOf(queued);
          if (at !== -1) {
            waiting.splice(at, 1);
            reject(new DOMException('aborted', 'AbortError'));
          }
        });
      }
    });
  };
  vi.stubGlobal(
    'navigator',
    new Proxy(navigator, {
      get: (target, key) => (key === 'locks' ? { request } : Reflect.get(target, key, target)),
    }),
  );
}
