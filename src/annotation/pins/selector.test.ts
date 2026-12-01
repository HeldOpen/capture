import { beforeEach, describe, expect, it } from 'vitest';
import { buildSelector } from './selector';

const $ = (selector: string) => document.querySelector(selector)!;

beforeEach(() => {
  document.body.innerHTML = `
    <header><nav aria-label="Main"><a href="/a">A</a></nav></header>
    <main>
      <form id="settings-form">
        <div class="flex gap-2 px-4 css-1x2y3z"><button class="btn _a1b2c" type="submit">Save</button></div>
        <div class="flex gap-2"><button type="button">Cancel</button></div>
      </form>
      <ul><li><button data-testid="del-1">Delete</button></li><li><button data-testid="del-2">Delete</button></li></ul>
      <div id="radix-:r12:"><span id="a8f3e9c2d1b7">gen</span></div>
      <p data-ho-source="src/routes/x.tsx:42:7" data-testid="intro">Hi</p>
      <button aria-label="Close dialog">x</button>
    </main>`;
});

describe('buildSelector', () => {
  it('prefers data-ho-source, then test ids', () => {
    expect(buildSelector($('p')).selector).toBe('[data-ho-source="src/routes/x.tsx:42:7"]');
    expect(buildSelector($('[data-testid=del-2]')).selector).toBe('[data-testid="del-2"]');
  });

  it('skips generated ids and hashed/utility classes, anchoring at a stable ancestor', () => {
    const selector = buildSelector($('form button[type=submit]')).selector;
    expect(selector).toBe('#settings-form > div:nth-of-type(1) > button.btn');
    expect(selector).not.toMatch(/css-|_a1b2c|flex|px-4/);
    expect(buildSelector($('#a8f3e9c2d1b7')).selector).not.toContain('a8f3e9c2d1b7');
  });

  it('uses aria-label with the tag when unique', () => {
    expect(buildSelector($('[aria-label="Close dialog"]')).selector).toBe(
      'button[aria-label="Close dialog"]',
    );
  });

  it('every selector matches exactly the element, and fallbacks are bounded', () => {
    for (const element of Array.from(document.querySelectorAll('main *'))) {
      const { selector, fallbacks } = buildSelector(element);
      const found = document.querySelectorAll(selector);
      expect(found.length, selector).toBe(1);
      expect(found[0]).toBe(element);
      expect(fallbacks.length).toBeLessThanOrEqual(3);
      for (const fallback of fallbacks) {
        expect(fallback.length).toBeLessThanOrEqual(512);
      }
    }
  });

  it('offers a Playwright-style role locator as a fallback', () => {
    expect(buildSelector($('form button[type=submit]')).fallbacks).toContain(
      'role=button[name="Save"]',
    );
  });
});
