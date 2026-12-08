import { StrictMode, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WidgetState } from '../../types';

const calls: string[] = [];
let state: WidgetState = { mode: null, status: 'disabled' };
const subscribers = new Set<(state: WidgetState) => void>();
vi.mock('../../index', () => ({
  init: vi.fn((options: { siteKey: string }) => calls.push(`init:${options.siteKey}`)),
  identify: vi.fn((user: { email: string } | null) =>
    calls.push(`identify:${user?.email ?? 'null'}`),
  ),
  setContext: vi.fn((context: Record<string, string>) =>
    calls.push(`context:${JSON.stringify(context)}`),
  ),
  open: vi.fn((mode?: string) => calls.push(`open:${mode ?? 'default'}`)),
  close: vi.fn(() => calls.push('close')),
  destroy: vi.fn(() => calls.push('destroy')),
  getState: () => state,
  subscribe: (listener: (state: WidgetState) => void) => {
    subscribers.add(listener);
    return () => subscribers.delete(listener);
  },
  blockProps: { 'data-ho-block': '' },
  maskProps: { 'data-ho-mask': '' },
}));

import * as core from '../../index';
import { WidgetProvider, useWidget } from './index';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const baseOptions = { siteKey: 'hoc_abc' };
const ada = { email: 'ada@example.com', name: 'Ada' };
let root: Root;
let container: HTMLElement;

beforeEach(() => {
  calls.length = 0;
  vi.clearAllMocks();
  state = { mode: null, status: 'disabled' };
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

function Probe() {
  const { open, close, mode, status } = useWidget();
  return (
    <>
      <button data-status={status} data-mode={mode} onClick={() => open('annotation')} />
      <button onClick={close} />
    </>
  );
}

describe('WidgetProvider', () => {
  it('does not initialize or identify for a null or undefined user', () => {
    act(() => root.render(<WidgetProvider {...baseOptions} user={null} />));
    act(() => root.render(<WidgetProvider {...baseOptions} user={undefined} />));
    expect(calls).toEqual([]);
  });

  it('starts chat for an anonymous visitor and keeps it through login and logout', () => {
    const chat = {
      ...baseOptions,
      features: ['chat'] as const,
      chat: { launcher: 'menu' as const },
    };
    act(() => root.render(<WidgetProvider {...chat} user={undefined} />));
    expect(calls).toEqual(['init:hoc_abc', 'context:{}']);
    expect(core.init).toHaveBeenCalledWith(expect.objectContaining({ chat: chat.chat }));
    act(() => root.render(<WidgetProvider {...chat} user={ada} />));
    expect(calls.slice(2)).toEqual(['identify:ada@example.com', 'context:{}']);
    act(() => root.render(<WidgetProvider {...chat} user={null} />));
    expect(calls.slice(4)).toEqual(['identify:null', 'context:{}']);
  });

  it('identifies then supplies context, clears identity on logout, and can restart', () => {
    act(() =>
      root.render(<WidgetProvider {...baseOptions} user={ada} context={{ plan: 'pro' }} />),
    );
    expect(calls).toEqual(['init:hoc_abc', 'identify:ada@example.com', 'context:{"plan":"pro"}']);
    act(() => root.render(<WidgetProvider {...baseOptions} user={null} />));
    expect(calls.at(-1)).toBe('identify:null');
    act(() => root.render(<WidgetProvider {...baseOptions} user={ada} />));
    expect(calls.slice(-3)).toEqual(['init:hoc_abc', 'identify:ada@example.com', 'context:{}']);
  });

  it('destroys configuration on unmount even after the user has logged out', () => {
    act(() => root.render(<WidgetProvider {...baseOptions} user={ada} />));
    act(() => root.render(<WidgetProvider {...baseOptions} user={null} />));
    act(() => root.unmount());
    expect(calls.at(-1)).toBe('destroy');
    root = createRoot(container);
  });

  it('compares user, configuration and context by value', () => {
    act(() =>
      root.render(
        <WidgetProvider
          {...baseOptions}
          features={['annotation']}
          annotation={{ hotkey: false }}
          user={{ ...ada }}
          context={{ b: '2', a: '1' }}
        />,
      ),
    );
    const previous = [...calls];
    act(() =>
      root.render(
        <WidgetProvider
          {...baseOptions}
          features={['annotation']}
          annotation={{ hotkey: false }}
          user={{ ...ada }}
          context={{ a: '1', b: '2' }}
        />,
      ),
    );
    expect(calls).toEqual(previous);
  });

  it('reapplies unchanged context after an identity change', () => {
    act(() =>
      root.render(<WidgetProvider {...baseOptions} user={ada} context={{ plan: 'pro' }} />),
    );
    calls.length = 0;
    act(() =>
      root.render(
        <WidgetProvider
          {...baseOptions}
          user={{ email: 'grace@example.com' }}
          context={{ plan: 'pro' }}
        />,
      ),
    );
    expect(calls).toEqual(['identify:grace@example.com', 'context:{"plan":"pro"}']);
  });

  it('re-identifies and reapplies context after every configuration change', () => {
    act(() => root.render(<WidgetProvider {...baseOptions} user={ada} context={{ a: '1' }} />));
    calls.length = 0;
    act(() =>
      root.render(
        <WidgetProvider {...baseOptions} siteKey="hoc_new" user={ada} context={{ a: '1' }} />,
      ),
    );
    expect(calls).toEqual(['init:hoc_new', 'identify:ada@example.com', 'context:{"a":"1"}']);
  });

  it('forwards annotation-only options, initial mode and nested capture options', () => {
    const options = {
      features: ['annotation'] as const,
      initialMode: 'annotation' as const,
      launcher: false,
      position: 'bottom-right' as const,
      capture: { closeOnSubmit: true },
      annotation: { hotkey: false as const, keepHashRoute: true, warnOnLeave: false },
    };
    act(() => root.render(<WidgetProvider {...baseOptions} {...options} user={ada} />));
    expect(vi.mocked(core.init).mock.calls.at(-1)?.[0]).toEqual({ ...baseOptions, ...options });
  });

  it('forwards a launcher container selector', () => {
    act(() =>
      root.render(<WidgetProvider {...baseOptions} launcherContainer="#feedback" user={ada} />),
    );
    expect(vi.mocked(core.init).mock.calls.at(-1)?.[0]).toEqual({
      ...baseOptions,
      launcherContainer: '#feedback',
    });
  });

  it('leaves one active initialization under StrictMode', () => {
    act(() =>
      root.render(
        <StrictMode>
          <WidgetProvider {...baseOptions} user={ada} context={{ v: '1' }} />
        </StrictMode>,
      ),
    );
    expect(
      calls.filter((call) => call.startsWith('init')).length -
        calls.filter((call) => call === 'destroy').length,
    ).toBe(1);
    expect(calls.slice(-2)).toEqual(['identify:ada@example.com', 'context:{"v":"1"}']);
  });

  it('updates context only for value changes and clears it when removed', () => {
    act(() => root.render(<WidgetProvider {...baseOptions} user={ada} context={{ a: '1' }} />));
    act(() => root.render(<WidgetProvider {...baseOptions} user={ada} context={{ a: '1' }} />));
    expect(calls.filter((call) => call.startsWith('context'))).toHaveLength(1);
    act(() => root.render(<WidgetProvider {...baseOptions} user={ada} context={{ a: '2' }} />));
    act(() => root.render(<WidgetProvider {...baseOptions} user={ada} />));
    expect(calls.slice(-2)).toEqual(['context:{"a":"2"}', 'context:{}']);
  });

  it('warns once and keeps a sibling provider inert, including its controls', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    act(() =>
      root.render(
        <>
          <WidgetProvider {...baseOptions} user={ada} />
          <WidgetProvider {...baseOptions} siteKey="hoc_second" user={ada}>
            <Probe />
          </WidgetProvider>
        </>,
      ),
    );
    expect(calls).toEqual(['init:hoc_abc', 'identify:ada@example.com', 'context:{}']);
    expect(warn).toHaveBeenCalledOnce();
    calls.length = 0;
    act(() => container.querySelector('button')!.click());
    act(() =>
      root.render(
        <>
          <WidgetProvider {...baseOptions} user={ada} />
          <WidgetProvider {...baseOptions} siteKey="hoc_second" user={null} />
        </>,
      ),
    );
    expect(calls).toEqual([]);
  });

  it('keeps a nested provider inert', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    act(() =>
      root.render(
        <WidgetProvider {...baseOptions} user={ada}>
          <WidgetProvider {...baseOptions} siteKey="hoc_inner" user={ada} />
        </WidgetProvider>,
      ),
    );
    expect(calls).toEqual(['init:hoc_abc', 'identify:ada@example.com', 'context:{}']);
  });
});

