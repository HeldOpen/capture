export type Hotkey = { alt: boolean; shift: boolean; ctrl: boolean; meta: boolean; code: string };

export const DEFAULT_HOTKEY = 'Alt+Shift+A';

/**
 * "Alt+Shift+A" -> a KeyboardEvent.code matcher. Matching by code, not key,
 * is deliberate: Alt on macOS rewrites the key (Alt+Shift+A -> "Å"). A bare
 * letter or Shift+letter is refused: it would fire while the user types.
 */
export function parseHotkey(spec: string): Hotkey | null {
  const hotkey: Hotkey = { alt: false, shift: false, ctrl: false, meta: false, code: '' };
  for (const raw of spec.split('+')) {
    const part = raw.trim().toLowerCase();
    switch (part) {
      case 'alt':
      case 'option':
        hotkey.alt = true;
        continue;
      case 'shift':
        hotkey.shift = true;
        continue;
      case 'ctrl':
      case 'control':
        hotkey.ctrl = true;
        continue;
      case 'meta':
      case 'cmd':
      case 'command':
        hotkey.meta = true;
        continue;
    }
    if (hotkey.code || !part) {
      return null;
    } else if (/^[a-z]$/.test(part)) {
      hotkey.code = `Key${part.toUpperCase()}`;
    } else if (/^[0-9]$/.test(part)) {
      hotkey.code = `Digit${part}`;
    } else if (/^f([1-9]|1[0-2])$/.test(part)) {
      hotkey.code = part.toUpperCase();
    } else {
      return null;
    }
  }
  return hotkey.code && (hotkey.alt || hotkey.ctrl || hotkey.meta) ? hotkey : null;
}

export function matchesHotkey(event: KeyboardEvent, hotkey: Hotkey): boolean {
  return (
    event.code === hotkey.code &&
    event.altKey === hotkey.alt &&
    event.shiftKey === hotkey.shift &&
    event.ctrlKey === hotkey.ctrl &&
    event.metaKey === hotkey.meta
  );
}
