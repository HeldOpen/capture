import { describe, expect, it } from 'vitest';
import { DEFAULT_MAX_HELD, SegmentBuffer } from './buffer';

const pushSegment = (buffer: SegmentBuffer<string>, name: string, eventCount: number) => {
  buffer.push(`${name}0`, true);
  for (let i = 1; i < eventCount; i++) {
    buffer.push(`${name}${i}`, false);
  }
};

describe('SegmentBuffer', () => {
  it('reports retained totals for inspection', () => {
    const buffer = new SegmentBuffer<string>();
    pushSegment(buffer, 'a', 3);
    pushSegment(buffer, 'b', 2);
    const stats = buffer.stats();
    expect(stats.segments).toBe(2);
    expect(stats.events).toBe(5);
    expect(stats.bytes).toBeGreaterThan(0);
  });

  it('keeps only the last two segments', () => {
    const buffer = new SegmentBuffer<string>();
    pushSegment(buffer, 'a', 3);
    pushSegment(buffer, 'b', 2);
    pushSegment(buffer, 'c', 2);
    expect(buffer.events(true)).toEqual(['b0', 'b1', 'c0', 'c1']);
  });

  it('always starts on a checkout event, so the slice replays alone', () => {
    const buffer = new SegmentBuffer<string>();
    pushSegment(buffer, 'a', 5);
    pushSegment(buffer, 'b', 5);
    pushSegment(buffer, 'c', 1);
    expect(buffer.events(true)[0]).toBe('b0');
  });

  it('does not open an empty segment for the very first checkout', () => {
    const buffer = new SegmentBuffer<string>();
    pushSegment(buffer, 'a', 2);
    expect(buffer.events(true)).toEqual(['a0', 'a1']);
  });

  it('keeps growing under the raised ceiling while held, and trims back to keep on release', () => {
    const buffer = new SegmentBuffer<string>();
    pushSegment(buffer, 'a', 1);
    pushSegment(buffer, 'b', 1);
    buffer.hold();
    pushSegment(buffer, 'c', 1);
    pushSegment(buffer, 'd', 1);
    expect(buffer.size()).toBe(4); // trim used maxHeld, not keep, while held
    buffer.release();
    expect(buffer.size()).toBe(2); // back to the normal `keep` ceiling
  });

  it('excludes everything recorded after the click from an includeBuffer=true send', () => {
    const buffer = new SegmentBuffer<string>();
    pushSegment(buffer, 'a', 1);
    pushSegment(buffer, 'b', 1);
    buffer.hold(); // "Report a problem" clicked
    pushSegment(buffer, 'c', 1); // idle window: filling out the report form
    pushSegment(buffer, 'd', 1);
    expect(buffer.events(true)).toEqual(['a0', 'b0']);
  });

  it('returns only the reproduction when the earlier buffer is excluded', () => {
    const buffer = new SegmentBuffer<string>();
    pushSegment(buffer, 'a', 2);
    buffer.hold();
    expect(buffer.hasMark()).toBe(false);
    expect(buffer.events(false)).toEqual([]);
    buffer.markNextCheckout();
    pushSegment(buffer, 'r', 3);
    pushSegment(buffer, 's', 1);
    expect(buffer.hasMark()).toBe(true);
    expect(buffer.events(false)).toEqual(['r0', 'r1', 'r2', 's0']);
    expect(buffer.events(true)).toEqual(['a0', 'a1', 'r0', 'r1', 'r2', 's0']);
  });

  it('dropOldest sheds one segment at a time to fit a size cap, never the last', () => {
    const buffer = new SegmentBuffer<string>();
    pushSegment(buffer, 'a', 2);
    pushSegment(buffer, 'b', 2);
    expect(buffer.dropOldest()).toBe(true);
    expect(buffer.events(true)).toEqual(['b0', 'b1']);
    expect(buffer.dropOldest()).toBe(false);
    expect(buffer.events(true)).toEqual(['b0', 'b1']);
  });

  it('release forgets the mark; clear empties everything', () => {
    const buffer = new SegmentBuffer<string>();
    buffer.hold();
    buffer.markNextCheckout();
    pushSegment(buffer, 'r', 1);
    buffer.release();
    expect(buffer.hasMark()).toBe(false);
    buffer.clear();
    expect(buffer.events(true)).toEqual([]);
  });
});

