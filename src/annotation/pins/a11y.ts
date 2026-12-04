import { isBlocked, isField, visibleText } from './dom';

const MAX_NAME = 200;
const normalizeName = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);

function inputRole(element: Element): string {
  switch ((element.getAttribute('type') ?? 'text').toLowerCase()) {
    case 'checkbox':
      return 'checkbox';
    case 'radio':
      return 'radio';
    case 'range':
      return 'slider';
    case 'number':
      return 'spinbutton';
    case 'search':
      return 'searchbox';
    case 'button':
    case 'submit':
    case 'reset':
    case 'image':
      return 'button';
    case 'hidden':
      return '';
    default:
      return 'textbox';
  }
}

const heading = 'heading';
const IMPLICIT: Record<string, string | ((element: Element) => string)> = {
  a: (element) => (element.hasAttribute('href') ? 'link' : ''),
  area: (element) => (element.hasAttribute('href') ? 'link' : ''),
  button: 'button',
  summary: 'button',
  nav: 'navigation',
  main: 'main',
  header: 'banner',
  footer: 'contentinfo',
  aside: 'complementary',
  form: 'form',
  dialog: 'dialog',
  h1: heading,
  h2: heading,
  h3: heading,
  h4: heading,
  h5: heading,
  h6: heading,
  ul: 'list',
  ol: 'list',
  li: 'listitem',
  table: 'table',
  tr: 'row',
  td: 'cell',
  th: 'columnheader',
  img: (element) => (element.getAttribute('alt') === '' ? 'presentation' : 'img'),
  input: inputRole,
  select: (element) =>
    (element as HTMLSelectElement).multiple || (element as HTMLSelectElement).size > 1
      ? 'listbox'
      : 'combobox',
  textarea: 'textbox',
  option: 'option',
  progress: 'progressbar',
  hr: 'separator',
  p: 'paragraph',
  details: 'group',
  fieldset: 'group',
  section: (element) =>
    element.hasAttribute('aria-label') || element.hasAttribute('aria-labelledby') ? 'region' : '',
};

/** Explicit role (first token) or the implicit one by tag. */
export function computeRole(element: Element): string {
  const explicit = element.getAttribute('role')?.trim().split(/\s+/)[0];
  if (explicit) {
    return explicit;
  }
  const implicitRole = IMPLICIT[element.localName];
  return typeof implicitRole === 'function' ? implicitRole(element) : (implicitRole ?? '');
}

/**
 * aria-labelledby, aria-label, label[for] / wrapping label, alt, title, then
 * visible text. Never a field's value: a field without a label falls back
 * to its placeholder.
 */
export function accessibleName(element: Element): string {
  const document = element.ownerDocument;
  const labelledBy = element.getAttribute('aria-labelledby');
  if (labelledBy) {
    const labelText = normalizeName(
      labelledBy
        .split(/\s+/)
        .map((id) => document.getElementById(id))
        // A reference can reach into a blocked area from outside it.
        .filter((target): target is HTMLElement => target !== null && !isBlocked(target))
        .map((labelElement) => visibleText(labelElement, MAX_NAME))
        .join(' '),
    );
    if (labelText) {
      return labelText;
    }
  }
  const ariaLabel = element.getAttribute('aria-label');
  if (ariaLabel?.trim()) {
    return normalizeName(ariaLabel);
  }
  const field = isField(element);
  if (field) {
    const id = element.getAttribute('id');
    const forLabel = id
      ? Array.from(document.getElementsByTagName('label')).find(
          (candidate) => candidate.htmlFor === id,
        )
      : undefined;
    const label = forLabel ?? element.closest('label');
    const text = label && !isBlocked(label) ? normalizeName(visibleText(label, MAX_NAME)) : '';
    if (text) {
      return text;
    }
  }
  const alt = element.getAttribute('alt');
  if (alt?.trim()) {
    return normalizeName(alt);
  }
  if (field) {
    return normalizeName(
      element.getAttribute('placeholder') ?? element.getAttribute('title') ?? '',
    );
  }
  return (
    normalizeName(visibleText(element, MAX_NAME)) ||
    normalizeName(element.getAttribute('title') ?? '')
  );
}
