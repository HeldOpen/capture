import { beforeEach, describe, expect, it } from 'vitest';
import { accessibleName, computeRole } from './a11y';

const $ = (selector: string) => document.querySelector(selector)!;

beforeEach(() => {
  document.body.innerHTML = `
    <h2 id="t">Billing <small>settings</small></h2>
    <section aria-labelledby="t" id="s"></section>
    <a href="/x" id="link">Docs</a><a id="anchor">no href</a>
    <label for="email">Email address</label><input id="email" value="secret@example.com">
    <label id="wrap">Remember me <input type="checkbox" id="cb" checked></label>
    <input id="search" placeholder="Search" value="typed text">
    <img id="img" alt="Logo" src="x.png">
    <button id="b" title="Ignored when text exists">Save</button>
    <button id="icon" aria-label="Close"></button>
    <div role="tab" id="tab">Tab</div>
    <button id="masked" data-ho-mask>Ada Lovelace</button>
    <div contenteditable="true" id="ce">draft text</div>`;
});

describe('computeRole', () => {
  it('explicit role wins, then the implicit table', () => {
    expect(computeRole($('#tab'))).toBe('tab');
    expect(computeRole($('#link'))).toBe('link');
    expect(computeRole($('#anchor'))).toBe('');
    expect(computeRole($('#cb'))).toBe('checkbox');
    expect(computeRole($('#email'))).toBe('textbox');
    expect(computeRole($('#t'))).toBe('heading');
    expect(computeRole($('#s'))).toBe('region');
    expect(computeRole($('#img'))).toBe('img');
  });
});

describe('accessibleName', () => {
  it('follows labelledby, aria-label, label, alt, then text', () => {
    expect(accessibleName($('#s'))).toBe('Billing settings');
    expect(accessibleName($('#icon'))).toBe('Close');
    expect(accessibleName($('#email'))).toBe('Email address');
    expect(accessibleName($('#cb'))).toBe('Remember me');
    expect(accessibleName($('#img'))).toBe('Logo');
    expect(accessibleName($('#b'))).toBe('Save');
  });

  it("never uses a field's value; falls back to placeholder", () => {
    expect(accessibleName($('#search'))).toBe('Search');
    expect(accessibleName($('#email'))).not.toContain('secret');
  });

  it('masks data-ho-mask text and treats contenteditable as a field', () => {
    expect(accessibleName($('#masked'))).toBe('••• ••••••••');
    expect(accessibleName($('#ce'))).toBe('');
  });
});

describe('labels inside a blocked area', () => {
  it('never supply the name of an element outside it', () => {
    document.body.innerHTML = `
      <div data-ho-block><span id="secret">Draft title</span><label for="f">Private label</label></div>
      <button id="b" aria-labelledby="secret">Save</button>
      <input id="f" placeholder="Search">`;
    expect(accessibleName($('#b'))).toBe('Save');
    expect(accessibleName($('#f'))).toBe('Search');
  });
});