// Realistic rrweb shape: a checkout is Meta(4, isCheckout) then
// FullSnapshot(2, isCheckout), followed by incrementals (3).
type TestEvent = { type: number; id: string };
const checkout = (buffer: SegmentBuffer<TestEvent>, name: string, incrementals: number) => {
  buffer.push({ type: 4, id: `${name}-meta` }, true);
  buffer.push({ type: 2, id: `${name}-full` }, true);
  for (let i = 0; i < incrementals; i++) {
    buffer.push({ type: 3, id: `${name}-inc${i}` }, false);
  }
};
const ids = (events: TestEvent[]) => events.map((e) => e.id);

describe('SegmentBuffer with real rrweb checkout pairs', () => {
  it('keeps Meta+Full in one segment across rotations and retains the previous segment', () => {
    const buffer = new SegmentBuffer<TestEvent>();
    for (const name of ['a', 'b', 'c', 'd']) {
      checkout(buffer, name, 3);
      const events = buffer.events(true);
      expect(events[0]!.type).toBe(4);
      expect(events[1]!.type).toBe(2);
    }
    // Two full segments of 5 events each: the pre-roll is not collapsed.
    const events = buffer.events(true);
    expect(events).toHaveLength(10);
    expect(ids(events).slice(0, 3)).toEqual(['c-meta', 'c-full', 'c-inc0']);
    expect(ids(events).slice(5, 7)).toEqual(['d-meta', 'd-full']);
  });

  it('does not collapse pre-roll right after a checkout', () => {
    const buffer = new SegmentBuffer<TestEvent>();
    checkout(buffer, 'a', 4);
    checkout(buffer, 'b', 4);
    checkout(buffer, 'c', 0); // just-rotated: Meta+Full only
    expect(ids(buffer.events(true))).toEqual([
      'b-meta',
      'b-full',
      'b-inc0',
      'b-inc1',
      'b-inc2',
      'b-inc3',
      'c-meta',
      'c-full',
    ]);
  });

  it('excludes idle-window activity recorded after the click from an includeBuffer=true send', () => {
    const buffer = new SegmentBuffer<TestEvent>();
    checkout(buffer, 'before1', 1);
    checkout(buffer, 'before2', 1); // recording already running before the click
    buffer.hold(); // "Report a problem" clicked
    checkout(buffer, 'idle1', 1); // time spent filling out the report form
    checkout(buffer, 'idle2', 1);
    expect(ids(buffer.events(true))).toEqual([
      'before1-meta',
      'before1-full',
      'before1-inc0',
      'before2-meta',
      'before2-full',
      'before2-inc0',
    ]);
  });

  it('still includes an explicit reproduction recorded after idle-window activity', () => {
    const buffer = new SegmentBuffer<TestEvent>();
    checkout(buffer, 'before', 0);
    buffer.hold();
    checkout(buffer, 'idle', 0); // typing the report, not reproducing yet
    buffer.markNextCheckout(); // "Record again" clicked
    checkout(buffer, 'repro', 1);
    expect(ids(buffer.events(true))).toEqual([
      'before-meta',
      'before-full',
      'repro-meta',
      'repro-full',
      'repro-inc0',
    ]);
  });

  it('includes a reproduction recorded immediately on a fresh hold, with nothing pre-existing', () => {
    // hold() on a buffer with no prior recording (the boundary segment is
    // still empty) is a real sequence, not just a test artifact: it's
    // exactly what a brand-new page load followed straight away by
    // "Report a problem" then "Record again" looks like. The reproduction's
    // first checkout reuses that same still-empty segment rather than
    // opening a new one (see push()'s first-checkout rule), so its mark
    // lands AT the hold boundary, not after it -- this must not be read as
    // "nothing survived the boundary" and swallowed.
    const buffer = new SegmentBuffer<TestEvent>();
    buffer.hold();
    buffer.markNextCheckout();
    checkout(buffer, 'repro', 1);
    expect(ids(buffer.events(true))).toEqual(['repro-meta', 'repro-full', 'repro-inc0']);
  });

  it('dropOldest removes exactly one whole segment and the rest still starts Meta,Full', () => {
    // keep=10 (rather than hold()) just to stop auto-trim interfering while
    // building three segments by hand -- this test is about dropOldest, not
    // about hold's idle-window boundary.
    const buffer = new SegmentBuffer<TestEvent>(10);
    checkout(buffer, 'a', 2);
    checkout(buffer, 'b', 2);
    checkout(buffer, 'c', 2);
    expect(buffer.events(true)).toHaveLength(12);
    expect(buffer.dropOldest()).toBe(true);
    let events = buffer.events(true);
    expect(events).toHaveLength(8);
    expect([events[0]!.type, events[1]!.type]).toEqual([4, 2]);
    expect(events[0]!.id).toBe('b-meta');
    expect(buffer.dropOldest()).toBe(true);
    events = buffer.events(true);
    expect(ids(events)).toEqual(['c-meta', 'c-full', 'c-inc0', 'c-inc1']);
    expect(buffer.dropOldest()).toBe(false);
  });

  it('dropOldest keeps the mark on the same segment, and clamps when the marked one is dropped', () => {
    const buffer = new SegmentBuffer<TestEvent>();
    buffer.hold();
    checkout(buffer, 'a', 1);
    checkout(buffer, 'b', 1);
    buffer.markNextCheckout();
    checkout(buffer, 'r', 1);
    checkout(buffer, 's', 1);
    expect(ids(buffer.events(false))).toEqual([
      'r-meta',
      'r-full',
      'r-inc0',
      's-meta',
      's-full',
      's-inc0',
    ]);
    expect(buffer.dropOldest()).toBe(true); // drops a
    expect(ids(buffer.events(false))).toEqual([
      'r-meta',
      'r-full',
      'r-inc0',
      's-meta',
      's-full',
      's-inc0',
    ]);
    expect(buffer.dropOldest()).toBe(true); // drops b
    expect(ids(buffer.events(false))[0]).toBe('r-meta');
    expect(buffer.dropOldest()).toBe(true); // drops the marked segment r
    expect(buffer.hasMark()).toBe(true);
    expect(ids(buffer.events(false))).toEqual(['s-meta', 's-full', 's-inc0']);
  });

  it('keeps the mark consistent when trim shifts segments before it', () => {
    const buffer = new SegmentBuffer<TestEvent>(3);
    checkout(buffer, 'a', 0);
    buffer.markNextCheckout();
    checkout(buffer, 'r', 0);
    checkout(buffer, 's', 0);
    checkout(buffer, 't', 0); // trims a; mark must follow r
    expect(ids(buffer.events(false))).toEqual([
      'r-meta',
      'r-full',
      's-meta',
      's-full',
      't-meta',
      't-full',
    ]);
  });

  it('snapshotSegments returns independent copies and matches events()', () => {
    const buffer = new SegmentBuffer<string>();
    buffer.hold();
    pushSegment(buffer, 'a', 2);
    buffer.markNextCheckout();
    pushSegment(buffer, 'r', 2);
    expect(buffer.snapshotSegments(true).flat()).toEqual(buffer.events(true));
    expect(buffer.snapshotSegments(false).flat()).toEqual(buffer.events(false));
    const copy = buffer.snapshotSegments(true);
    copy.shift();
    copy[0]!.push('junk');
    // hold() ran on a fresh buffer here, so "a0","a1" happened entirely
    // after the click (no pre-hold content) and are correctly excluded --
    // only the marked reproduction ("r0","r1") survives.
    expect(buffer.events(true)).toEqual(['r0', 'r1']); // live buffer untouched
    expect(new SegmentBuffer<string>().snapshotSegments(false)).toEqual([]);
  });

  it('cancelMark stops a pending mark from claiming a later background checkout', () => {
    const buffer = new SegmentBuffer<string>();
    buffer.hold();
    pushSegment(buffer, 'a', 2);
    buffer.markNextCheckout();
    buffer.cancelMark(); // the reproduction ended without a checkout
    pushSegment(buffer, 'bg', 2);
    expect(buffer.hasMark()).toBe(false);
    expect(buffer.events(false)).toEqual([]);
  });

  it('cancelMark clears an established mark too', () => {
    const buffer = new SegmentBuffer<string>();
    buffer.markNextCheckout();
    pushSegment(buffer, 'r', 2);
    expect(buffer.hasMark()).toBe(true);
    buffer.cancelMark();
    expect(buffer.hasMark()).toBe(false);
  });
});

