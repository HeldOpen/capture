/** Concurrent calls for the same key share one run. */
export function singleFlight<K extends object, T>() {
  const running = new WeakMap<K, Promise<T>>();
  return (key: K, run: () => Promise<T>): Promise<T> => {
    let pending = running.get(key);
    if (!pending) {
      pending = run().finally(() => running.delete(key));
      running.set(key, pending);
    }
    return pending;
  };
}
