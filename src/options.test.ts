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