describe('SegmentBuffer held ceiling', () => {
  it('stops growing at maxHeld while held: oldest shed, newest kept, still starts Meta,Full', () => {
    const buffer = new SegmentBuffer<TestEvent>(2, 3);
    buffer.hold();
    // Marking everything as "the reproduction" reads the raw held/shed
    // content via events(false) -- unaffected by the idle-window boundary
    // this test isn't exercising (it starts hold() on a fresh buffer, so
    // events(true) here would show nothing to shed in the first place).
    buffer.markNextCheckout();
    for (const name of ['a', 'b', 'c', 'd', 'e']) {
      checkout(buffer, name, 1);
    }
    const events = buffer.events(false);
    expect(ids(events)).toEqual([
      'c-meta',
      'c-full',
      'c-inc0',
      'd-meta',
      'd-full',
      'd-inc0',
      'e-meta',
      'e-full',
      'e-inc0',
    ]);
    expect(events[0]!.type).toBe(4);
    expect(events[1]!.type).toBe(2);
  });

  it('release still trims down to keep', () => {
    const buffer = new SegmentBuffer<TestEvent>(2, 3);
    buffer.hold();
    buffer.markNextCheckout(); // see the note above: reads raw held content
    for (const name of ['a', 'b', 'c', 'd']) {
      checkout(buffer, name, 0);
    }
    expect(ids(buffer.events(false)).filter((i) => i.endsWith('-full'))).toEqual([
      'b-full',
      'c-full',
      'd-full',
    ]);
    // release() clears both the hold-boundary and the mark, so events(true)
    // is unfiltered again afterward -- this half is unaffected by the fix.
    buffer.release();
    expect(ids(buffer.events(true)).filter((i) => i.endsWith('-full'))).toEqual([
      'c-full',
      'd-full',
    ]);
  });

  it('defaults to a ceiling of 40 segments while held', () => {
    const buffer = new SegmentBuffer<TestEvent>();
    buffer.hold();
    buffer.markNextCheckout(); // see the note above: reads raw held content
    for (let i = 0; i < 60; i++) {
      checkout(buffer, `s${i}`, 0);
    }
    expect(buffer.size()).toBe(DEFAULT_MAX_HELD);
    expect(ids(buffer.events(false))[1]).toBe('s20-full');
  });

  it("clamps the mark without throwing when a held reproduction's marked segment is shed", () => {
    const buffer = new SegmentBuffer<TestEvent>(2, 3);
    buffer.hold();
    checkout(buffer, 'a', 0);
    buffer.markNextCheckout();
    checkout(buffer, 'r', 0);
    expect(buffer.hasMark()).toBe(true);
    for (const name of ['c', 'd', 'e']) {
      checkout(buffer, name, 0);
    }
    expect(() => buffer.events(false)).not.toThrow();
    expect(buffer.hasMark()).toBe(true);
    // The marked segment is gone; the mark clamps to the earliest survivor.
    expect(ids(buffer.events(false))).toEqual([
      'c-meta',
      'c-full',
      'd-meta',
      'd-full',
      'e-meta',
      'e-full',
    ]);
  });
});
