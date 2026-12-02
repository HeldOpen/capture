import { describe, expect, it } from 'vitest';
import css from './launcher.css?inline';
import { createRing } from './ring';

describe('ring', () => {
  it('starts its path at the gap’s left edge so only the right edge ever moves', () => {
    const arc = createRing().querySelector('.ring-arc')!;
    // The mark's gap runs from -90.8deg (left edge) to -47deg (right edge).
    expect(arc.getAttribute('transform')).toBe('rotate(-90.8 33.343 33.343)');
    expect(arc.getAttribute('pathLength')).toBe('360');
  });

  it('draws the arc after a leading gap, ending exactly where the path started', () => {
    // dasharray: 0-length dash, gap, arc, 0-length gap. The arc always ends at the
    // path's end (the fixed left edge); changing --gap moves only its start.
    expect(css).toContain('stroke-dasharray: 0 var(--gap) var(--arc) 0');
    expect(css).not.toContain('stroke-dashoffset');
  });

  it('opens by 15 degrees on hover and focus and closes completely when pressed', () => {
    expect(css.match(/--gap: 58\.8;/g)?.length).toBeGreaterThanOrEqual(2);
    expect(css).toMatch(/--gap: 0;/);
    expect(css).not.toContain('--shift');
  });
});
