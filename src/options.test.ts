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

describe('features', () => {
  it('names @heldopen/chat when chat is asked for, instead of ignoring it', () => {
    for (const features of [['chat'], ['capture', 'chat']]) {
      expect(() => resolveWidgetOptions({ ...base, features: features as never })).toThrow(
        '@heldopen/chat',
      );
    }
  });

  it('still refuses other unknown features without naming the chat package', () => {
    expect(() => resolveWidgetOptions({ ...base, features: ['video'] as never })).toThrow(
      /capture and\/or annotation/,
    );
  });
});
