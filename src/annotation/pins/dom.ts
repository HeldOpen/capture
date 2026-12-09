import { BLOCK_ATTR, MASK_ATTR, ROOT_ATTR } from '../../shared/attrs';
import { sanitizeUrl } from '../../shared/network';
import type { PinDom } from './types';

const FIELD_TAGS = new Set(['input', 'textarea', 'select']);
const SKIP_TAGS = new Set(['script', 'style', 'noscript', 'template']);
const TEXT_BOUNDARY_TAGS = new Set([
  'p',
  'div',
  'li',
  'br',
  'tr',
  'td',
  'th',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'section',
  'article',
  'label',
  'button',
]);
const VOID_TAGS = new Set([
  'img',
  'input',
  'br',
  'hr',
  'meta',
  'link',
  'source',
  'wbr',
  'area',
  'col',
]);
const ALLOWED_ATTRS = new Set([
  'id',
  'class',
  'role',
  'data-testid',
  'data-ho-source',
  'href',
  'type',
  'name',
  'alt',
  'title',
]);
const MAX_OUTER = 2048;
const MAX_ANCESTORS = 6;

const isEditableRoot = (element: Element) => {
  const value = element.getAttribute('contenteditable');
  return value !== null && value !== 'false';
};

/** A blocked area cannot be pinned. */
export const isBlocked = (element: Element): boolean => element.closest(`[${BLOCK_ATTR}]`) !== null;

/** Fields and editables: their content is the user's, never captured. */
export const isField = (element: Element): boolean =>
  FIELD_TAGS.has(element.localName) ||
  element.closest('[contenteditable]:not([contenteditable="false"])') !== null;

const isMasked = (element: Element | null) => element?.closest(`[${MASK_ATTR}]`) != null;
const maskText = (text: string) => text.replace(/\S/g, '•');

/** innerText-like: whitespace collapsed, masked, without field values, editables or blocked subtrees. */
export function visibleText(root: Node, max = 500): string {
  let text = '';
  const walk = (node: Node): void => {
    if (text.length > max * 2) {
      return;
    }
    if (node.nodeType === 3) {
      const content = node.nodeValue ?? '';
      text += isMasked(node.parentElement) ? maskText(content) : content;
      return;
    }
    if (node.nodeType !== 1) {
      return;
    }
    const element = node as Element;
    if (
      element.hasAttribute(BLOCK_ATTR) ||
      element.hasAttribute(ROOT_ATTR) ||
      FIELD_TAGS.has(element.localName) ||
      SKIP_TAGS.has(element.localName) ||
      isEditableRoot(element)
    ) {
      return;
    }
    if (TEXT_BOUNDARY_TAGS.has(element.localName)) {
      text += ' ';
    }
    element.childNodes.forEach(walk);
    if (TEXT_BOUNDARY_TAGS.has(element.localName)) {
      text += ' ';
    }
  };
  if (root.nodeType === 1 && isField(root as Element)) {
    return '';
  }
  walk(root);
  return text.replace(/\s+/g, ' ').trim().slice(0, max);
}

const escapeText = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttribute = (text: string) => escapeText(text).replace(/"/g, '&quot;');

/**
 * The file an <img> shows, so a comment on its alt text can be traced to the
 * media item. currentSrc is the srcset candidate the browser chose; an inline
 * data: URL sanitizes to '' and is left out.
 */
function imageSource(element: Element): string {
  if (!(element instanceof HTMLImageElement)) {
    return '';
  }
  const source = sanitizeUrl(element.currentSrc || element.src, element.ownerDocument.baseURI);
  return source ? ` src="${escapeAttribute(source)}"` : '';
}

function serialize(element: Element, depth: number): string {
  const tag = element.localName;
  if (element.hasAttribute(BLOCK_ATTR)) {
    return `<${tag} data-ho-block>…</${tag}>`;
  }
  const attributes = Array.from(element.attributes)
    .filter((attribute) => ALLOWED_ATTRS.has(attribute.name) || attribute.name.startsWith('aria-'))
    .map(
      (attribute) =>
        ` ${attribute.name}="${escapeAttribute(attribute.name === 'href' ? sanitizeUrl(attribute.value, element.ownerDocument.baseURI) : attribute.value)}"`,
    )
    .join('');
  const open = `<${tag}${attributes}${imageSource(element)}>`;
  if (VOID_TAGS.has(tag)) {
    return open;
  }
  // A field, or anything inside an editable region: the user's own text never leaves the page.
  if (isField(element)) {
    return `${open}</${tag}>`;
  }
  let inner = '';
  if (depth > 0) {
    for (const child of Array.from(element.childNodes)) {
      if (child.nodeType === 3) {
        inner += escapeText(
          isMasked(element) ? maskText(child.nodeValue ?? '') : (child.nodeValue ?? ''),
        );
      } else if (child.nodeType === 1 && !SKIP_TAGS.has((child as Element).localName)) {
        inner += serialize(child as Element, depth - 1);
      }
    }
  } else if (element.childNodes.length) {
    inner = '…';
  }
  return `${open}${inner.replace(/\s+/g, ' ')}</${tag}>`;
}

const describeElement = (element: Element) =>
  [
    element.localName,
    element.id ? `#${element.id}` : '',
    ...Array.from(element.classList)
      .slice(0, 2)
      .map((className) => `.${className}`),
    element.getAttribute('data-testid')
      ? `[data-testid="${element.getAttribute('data-testid')}"]`
      : '',
  ]
    .join('')
    .slice(0, 200);

/** Trimmed, masked context: ancestors, outerHTML to depth 2 and 2 KB, sibling tags. */
export function domContext(element: Element): PinDom {
  const ancestors: string[] = [];
  for (
    let parent = element.parentElement;
    parent && parent !== element.ownerDocument.body && ancestors.length < MAX_ANCESTORS;
    parent = parent.parentElement
  ) {
    ancestors.unshift(describeElement(parent)); // outermost first, the closest parent last
  }
  let outer = serialize(element, 2);
  if (outer.length > MAX_OUTER) {
    outer = serialize(element, 1);
  }
  if (outer.length > MAX_OUTER) {
    outer = serialize(element, 0);
  }
  return {
    ancestors,
    outer: outer.slice(0, MAX_OUTER),
    prev: element.previousElementSibling?.localName ?? '',
    next: element.nextElementSibling?.localName ?? '',
  };
}
