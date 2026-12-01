// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';

// The durable purpose: fail if any module reachable from the entries touches
// window/document at import time or from the public API, which would break
// server-side rendering of a host page (Next.js, Remix, ...).
describe('server-side rendering (no DOM globals)', () => {
  it('runs in an environment without window or document', () => {
    expect(typeof window).toBe('undefined');
    expect(typeof document).toBe('undefined');
  });

  it('imports the entries and the public API is a silent no-op', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const api = await import('./index');
      await import('./adapters/react/index');
      expect(() => {
        api.init({ baseUrl: 'https://help.example.com', siteKey: 'hoc_abc' });
        api.identify({ email: 'ada@example.com' });
        api.setContext({ plan: 'pro' });
        api.open();
        api.close();
        api.identify(null);
        api.destroy();
      }).not.toThrow();
      expect(api.getState()).toEqual({ mode: null, status: 'disabled' });
      expect(api.getState()).toBe(api.getState());
      const unsubscribe = api.subscribe(() => {});
      expect(() => unsubscribe()).not.toThrow();
    } finally {
      warn.mockRestore();
    }
  });

  it('renders <WidgetProvider> to a string', async () => {
    const { WidgetProvider } = await import('./adapters/react/index');
    const html = renderToString(
      createElement(
        WidgetProvider,
        {
          baseUrl: 'https://help.example.com',
          siteKey: 'hoc_abc',
          user: { email: 'ada@example.com' },
        },
        createElement('p', null, 'hello'),
      ),
    );
    expect(html).toContain('hello');
  });
});
