import { describe, expect, it } from 'vitest';
import css from './base.css?inline';

/** The declarations of the rule whose selector list includes `selector`. */
function rule(selector: string): string {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [, selectors = '', body = ''] of withoutComments.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (selectors.split(',').some((candidate) => candidate.trim() === selector)) {
      return body;
    }
  }
  return '';
}

describe('primary button hover', () => {
  const hover = rule('button[data-variant="primary"]:hover:not(:disabled)');

  it('sets its own background and text color, so the neutral hover surface cannot win', () => {
    expect(hover).toContain('background: var(--accent-hover)');
    expect(hover).toContain('color: var(--accent-hover-fg)');
  });

  it('covers pressed toggle buttons too', () => {
    expect(css).toContain('button[aria-pressed="true"]:hover:not(:disabled)');
  });

  it('can be themed from the host page', () => {
    expect(css).toContain('--accent-hover: var(--ho-accent-hover');
    expect(css).toContain('--accent-hover-fg: var(--ho-accent-hover-fg');
  });
});
