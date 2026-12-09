import { describe, expect, it } from 'vitest';
import { createChatIcon } from './chat-icon';

describe('createChatIcon', () => {
  it('paints the whole mark with its own gradient, never currentColor', () => {
    const icon = createChatIcon();
    const gradientId = icon.querySelector('linearGradient')!.id;
    const paint = `url(#${gradientId})`;
    expect(icon.querySelectorAll('path, circle')).toHaveLength(5);
    expect(icon.querySelector('g')!.getAttribute('fill')).toBe(paint);
    expect(icon.querySelector('path[fill=none]')!.getAttribute('stroke')).toBe(paint);
    expect(icon.innerHTML).not.toContain('currentColor');
  });

  it('gives every instance its own gradient id so several can share a page', () => {
    const ids = [createChatIcon(), createChatIcon()].map(
      (icon) => icon.querySelector('linearGradient')!.id,
    );
    expect(ids[0]).not.toBe(ids[1]);
  });
});