describe('useWidget', () => {
  it('exposes live mode/status and both controls inside the owning provider', () => {
    act(() =>
      root.render(
        <WidgetProvider {...baseOptions} user={ada}>
          <Probe />
        </WidgetProvider>,
      ),
    );
    act(() => {
      state = { mode: 'annotation', status: 'idle' };
      for (const listener of subscribers) {
        listener(state);
      }
    });
    const buttons = container.querySelectorAll('button');
    expect(buttons[0]!.dataset.status).toBe('idle');
    expect(buttons[0]!.dataset.mode).toBe('annotation');
    act(() => buttons[0]!.click());
    act(() => buttons[1]!.click());
    expect(calls.slice(-2)).toEqual(['open:annotation', 'close']);
  });

  it('is disabled outside a provider and does not control the singleton', () => {
    state = { mode: 'capture', status: 'recording' };
    act(() => root.render(<Probe />));
    const buttons = container.querySelectorAll('button');
    expect(buttons[0]!.dataset.status).toBe('disabled');
    act(() => buttons[0]!.click());
    act(() => buttons[1]!.click());
    expect(calls).toEqual([]);
  });

  it('renders disabled server state without running lifecycle effects', () => {
    const html = renderToString(
      <WidgetProvider {...baseOptions} user={ada}>
        <Probe />
      </WidgetProvider>,
    );
    expect(html).toContain('data-status="disabled"');
    expect(calls).toEqual([]);
  });
});
