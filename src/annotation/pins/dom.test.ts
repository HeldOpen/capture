import { beforeEach, describe, expect, it } from 'vitest';
import { domContext, isBlocked, isField, visibleText } from './dom';

const $ = (selector: string) => document.querySelector(selector)!;

beforeEach(() => {
  document.body.innerHTML = `
    <main id="m" class="page">
      <form data-testid="f">
        <label>Name <input id="i" value="Ada Secret"></label>
        <textarea id="ta">private draft</textarea>
        <select id="s"><option selected>Hidden choice</option></select>
        <span data-ho-mask id="mask">Ada Lovelace</span>
        <a id="a" href="/reset?token=abc#frag" onclick="steal()" style="color:red" class="x">Reset   link</a>
        <section data-ho-block id="blk"><p id="inside">4111 1111 1111 1111</p></section>
        <div contenteditable="true" id="ce">typed note</div>
        <div id="deep"><div><div><div><span>very deep</span></div></div></div></div>
      </form>
    </main>`;
});

describe('visibleText', () => {
  it('collapses whitespace and leaves out field values, blocked subtrees and editables', () => {
    const text = visibleText($('form'));
    expect(text).toContain('Name');
    expect(text).toContain('Reset link');
    for (const secret of [
      'Ada Secret',
      'private draft',
      'Hidden choice',
      '4111',
      'typed note',
      'Lovelace',
    ]) {
      expect(text).not.toContain(secret);
    }
    expect(text).toContain('••• ••••••••');
  });
  it('caps the length', () => {
    $('#deep').textContent = 'x'.repeat(2000);
    expect(visibleText($('#deep'), 500)).toHaveLength(500);
  });
});

describe('domContext', () => {
  it('keeps allowlisted attributes only and strips href query and fragment', () => {
    const { outer } = domContext($('#a'));
    expect(outer).toContain(`href="${location.origin}/reset"`);
    for (const excluded of ['token', 'frag', 'onclick', 'style']) {
      expect(outer).not.toContain(excluded);
    }
  });
  it('never serializes values, editables or blocked content', () => {
    const { outer } = domContext($('form'));
    for (const secret of ['Ada Secret', 'private draft', '4111', 'typed note']) {
      expect(outer).not.toContain(secret);
    }
    expect(outer.length).toBeLessThanOrEqual(2048);
  });
  it('lists up to 6 short ancestors and the sibling tags', () => {
    const context = domContext($('#deep span'));
    expect(context.ancestors.length).toBeLessThanOrEqual(6);
    expect(context.ancestors[context.ancestors.length - 1]).toBe('div');
    expect(domContext($('#deep > div')).ancestors.at(-1)).toBe('div#deep');
    expect(domContext($('#ta')).prev).toBe('label');
  });
});

describe('domContext of an image', () => {
  const imageOuter = (markup: string) => {
    document.body.innerHTML = markup;
    return domContext($('img')).outer;
  };
  it('names the file the alt text describes, without its query or fragment', () => {
    const outer = imageOuter(
      '<dialog><img alt="Camp stove" src="/uploads/stove-full.jpg?sig=secret#x"></dialog>',
    );
    expect(outer).toContain(`alt="Camp stove"`);
    expect(outer).toContain(`src="${location.origin}/uploads/stove-full.jpg"`);
    expect(outer).not.toContain('secret');
  });
  it('prefers the file the browser actually chose from a srcset', () => {
    document.body.innerHTML = '<img alt="Tent" src="/small.jpg" srcset="/large.jpg 2x">';
    const image = $('img') as HTMLImageElement;
    Object.defineProperty(image, 'currentSrc', { value: `${location.origin}/large.jpg` });
    expect(domContext(image).outer).toContain('/large.jpg"');
  });
  it('leaves an inline data: image out, so a pin never carries pixels', () => {
    expect(imageOuter('<img alt="Dot" src="data:image/gif;base64,R0lGOD">')).not.toContain('data:');
  });
});

describe('guards', () => {
  it('knows blocked areas and fields', () => {
    expect(isBlocked($('#inside'))).toBe(true);
    expect(isBlocked($('#a'))).toBe(false);
    expect(isField($('#i'))).toBe(true);
    expect(isField($('#ce'))).toBe(true);
    expect(isField($('#a'))).toBe(false);
  });
});

describe('content inside an editable ancestor', () => {
  it("is not serialized: the pinned element's own tag is, its text is not", () => {
    document.body.innerHTML = '<div contenteditable="true"><p id="p">draft text</p></div>';
    const { outer } = domContext($('#p'));
    expect(outer).toContain('<p');
    expect(outer).not.toContain('draft text');
  });
});
