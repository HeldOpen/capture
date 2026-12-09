import { svg } from './svg';

let instances = 0;

/**
 * The Held Open chat mark: an open ring with a tail and three dots, for the
 * chat button beside or instead of the ring. Geometry and gradient are copied
 * from brand/icons/chat.svg (brand repo, clients/heldopen); a feature mark
 * keeps its gradient, so it never takes currentColor. Gradient ids are unique
 * per instance because several icons can share one shadow root.
 */
export function createChatIcon(): SVGSVGElement {
  const id = `ho-chat-mark-${instances++}`;
  const icon = svg('svg', { viewBox: '0 0 128 128', 'aria-hidden': 'true', focusable: 'false' });
  icon.setAttribute('part', 'chat-icon');
  icon.innerHTML =
    `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="-2" y1="43.2" x2="168" y2="85.6">` +
    '<stop offset="0" stop-color="#2ec4b6"/><stop offset="1" stop-color="#1b1b6f"/></linearGradient>' +
    `<g fill="url(#${id})">` +
    `<path fill="none" stroke="url(#${id})" stroke-width="15.24" d="M91.79 31.23A40 40 0 1 1 64.0 20.0"/>` +
    '<path d="M46.54 103.23L17.39 105.01L22.84 81.89A46.62 46.62 0 0 0 46.54 103.23Z"/>' +
    '<circle cx="49" cy="60" r="5.5"/><circle cx="64" cy="60" r="5.5"/><circle cx="79" cy="60" r="5.5"/></g>';
  return icon;
}
