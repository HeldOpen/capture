import { BLOCK_ATTR } from '../../src/shared/attrs';
import { REDACTION_LABELS, findRedactions } from './redaction';
import './redaction-layer.css';

export type RedactionLayer = {
  setVisible(visible: boolean): void;
  destroy(): void;
};

/**
 * Paints a labelled box over every element the widget hides, so you can see
 * what a replay or screenshot would lose. The layer is itself blocked, so the
 * widget never records it, and it never takes the pointer.
 */
export function mountRedactionLayer(root: Element): RedactionLayer {
  const layer = document.createElement('div');
  layer.setAttribute('data-redaction-layer', '');
  layer.setAttribute(BLOCK_ATTR, '');
  layer.style.pointerEvents = 'none';
  document.body.append(layer);

  let visible = false;
  let frame = 0;

  const draw = () => {
    frame = 0;
    layer.replaceChildren();
    if (!visible) {
      return;
    }
    for (const { kind, element } of findRedactions(root)) {
      const rect = element.getBoundingClientRect();
      const box = document.createElement('div');
      box.dataset.redaction = kind;
      box.textContent = REDACTION_LABELS[kind];
      box.style.cssText = `left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;`;
      layer.append(box);
    }
  };
  const schedule = () => {
    if (visible && !frame) {
      frame = requestAnimationFrame(draw);
    }
  };

  // Scroll events do not bubble, so listen in the capture phase to catch scrolling containers too.
  window.addEventListener('scroll', schedule, { capture: true, passive: true });
  window.addEventListener('resize', schedule);
  const resizes = new ResizeObserver(schedule);
  resizes.observe(root);
  const mutations = new MutationObserver(schedule);
  mutations.observe(root, { subtree: true, childList: true, attributes: true });

  return {
    setVisible(next) {
      visible = next;
      draw();
    },
    destroy() {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule, { capture: true });
      window.removeEventListener('resize', schedule);
      resizes.disconnect();
      mutations.disconnect();
      layer.remove();
    },
  };
}
