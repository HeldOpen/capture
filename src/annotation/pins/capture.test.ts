import { describe, expect, it } from 'vitest';
import { capturePin, newClientId, pageUrl } from './capture';

const locationFor = (href: string) => new URL(href) as unknown as Location;

describe('pageUrl', () => {
  it('strips query and fragment by default', () => {
    expect(pageUrl(locationFor('http://localhost:5173/settings?token=x#a'), false)).toBe(
      'http://localhost:5173/settings',
    );
    expect(pageUrl(locationFor('http://localhost:5173/#/review'), false)).toBe(
      'http://localhost:5173/',
    );
  });
  it('keepHashRoute keeps only a #/route, without its own query', () => {
    expect(pageUrl(locationFor('http://localhost:4174/index.html#/review?x=1'), true)).toBe(
      'http://localhost:4174/index.html#/review',
    );
    expect(pageUrl(locationFor('http://localhost:4174/#access_token=abc'), true)).toBe(
      'http://localhost:4174/',
    );
  });
});

describe('capturePin', () => {
  it('captures anchor data at pin time with a server-valid clientId', () => {
    document.documentElement.classList.add('dark');
    document.body.innerHTML = `<main><button data-testid="save" data-ho-source="src/a.tsx:1:1">Save</button></main>`;
    const draft = capturePin(document.querySelector('button')!, {
      keepHashRoute: false,
      startedAt: 1000,
      now: 1500,
    });
    expect(draft.clientId).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    expect(draft).toMatchObject({
      kind: 'element',
      comment: '',
      colorScheme: 'dark',
      atMs: 500,
    });
    expect(draft.anchor).toMatchObject({
      selector: '[data-ho-source="src/a.tsx:1:1"]',
      role: 'button',
      name: 'Save',
      text: 'Save',
      source: 'src/a.tsx:1:1',
    });
    expect(Number.isInteger(draft.viewport.w) && Number.isInteger(draft.viewport.h)).toBe(true);
    expect(newClientId()).not.toBe(newClientId());
    document.documentElement.classList.remove('dark');
  });
});
