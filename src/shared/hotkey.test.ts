import { describe, expect, it } from 'vitest';
import { DEFAULT_HOTKEY, matchesHotkey, parseHotkey } from './hotkey';

const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', init);

describe('hotkey', () => {
  it('parses the default and matches by code, so macOS Alt (which turns A into Å) still works', () => {
    const hotkey = parseHotkey(DEFAULT_HOTKEY)!;
    expect(hotkey).toEqual({ alt: true, shift: true, ctrl: false, meta: false, code: 'KeyA' });
    expect(
      matchesHotkey(key({ code: 'KeyA', key: 'Å', altKey: true, shiftKey: true }), hotkey),
    ).toBe(true);
    expect(matchesHotkey(key({ code: 'KeyA', key: 'A', shiftKey: true }), hotkey)).toBe(false);
    expect(
      matchesHotkey(key({ code: 'KeyA', altKey: true, shiftKey: true, ctrlKey: true }), hotkey),
    ).toBe(false);
  });

  it('accepts aliases, digits and function keys', () => {
    expect(parseHotkey('ctrl+option+7')).toEqual({
      alt: true,
      shift: false,
      ctrl: true,
      meta: false,
      code: 'Digit7',
    });
    expect(parseHotkey('Cmd+Shift+F2')?.code).toBe('F2');
  });

  it('refuses anything that would fire while typing, or is not one key', () => {
    for (const invalidHotkey of ['A', 'Shift+A', 'Alt+Shift', 'Alt+A+B', 'Alt+Enter', '']) {
      expect(parseHotkey(invalidHotkey)).toBeNull();
    }
  });
});
