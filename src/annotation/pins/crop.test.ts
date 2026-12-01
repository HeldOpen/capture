import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.doUnmock('modern-screenshot');
  vi.resetModules();
});

const loadWithRenderer = async (domToBlob: unknown) => {
  vi.resetModules();
  vi.doMock('modern-screenshot', () => ({ domToBlob }));
  return await import('./crop');
};
const sized = (
  width: number,
  height: number,
  element: HTMLElement = document.createElement('div'),
) => {
  element.getBoundingClientRect = () => ({ x: 0, y: 0, width, height }) as DOMRect;
  return element;
};

describe('cropElement', () => {
  it('renders the element itself, scaled down to 1200 px wide', async () => {
    const png = new Blob([new Uint8Array([0x89, 0x50])], { type: 'image/png' });
    const domToBlob = vi.fn(async () => png);
    const { cropElement } = await loadWithRenderer(domToBlob);
    const element = sized(2400, 100);
    expect(await cropElement(element)).toBe(png);
    const [node, options] = domToBlob.mock.calls[0] as unknown as [Node, { scale: number }];
    expect(node).toBe(element);
    expect(options.scale).toBe(0.5);
    await cropElement(sized(300, 100));
    expect((domToBlob.mock.calls[1] as unknown as [Node, { scale: number }])[1].scale).toBe(1);
  });

  it("skips invisible elements and drops crops over the server's cap", async () => {
    const oversizedPng = new Blob([new Uint8Array(512 * 1024 + 1)], {
      type: 'image/png',
    });
    const domToBlob = vi.fn(async () => oversizedPng);
    const { cropElement } = await loadWithRenderer(domToBlob);
    expect(await cropElement(sized(0, 10))).toBeNull();
    expect(domToBlob).not.toHaveBeenCalled();
    expect(await cropElement(sized(10, 10))).toBeNull();
  });
});

describe('cropElement context', () => {
  const png = new Blob([new Uint8Array([0x89, 0x50])], { type: 'image/png' });
  const nest = (...sizes: [number, number][]) => {
    // sizes[0] is the target; each next one is its parent.
    const elements = sizes.map(([width, height]) => sized(width, height));
    elements.forEach((element, index) => {
      elements[index + 1]?.append(element);
    });
    return { target: elements[0], elements };
  };

  it('renders up to two ancestors for context', async () => {
    const domToBlob = vi.fn(async () => png);
    const { cropElement } = await loadWithRenderer(domToBlob);
    const { target, elements } = nest([100, 30], [300, 120], [600, 400], [900, 700]);
    await cropElement(target);
    expect((domToBlob.mock.calls[0] as unknown as [Node])[0]).toBe(elements[2]);
  });

  it('stops at an ancestor that is too big, and never climbs to body', async () => {
    const domToBlob = vi.fn(async () => png);
    const { cropElement } = await loadWithRenderer(domToBlob);
    const { target, elements } = nest([100, 30], [300, 120], [3000, 2000]);
    await cropElement(target);
    expect((domToBlob.mock.calls[0] as unknown as [Node])[0]).toBe(elements[1]);
    const lone = sized(100, 30);
    document.body.append(lone);
    await cropElement(lone);
    expect((domToBlob.mock.calls[1] as unknown as [Node])[0]).toBe(lone);
    lone.remove();
  });
});

describe('cropElement privacy', () => {
  const png = new Blob([new Uint8Array([0x89, 0x50])], { type: 'image/png' });
  const inside = (wrapperAttrs: string) => {
    // The wrapper sits beyond the two parents a crop may include.
    document.body.innerHTML = `<div ${wrapperAttrs}><section><article><p id="p">Jane Doe</p></article></section></div>`;
    const element = document.getElementById('p') as HTMLElement;
    return sized(100, 30, element);
  };

  it('takes no picture of an element inside a masked area: no node in the clone would carry the mask', async () => {
    const domToBlob = vi.fn(async () => png);
    const { cropElement } = await loadWithRenderer(domToBlob);
    expect(await cropElement(inside('data-ho-mask'))).toBeNull();
    expect(domToBlob).not.toHaveBeenCalled();
  });

  it('takes none inside an editable region either', async () => {
    const domToBlob = vi.fn(async () => png);
    const { cropElement } = await loadWithRenderer(domToBlob);
    expect(await cropElement(inside('contenteditable="true"'))).toBeNull();
    expect(domToBlob).not.toHaveBeenCalled();
  });

  it('still pictures an element whose masked wrapper is within the context it includes', async () => {
    // The wrapper becomes the root, so the clone carries the mask attribute itself.
    document.body.innerHTML = '<div data-ho-mask><p id="p">Jane Doe</p></div>';
    const element = document.getElementById('p') as HTMLElement;
    sized(100, 30, element);
    const domToBlob = vi.fn(async () => png);
    const { cropElement } = await loadWithRenderer(domToBlob);
    await cropElement(element);
    expect((domToBlob.mock.calls[0] as unknown as [Element])[0].hasAttribute('data-ho-mask')).toBe(
      true,
    );
  });
});
