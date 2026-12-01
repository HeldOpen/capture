import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startPicking } from './picker';

let clicks = 0;
let pointerDowns = 0;
let stop: (() => void) | null = null;
beforeEach(() => {
  clicks = 0;
  pointerDowns = 0;
  document.body.innerHTML = `<button id="b">Save</button><div id="own"></div>`;
  document.getElementById('b')!.addEventListener('click', () => clicks++);
  document.getElementById('b')!.addEventListener('pointerdown', () => pointerDowns++);
});
afterEach(() => {
  stop?.();
  stop = null;
  vi.restoreAllMocks();
});

const createHandlers = () => ({
  isOwn: vi.fn((target: EventTarget | null) => target === document.getElementById('own')),
  onHover: vi.fn(),
  onPick: vi.fn(),
  onCancel: vi.fn(),
});

describe('startPicking', () => {
  it("consumes the press and pins the target: the app's handlers never run", () => {
    const handlers = createHandlers();
    stop = startPicking(window, handlers);
    document
      .getElementById('b')!
      .dispatchEvent(new Event('pointerdown', { bubbles: true, cancelable: true }));
    document.getElementById('b')!.click();
    expect(clicks).toBe(0);
    expect(pointerDowns).toBe(0);
    expect(handlers.onPick).toHaveBeenCalledWith(document.getElementById('b'));
  });

  it('Alt+click passes through to the app', () => {
    const handlers = createHandlers();
    stop = startPicking(window, handlers);
    document
      .getElementById('b')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true, altKey: true }));
    expect(clicks).toBe(1);
    expect(handlers.onPick).not.toHaveBeenCalled();
  });

  it('ignores events on the widget itself, Esc cancels, Enter pins the hovered element', () => {
    const handlers = createHandlers();
    stop = startPicking(window, handlers);
    document.getElementById('own')!.click();
    expect(handlers.onPick).not.toHaveBeenCalled();
    document.getElementById('b')!.dispatchEvent(new Event('pointermove', { bubbles: true }));
    expect(handlers.onHover).toHaveBeenLastCalledWith(document.getElementById('b'));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(handlers.onPick).toHaveBeenCalledWith(document.getElementById('b'));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(handlers.onCancel).toHaveBeenCalled();
  });

  it('removes every listener it added', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    startPicking(window, createHandlers())();
    expect(remove.mock.calls.map((call) => call[0]).sort()).toEqual(
      add.mock.calls.map((call) => call[0]).sort(),
    );
    document.getElementById('b')!.click();
    expect(clicks).toBe(1);
  });
});
