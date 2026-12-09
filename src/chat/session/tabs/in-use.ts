/** Input comes in bursts (scrolling): the stored time moves only in steps this large. */
const WRITE_STEP_MS = 10_000;

/**
 * Which tabs of a site have a visitor at them, each until a time, so that a
 * closed or crashed tab does not count forever. Blocked storage means no others.
 */
export function tabsInUse(key: string) {
  const item = `${key}:in-use`;
  const self = crypto.randomUUID();
  const read = (): Record<string, number> => {
    try {
      const tabs = JSON.parse(localStorage.getItem(item) ?? '{}') as Record<string, number>;
      return Object.fromEntries(Object.entries(tabs).filter(([, until]) => until > Date.now()));
    } catch {
      return {};
    }
  };
  const write = (tabs: Record<string, number>) => {
    try {
      localStorage.setItem(item, JSON.stringify(tabs));
    } catch {
      // Blocked storage: this tab reports as if it were alone.
    }
  };
  return {
    mark(until: number): void {
      const tabs = read();
      if (until - (tabs[self] ?? 0) >= WRITE_STEP_MS) {
        write({ ...tabs, [self]: until });
      }
    },
    release(): void {
      const tabs = read();
      if (self in tabs) {
        delete tabs[self];
        write(tabs);
      }
    },
    others: (): boolean => Object.keys(read()).some((tab) => tab !== self),
  };
}
