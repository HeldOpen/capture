import { BLOCK_ATTR, MASK_ATTR, ROOT_ATTR } from './attrs';

/** Input types whose value the screenshot (and the replay) never keep. */
export const TEXT_INPUT_TYPES = new Set([
  '',
  'text',
  'password',
  'email',
  'tel',
  'url',
  'search',
  'number',
  'date',
  'datetime-local',
  'month',
  'time',
  'week',
]);

const ELEMENT_NODE = 1;
const SHOW_TEXT = 4; // NodeFilter.SHOW_TEXT; a literal so there is no global to depend on

// Tag checks go by localName rather than instanceof: modern-screenshot also
// clones same-origin iframe content, whose nodes belong to another realm and
// fail `instanceof` against this window's constructors.
const isElement = (node: Node): node is Element => node.nodeType === ELEMENT_NODE;

/** modern-screenshot `filter`: false drops the node and its subtree. */
export function shouldInclude(node: Node): boolean {
  if (!isElement(node)) {
    return true;
  }
  return !node.hasAttribute(BLOCK_ATTR) && !node.hasAttribute(ROOT_ATTR);
}

/**
 * modern-screenshot `onCloneEachNode`: applies the recorder's masking to the
 * CLONE, after its children were cloned. DOM-to-image libraries copy live
 * form values into the clone, so a screenshot would otherwise leak exactly
 * what the replay masks. The clone is serialized to markup (XMLSerializer),
 * so attributes are what matter; properties are blanked too for consistency.
 */
export function maskClone(cloned: Node): void {
  if (!isElement(cloned)) {
    return;
  }
  const tag = cloned.localName;
  if (tag === 'input') {
    const input = cloned as HTMLInputElement;
    if (TEXT_INPUT_TYPES.has(input.type)) {
      input.value = '';
      input.setAttribute('value', '');
    }
  } else if (tag === 'textarea') {
    const textarea = cloned as HTMLTextAreaElement;
    textarea.value = '';
    textarea.textContent = '';
    textarea.setAttribute('value', '');
  } else if (tag === 'select') {
    const select = cloned as HTMLSelectElement;
    select.removeAttribute('value');
    for (const option of Array.from(select.querySelectorAll('option[selected]'))) {
      option.removeAttribute('selected');
    }
    select.selectedIndex = -1;
  }
  // A contenteditable region is a field too: what the user typed never leaves the page.
  const editable = cloned.getAttribute('contenteditable');
  if (editable !== null && editable !== 'false') {
    cloned.textContent = '';
  }
  if (cloned.hasAttribute(MASK_ATTR)) {
    const walker = cloned.ownerDocument.createTreeWalker(cloned, SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      node.nodeValue = (node.nodeValue ?? '').replace(/\S/g, '•');
    }
  }
}

/**
 * PNG of node, or null on any failure, a timeout, a non-PNG result or one
 * over maxBytes. modern-screenshot is imported here, at use time, so it never
 * weighs on the page until someone captures something. Shared by the report
 * screenshot and annotation element crops.
 */
export async function renderPng(
  node: Node,
  options: { scale: number; timeoutMs: number; maxBytes: number },
): Promise<Blob | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const { domToBlob } = await import('modern-screenshot');
    const rendering = domToBlob(node, {
      type: 'image/png',
      scale: options.scale,
      timeout: options.timeoutMs,
      filter: shouldInclude,
      onCloneEachNode: maskClone,
    });
    rendering.catch(() => {}); // if the timeout wins, a later rejection must not surface as unhandled
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), options.timeoutMs);
    });
    const blob = await Promise.race([rendering, timeout]);
    if (!blob || blob.type !== 'image/png' || blob.size > options.maxBytes) {
      return null;
    }
    return blob;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
