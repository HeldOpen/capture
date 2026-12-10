/**
 * The server allows only a few streams per chat. Each visible tab keeps one; of
 * the hidden tabs only one does, enough to keep the visitor "away" rather than
 * gone. Calls `onChange` whenever this tab starts or stops having its turn.
 */
export function streamTurn(key: string, onChange: (mine: boolean) => void): { stop(): void } {
  const name = `${key}:background-stream`;
  let current: boolean | undefined;
  let queued = new AbortController();
  let release = () => {};

  const set = (mine: boolean) => {
    if (mine !== current) {
      current = mine;
      onChange(mine);
    }
  };
  const hold = () => {
    set(true);
    return new Promise<void>((resolve) => {
      release = resolve;
    });
  };
  /** Gives up the background slot, or the place in the queue for it. */
  const leave = () => {
    queued.abort();
    release();
    queued = new AbortController();
  };
  const update = () => {
    leave();
    if (document.visibilityState === 'visible' || !navigator.locks) {
      set(true);
      return;
    }
    const { signal } = queued;
    void navigator.locks.request(name, { ifAvailable: true }, (lock) => {
      if (signal.aborted) {
        return;
      }
      if (lock) {
        return hold();
      }
      set(false);
      navigator.locks
        .request(name, { signal }, () => (signal.aborted ? undefined : hold()))
        // Rejects when this tab leaves the queue.
        .catch(() => {});
    });
  };

  document.addEventListener('visibilitychange', update);
  update();
  return {
    stop() {
      document.removeEventListener('visibilitychange', update);
      leave();
    },
  };
}
