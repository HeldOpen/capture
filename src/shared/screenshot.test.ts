import { afterEach, describe, expect, it, vi } from 'vitest';
import { maskClone, shouldInclude } from './screenshot';

const elementFromHtml = (html: string) => {
  const container = document.createElement('div');
  container.innerHTML = html;
  return container.firstElementChild as HTMLElement;
};

describe('screenshot masking', () => {
  it('blanks input, textarea and select values — DOM-to-image copies real values by default', () => {
    const input = elementFromHtml(`<input value="4111 1111 1111 1111">`) as HTMLInputElement;
    input.value = 'typed by the user';
    maskClone(input);
    expect(input.value).toBe('');
    expect(input.getAttribute('value')).toBe('');

    const textarea = elementFromHtml(`<textarea>secret draft</textarea>`) as HTMLTextAreaElement;
    textarea.setAttribute('value', 'typed draft'); // what modern-screenshot's copyInputValue does
    maskClone(textarea);
    expect(textarea.value).toBe('');
    expect(textarea.textContent).toBe('');
    expect(textarea.getAttribute('value')).toBe('');

    const select = elementFromHtml(
      `<select><option>a</option><option selected>b</option></select>`,
    ) as HTMLSelectElement;
    select.setAttribute('value', 'b');
    maskClone(select);
    expect(select.selectedIndex).toBe(-1);
    // The clone is serialized (XMLSerializer), which reads attributes, not properties.
    expect(select.querySelector('option[selected]')).toBeNull();
    expect(select.getAttribute('value')).toBeNull();
  });

  it('leaves buttons and checkboxes usable as visual context', () => {
    const button = elementFromHtml(`<input type="submit" value="Save">`) as HTMLInputElement;
    maskClone(button);
    expect(button.value).toBe('Save');
  });

  it('replaces text under a mask attribute, keeping its shape', () => {
    // Each non-whitespace character becomes a bullet: "Ada " -> "••• ", "Lovelace" -> "••••••••".
    const span = elementFromHtml(`<span data-ho-mask>Ada <b>Lovelace</b></span>`);
    maskClone(span);
    expect(span.textContent).toBe('••• ••••••••');
  });

  it('masks a form control that is itself under the mask attribute', () => {
    const select = elementFromHtml(`<select data-ho-mask><option>Secret plan</option></select>`);
    maskClone(select);
    expect(select.textContent).not.toContain('Secret');
  });

  it('blanks contenteditable text like a field', () => {
    const editable = elementFromHtml(`<div contenteditable="true">draft <b>secret</b></div>`);
    maskClone(editable);
    expect(editable.textContent).toBe('');
    const bare = elementFromHtml(`<div contenteditable>typed</div>`);
    maskClone(bare);
    expect(bare.textContent).toBe('');
    const off = elementFromHtml(`<div contenteditable="false">shown</div>`);
    maskClone(off);
    expect(off.textContent).toBe('shown');
  });

  it("excludes blocked elements and the widget's own host", () => {
    expect(shouldInclude(elementFromHtml(`<section data-ho-block>mail body</section>`))).toBe(
      false,
    );
    expect(shouldInclude(elementFromHtml(`<div data-ho-capture-root></div>`))).toBe(false);
    expect(shouldInclude(elementFromHtml(`<p>fine</p>`))).toBe(true);
    expect(shouldInclude(document.createTextNode('text'))).toBe(true);
  });
});

describe('renderPng', () => {
  afterEach(() => {
    vi.doUnmock('modern-screenshot');
    vi.resetModules();
  });

  const load = async (domToBlob: unknown) => {
    vi.resetModules();
    vi.doMock('modern-screenshot', () => ({ domToBlob }));
    return import('./screenshot');
  };

  it('renderPng renders the given node at the given scale with the same masking', async () => {
    const png = new Blob([new Uint8Array([0x89, 0x50])], { type: 'image/png' });
    const domToBlob = vi.fn(async () => png);
    const screenshot = await load(domToBlob);
    const node = document.createElement('div');
    expect(await screenshot.renderPng(node, { scale: 0.5, timeoutMs: 1000, maxBytes: 10 })).toBe(
      png,
    );
    const [target, options] = domToBlob.mock.calls[0] as unknown as [Node, Record<string, unknown>];
    expect(target).toBe(node);
    expect(options).toMatchObject({
      scale: 0.5,
      filter: screenshot.shouldInclude,
      onCloneEachNode: screenshot.maskClone,
    });
    expect(await screenshot.renderPng(node, { scale: 1, timeoutMs: 1000, maxBytes: 1 })).toBeNull(); // over its own cap
  });
});
