/**
 * Ceiling on segments retained while held (form open / reproduction running).
 * hold() suspends the normal `keep` trim, so without a ceiling an abandoned
 * open form would grow the host page's heap without bound. 40 segments is
 * roughly 20 minutes at 30 s checkouts; a 5-minute reproduction needs ~10.
 */
export const DEFAULT_MAX_HELD = 40;

/**
 * Recorder events grouped into replayable segments, each beginning with a full
 * snapshot. Normally only the last `keep` segments survive.
 *
 * While the report form is open, hold() retains up to `maxHeld` segments and
 * freezes the pre-report boundary. A submission includes the events before
 * that boundary plus any marked reproduction, excluding time spent filling
 * out the form. The boundary includes an event count because the current
 * segment can still receive events after the form opens.
 */
export class SegmentBuffer<E> {
  private segments: E[][] = [[]];
  private held = false;
  /** Remaining pre-hold segment count, adjusted by trimming; -1 when unheld. */
  private heldSegmentCount = -1;
  /** Event count of the boundary segment at that same moment. */
  private heldLastSegmentEventCount = 0;
  /** First reproduction segment; -1 until a requested checkout arrives. */
  private reproductionStartIndex = -1;
  private awaitingReproductionCheckout = false;

  constructor(
    private readonly keep = 2,
    private readonly maxHeld = DEFAULT_MAX_HELD,
  ) {}

  push(event: E, isCheckout: boolean): void {
    let currentSegment = this.segments[this.segments.length - 1]!;
    // rrweb emits a checkout as Meta(isCheckout) then FullSnapshot(isCheckout).
    // Both belong to ONE segment, so a checkout event only opens a new segment
    // when the current one holds more than bare Meta event(s).
    if (isCheckout && currentSegment.length > 0 && !currentSegment.every(isMeta)) {
      currentSegment = [];
      this.segments.push(currentSegment);
      this.trim();
    }
    if (isCheckout && this.awaitingReproductionCheckout) {
      this.reproductionStartIndex = this.segments.length - 1;
      this.awaitingReproductionCheckout = false;
    }
    currentSegment.push(event);
  }

  hold(): void {
    this.held = true;
    // Only the FIRST hold() of a session sets the boundary -- a later call
    // (if one ever happens while already held) must not push it forward.
    if (this.heldSegmentCount < 0) {
      this.heldSegmentCount = this.segments.length;
      this.heldLastSegmentEventCount = this.segments[this.segments.length - 1]!.length;
    }
  }

  release(): void {
    this.held = false;
    this.heldSegmentCount = -1;
    this.heldLastSegmentEventCount = 0;
    this.reproductionStartIndex = -1;
    this.awaitingReproductionCheckout = false;
    this.trim();
  }

  /** The next checkout event begins the reproduction. */
  markNextCheckout(): void {
    this.awaitingReproductionCheckout = true;
  }

  /**
   * Forgets a pending or set mark. Called when a reproduction produced no
   * checkout, so a later background checkout cannot become its start.
   */
  cancelMark(): void {
    this.reproductionStartIndex = -1;
    this.awaitingReproductionCheckout = false;
  }

  hasMark(): boolean {
    return this.reproductionStartIndex >= 0;
  }

  /**
   * includeBefore=false → only events from the mark onward ([] when unmarked).
   * Production code uses snapshotSegments(); this flattened view is for tests.
   */
  events(includeBefore: boolean): E[] {
    return this.snapshotSegments(includeBefore).flat();
  }

  /**
   * Independent copies, oldest first, for size trimming without mutating the
   * live buffer. Include only the reproduction unless includeBefore is set.
   * While held, the earlier events stop at the frozen form-opening boundary.
   */
  snapshotSegments(includeBefore: boolean): E[][] {
    if (!includeBefore) {
      const reproduction =
        this.reproductionStartIndex >= 0 ? this.segments.slice(this.reproductionStartIndex) : [];
      return reproduction.map((segment) => [...segment]);
    }
    if (this.heldSegmentCount < 0) {
      return this.segments.map((segment) => [...segment]);
    }
    // The first checkout can reuse an empty boundary segment. If it is marked
    // as the reproduction, include it in full rather than trimming it to the
    // pre-hold event count or including it twice.
    const reproductionIncludesBoundary =
      this.reproductionStartIndex >= 0 && this.reproductionStartIndex < this.heldSegmentCount;
    const beforeHoldEnd = reproductionIncludesBoundary
      ? this.reproductionStartIndex
      : this.heldSegmentCount;
    const beforeHold = this.segments.slice(0, beforeHoldEnd).map((segment) => [...segment]);
    if (!reproductionIncludesBoundary && beforeHold.length > 0) {
      const boundarySegment = beforeHold[beforeHold.length - 1]!;
      beforeHold[beforeHold.length - 1] = boundarySegment.slice(0, this.heldLastSegmentEventCount);
    }
    const reproduction =
      this.reproductionStartIndex >= 0
        ? this.segments.slice(this.reproductionStartIndex).map((segment) => [...segment])
        : [];
    return [...beforeHold, ...reproduction];
  }

  /** Raw count of segments currently retained, ignoring hold-boundary
   *  filtering -- what the maxHeld ceiling actually bounds. */
  size(): number {
    return this.segments.length;
  }

  /** Retained totals for inspection. `bytes` estimates the JSON size of the retained events. */
  stats(): { segments: number; events: number; bytes: number } {
    let events = 0;
    let bytes = 0;
    for (const segment of this.segments) {
      events += segment.length;
      for (const event of segment) {
        bytes += JSON.stringify(event).length;
      }
    }
    return { segments: this.segments.length, events, bytes };
  }

  /**
   * Drops the oldest segment; false when only one is left. Test/inspection
   * helper: production code size-trims a copy via snapshotSegments().
   */
  dropOldest(): boolean {
    if (this.segments.length <= 1) {
      return false;
    }
    this.shiftOldest();
    return true;
  }

  clear(): void {
    this.segments = [[]];
    this.heldSegmentCount = this.held ? 0 : -1;
    this.heldLastSegmentEventCount = 0;
    this.reproductionStartIndex = -1;
    this.awaitingReproductionCheckout = false;
  }

  private trim(): void {
    // While held, only the ceiling applies; shiftOldest preserves the reproduction start.
    const limit = this.held ? this.maxHeld : this.keep;
    while (this.segments.length > limit) {
      this.shiftOldest();
    }
  }

  /**
   * Keep the boundary and reproduction on their segments as indexes shift.
   * If the reproduction start is removed, clamp to the earliest surviving
   * segment, which still begins with a full snapshot and replays on its own.
   */
  private shiftOldest(): void {
    this.segments.shift();
    if (this.reproductionStartIndex > 0) {
      this.reproductionStartIndex--;
    }
    if (this.heldSegmentCount > 0) {
      this.heldSegmentCount--;
    }
  }
}

/** rrweb EventType.Meta */
const META = 4;

function isMeta(event: unknown): boolean {
  return (event as { type?: number } | null)?.type === META;
}
