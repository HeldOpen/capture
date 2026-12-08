const SVG_NS = 'http://www.w3.org/2000/svg';

/** circle-stroke.svg's own box: a 28.0066 radius ring with a 0.381 x radius stroke. */
const VIEW_BOX = 66.686;
const CENTRE = VIEW_BOX / 2;
const RADIUS = 28.006622;
const STROKE = 10.6692;
/**
 * The path starts here, at the gap's left edge (clockwise from 3 o'clock). The
 * arc always ends at this angle, so animating the gap moves only its right edge.
 */
const GAP_LEFT_EDGE_DEGREES = -90.8;

const svg = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string>) => {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) {
    node.setAttribute(name, value);
  }
  return node;
};

/** A speech bubble, for the chat button beside or instead of the ring. */
export function createChatIcon(): SVGSVGElement {
  const icon = svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' });
  icon.setAttribute('part', 'chat-icon');
  icon.append(
    svg('path', {
      d: 'M4 4h16v12H10l-5 4v-4H4z',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '2',
      'stroke-linejoin': 'round',
    }),
  );
  return icon;
}

/**
 * The Held Open ring as a real circle, so the gap can animate. `pathLength` is
 * 360 so a dash pattern reads in degrees: the CSS sets the gap per
 * state, and the gradient stops come from `--ring-start` / `--ring-end`.
 */
export function createRing(): SVGSVGElement {
  const ring = svg('svg', {
    viewBox: `0 0 ${VIEW_BOX} ${VIEW_BOX}`,
    'aria-hidden': 'true',
    focusable: 'false',
  });
  ring.setAttribute('part', 'ring');

  // The circle is rotated, which rotates a gradient with it; turn the gradient back
  // so it still runs top-left to bottom-right like the logo's.
  const gradient = svg('linearGradient', {
    id: 'ho-ring',
    gradientUnits: 'userSpaceOnUse',
    x1: '0',
    y1: '0',
    x2: String(VIEW_BOX),
    y2: String(VIEW_BOX),
    gradientTransform: `rotate(${-GAP_LEFT_EDGE_DEGREES} ${CENTRE} ${CENTRE})`,
  });
  gradient.append(
    svg('stop', { offset: '0%', class: 'ring-start' }),
    svg('stop', { offset: '100%', class: 'ring-end' }),
  );
  ring.append(gradient);

  ring.append(
    svg('circle', {
      class: 'ring-arc',
      cx: String(CENTRE),
      cy: String(CENTRE),
      r: String(RADIUS),
      pathLength: '360',
      fill: 'none',
      stroke: 'url(#ho-ring)',
      'stroke-width': String(STROKE),
      transform: `rotate(${GAP_LEFT_EDGE_DEGREES} ${CENTRE} ${CENTRE})`,
    }),
  );
  return ring;
}
