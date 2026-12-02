import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountRedactionLayer } from './redaction-layer';

beforeEach(() => {
  // jsdom has no ResizeObserver; browsers do.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

function setup() {
  document.body.innerHTML = `<div id="page"><section data-ho-block>card</section><input type="password" /><input /></div>`;
  return mountRedactionLayer(document.getElementById('page')!);
}
const boxes = () => [...document.querySelectorAll<HTMLElement>('[data-redaction]')];

describe('redaction layer', () => {
  it('draws one labelled box per redacted element', () => {
    const layer = setup();
    layer.setVisible(true);
    expect(boxes().map((box) => box.dataset.redaction)).toEqual(['blocked', 'password', 'field']);
    expect(boxes().map((box) => box.textContent)).toEqual(['Blocked', 'Password', 'Masked field']);
  });

  it('draws nothing while hidden and again when shown', () => {
    const layer = setup();
    layer.setVisible(true);
    layer.setVisible(false);
    expect(boxes()).toHaveLength(0);
    layer.setVisible(true);
    expect(boxes()).toHaveLength(3);
  });

  it('is itself blocked from the widget and never intercepts the pointer', () => {
    const layer = setup();
    layer.setVisible(true);
    const root = document.querySelector<HTMLElement>('[data-redaction-layer]')!;
    expect(root.hasAttribute('data-ho-block')).toBe(true);
    expect(root.style.pointerEvents).toBe('none');
  });

  it('removes itself on destroy', () => {
    const layer = setup();
    layer.setVisible(true);
    layer.destroy();
    expect(document.querySelector('[data-redaction-layer]')).toBeNull();
  });
});
