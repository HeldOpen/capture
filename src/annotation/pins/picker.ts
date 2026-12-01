export type PickHandlers = {
  isOwn(target: EventTarget | null): boolean;
  onHover(hoverTarget: Element | null): void;
  onPick(hoverTarget: Element): void;
  onCancel(): void;
};

/** Press-like events a pick consumes, so the app never sees half a click. */
const PRESS_EVENTS = [
  'pointerdown',
  'pointerup',
  'mousedown',
  'mouseup',
  'click',
  'auxclick',
  'dblclick',
  'contextmenu',
] as const;

/**
 * Capture-phase listeners on window exist only while picking. preventDefault + stopImmediatePropagation happen only
 * for what a pick consumes: a press on the page without Alt. Alt passes
 * through (open a menu, then pin inside it). Returns the remover.
 */
export function startPicking(win: Window, handlers: PickHandlers): () => void {
  let hovered: Element | null = null;
  // The real target inside an open shadow root, not the retargeted host.
  const eventOrigin = (event: Event): EventTarget | null =>
    typeof event.composedPath === 'function'
      ? (event.composedPath()[0] ?? event.target)
      : event.target;
  const asElement = (target: EventTarget | null): Element | null =>
    target && (target as Node).nodeType === 1 ? (target as Element) : null;

  const onMove = (event: Event) => {
    const target = eventOrigin(event);
    const hoverTarget = handlers.isOwn(target) ? null : asElement(target);
    if (hoverTarget !== hovered) {
      hovered = hoverTarget;
      handlers.onHover(hoverTarget);
    }
  };
  const onPress = (event: Event) => {
    const target = eventOrigin(event);
    if (handlers.isOwn(target) || (event as MouseEvent).altKey) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    const pickedElement = asElement(target);
    if (event.type === 'click' && pickedElement) {
      handlers.onPick(pickedElement);
    }
  };
  const onKey = (event: KeyboardEvent) => {
    if (handlers.isOwn(eventOrigin(event))) {
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      handlers.onCancel();
    } else if (event.key === 'Enter' && hovered) {
      event.preventDefault();
      event.stopImmediatePropagation();
      handlers.onPick(hovered);
    }
  };
  win.addEventListener('pointermove', onMove, true);
  for (const type of PRESS_EVENTS) {
    win.addEventListener(type, onPress, true);
  }
  win.addEventListener('keydown', onKey, true);
  return () => {
    win.removeEventListener('pointermove', onMove, true);
    for (const type of PRESS_EVENTS) {
      win.removeEventListener(type, onPress, true);
    }
    win.removeEventListener('keydown', onKey, true);
    handlers.onHover(null);
  };
}
