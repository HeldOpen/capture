/**
 * The shadow boundary retargets key events to the host element, so a page's
 * hotkeys (which skip inputs) would fire on every letter typed in the widget.
 */
export function keepKeysInside(element: HTMLElement): void {
  for (const type of ['keydown', 'keyup', 'keypress']) {
    element.addEventListener(type, (event) => event.stopPropagation());
  }
}

/** Enter and Escape also confirm or cancel an input method; 229 is how Safari reports that. */
export const isComposing = (event: KeyboardEvent): boolean =>
  event.isComposing || event.keyCode === 229;
