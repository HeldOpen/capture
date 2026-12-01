export const OPEN_MS = 10_000;
export const CLOSED_MS = 60_000;

/**
 * The reviewer's status cadence: 10 s with the
 * list open, 60 s closed, paused while the tab is hidden, stopped when poll
 * reports nothing left to wait for (every pin terminal).
 */
export class StatusPoller {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private panelOpen = false;
  // One request may outlive stop(); resuming waits for it before sending another.
  private pollInFlight = false;
  // Each start owns a generation; an earlier response cannot finish the current run.
  private generation = 0;
  private readonly onVisibility = () => {
    if (this.document.hidden) {
      this.clearTimer();
    } else {
      this.poke();
    }
  };

  constructor(
    /** Resolve false when there is no status left to wait for. */
    private readonly poll: () => Promise<boolean>,
    private readonly document: Document,
  ) {}

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    this.generation++;
    this.document.addEventListener('visibilitychange', this.onVisibility);
    this.poke();
  }

  stop(): void {
    this.running = false;
    this.clearTimer();
    this.document.removeEventListener('visibilitychange', this.onVisibility);
  }

  setPanelOpen(open: boolean): void {
    const opened = open && !this.panelOpen;
    this.panelOpen = open;
    if (opened) {
      this.poke();
    } else if (this.running && this.timer !== null) {
      this.schedule();
    }
  }

  /** Poll now (after a Send, on opening the list). */
  poke(): void {
    if (!this.running || this.document.hidden) {
      return;
    }
    this.clearTimer();
    void this.run();
  }

  private async run(): Promise<void> {
    if (this.pollInFlight) {
      return;
    }
    this.pollInFlight = true;
    const generation = this.generation;
    let keepPolling = true;
    try {
      keepPolling = await this.poll();
    } catch {
      keepPolling = true; // a failed poll is retried at the next interval
    } finally {
      this.pollInFlight = false;
    }
    if (!this.running) {
      return;
    }
    // A resumed run waits for the old request before polling again. Its
    // completion must not stop or schedule the new run, even after an abort.
    if (generation !== this.generation) {
      this.poke();
      return;
    }
    if (!keepPolling) {
      this.stop();
    } else {
      this.schedule();
    }
  }

  private schedule(): void {
    if (!this.running || this.document.hidden) {
      return;
    }
    this.clearTimer();
    this.timer = setTimeout(
      () => {
        this.timer = null;
        void this.run();
      },
      this.panelOpen ? OPEN_MS : CLOSED_MS,
    );
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
    }
    this.timer = null;
  }
}
