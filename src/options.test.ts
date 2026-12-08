import { describe, expect, it } from 'vitest';
import { resolveWidgetOptions } from './options';

const base = { siteKey: 'hoc_1' };

describe('launcherContainer', () => {
  it('defaults to a floating launcher', () => {
    expect(resolveWidgetOptions(base).launcherContainer).toBeNull();
  });

  it('accepts a selector or an element', () => {
    const element = document.createElement('div');
    expect(
      resolveWidgetOptions({ ...base, launcherContainer: '#feedback' }).launcherContainer,
    ).toBe('#feedback');
    expect(resolveWidgetOptions({ ...base, launcherContainer: element }).launcherContainer).toBe(
      element,
    );
  });

  it('rejects anything else with a message that names the option', () => {
    for (const bad of ['', '   ', 5, {}, []]) {
      expect(() => resolveWidgetOptions({ ...base, launcherContainer: bad as never })).toThrow(
        /launcherContainer/,
      );
    }
  });
});

describe('chat options', () => {
  it('puts chat in the menu unless a bubble is asked for', () => {
    const resolve = (chat?: { launcher?: 'bubble' }) =>
      resolveWidgetOptions({ siteKey: 's', features: ['chat'], chat });
    expect(resolve()).toMatchObject({ initialMode: 'chat', chat: { launcher: 'menu' } });
    expect(resolve({ launcher: 'bubble' }).chat.launcher).toBe('bubble');
  });

  it('refuses an unknown launcher only when chat is enabled', () => {
    const chat = { launcher: 'tab' as 'menu' };
    expect(() => resolveWidgetOptions({ siteKey: 's', features: ['chat'], chat })).toThrow(
      'chat.launcher',
    );
    expect(() => resolveWidgetOptions({ siteKey: 's', chat })).not.toThrow();
  });
});
