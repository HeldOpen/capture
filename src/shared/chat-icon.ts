import { svg } from './svg';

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
