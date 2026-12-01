import { describe, expect, it, vi } from 'vitest';
import { watchRoute } from './route';

describe('watchRoute', () => {
  it('reports pushState, replaceState, popstate and hashchange, and restores only its own patch', () => {
    const original = history.pushState;
    const onChange = vi.fn();
    const stop = watchRoute(window, onChange);
    history.pushState(null, '', '/a');
    history.replaceState(null, '', '/b');
    window.dispatchEvent(new PopStateEvent('popstate'));
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(onChange).toHaveBeenCalledTimes(4);
    expect(location.pathname).toBe('/b');
    const laterWrapper = function (this: History, ...args: Parameters<History['pushState']>) {
      return original.apply(this, args);
    };
    history.pushState = laterWrapper; // another library wrapped after us
    stop();
    expect(history.pushState).toBe(laterWrapper);
    history.pushState = original;
  });

  it('restores the original when still ours, and stops reporting', () => {
    const original = history.pushState;
    const onChange = vi.fn();
    watchRoute(window, onChange)();
    expect(history.pushState).toBe(original);
    history.pushState(null, '', '/c');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(onChange).not.toHaveBeenCalled();
  });
});
