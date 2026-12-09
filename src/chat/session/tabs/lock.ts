/**
 * Runs `run` while no other tab of the origin runs under `name`. Web Locks need a
 * secure context, as does the `randomUUID` the widget already depends on.
 */
export function withTabLock<T>(name: string, run: () => Promise<T>): Promise<T> {
  return navigator.locks ? navigator.locks.request(name, run) : run();
}
