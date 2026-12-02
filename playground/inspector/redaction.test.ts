import { beforeEach, describe, expect, it } from 'vitest';
import { countRedactions, findRedactions } from './redaction';

const page = (html: string) => {
  document.body.innerHTML = `<div id="root">${html}</div>`;
  return document.getElementById('root')!;
};
const kinds = (root: ParentNode) => findRedactions(root).map((r) => r.kind);

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('findRedactions', () => {
  it('finds blocked areas, password fields, form fields and masked text', () => {
    const root = page(`
      <section data-ho-block>card</section>
      <input type="password" />
      <input type="text" /><textarea></textarea><select></select>
      <div contenteditable="true">draft</div>
      <p data-ho-mask>name</p>`);
    expect(kinds(root)).toEqual([
      'blocked',
      'password',
      'field',
      'field',
      'field',
      'field',
      'text',
    ]);
  });

  it('does not list anything inside a blocked area, since none of it is recorded', () => {
    const root = page(
      '<section data-ho-block><input type="password" /><p data-ho-mask>x</p></section>',
    );
    expect(kinds(root)).toEqual(['blocked']);
  });

  it('labels an element once, with blocked over password over field over text', () => {
    const root = page('<input type="password" data-ho-mask /><input data-ho-mask />');
    expect(kinds(root)).toEqual(['password', 'field']);
  });

  it('does not list the widget’s own launcher or panels, which sit inside the page when embedded', () => {
    const root = page(
      '<div data-ho-widget-root data-ho-block></div><div data-ho-capture-root data-ho-block></div>',
    );
    expect(kinds(root)).toEqual([]);
  });

  it('ignores inputs the widget leaves alone, such as buttons and checkboxes', () => {
    const root = page('<input type="checkbox" /><input type="submit" /><input type="hidden" />');
    expect(kinds(root)).toEqual([]);
  });
});

describe('countRedactions', () => {
  it('totals each kind', () => {
    const root = page(
      '<section data-ho-block></section><input type="password" /><input /><p data-ho-mask>a</p>',
    );
    expect(countRedactions(findRedactions(root))).toEqual({
      blocked: 1,
      passwords: 1,
      fields: 1,
      maskedText: 1,
    });
  });
});
