import { accessibleName, computeRole } from './a11y';

const MAX_SELECTOR = 512;
const MAX_FALLBACKS = 3;
const TEST_ATTRS = ['data-testid', 'data-test', 'data-cy'];
/** ids that look machine-made: React useId (":r1:"), long digit/hex runs. */
const GENERATED_ID = /:|\d{4,}|[a-f0-9]{8,}/i;
/** CSS-module / CSS-in-JS hashes and Tailwind-style utilities: they change or repeat everywhere. */
const UNSTABLE_CLASS =
  /^(css|sc|jsx|emotion|svelte|tw)-|_[a-z0-9]{5,}$|__[a-z0-9]{5,}|[:[\]/!.]|^-?[a-z]+-\d|^(flex|grid|block|inline|hidden|relative|absolute|fixed|sticky|static|container|truncate|grow|shrink|p|m|px|py|pt|pb|pl|pr|mx|my|mt|mb|ml|mr|w|h|min|max|text|bg|border|rounded|shadow|gap|items|justify|self|place|font|leading|tracking|overflow|z|top|left|right|bottom|inset|opacity|transition|duration|ease|cursor|select|space|divide|ring|outline|sr|order|col|row|basis|aspect|object|fill|stroke|underline|uppercase|lowercase|capitalize|italic|antialiased|dark|hover|focus|group|peer)(-|$)/;

export function cssEscape(value: string): string {
  return typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
    ? CSS.escape(value)
    : value.replace(/[^a-zA-Z0-9_-]/g, (character) => `\\${character}`);
}
const attr = (name: string, value: string) => `[${name}="${value.replace(/["\\]/g, '\\$&')}"]`;
const quoted = (value: string) => `"${value.replace(/["\\]/g, '\\$&')}"`;

function unique(selector: string, element: Element): boolean {
  try {
    const found = element.ownerDocument.querySelectorAll(selector);
    return found.length === 1 && found[0] === element;
  } catch {
    return false;
  }
}

/** The element's own stable handles, strongest first. */
function ownHandles(element: Element): string[] {
  const handles: string[] = [];
  const source = element.getAttribute('data-ho-source');
  if (source) {
    handles.push(attr('data-ho-source', source));
  }
  for (const attribute of TEST_ATTRS) {
    const value = element.getAttribute(attribute);
    if (value) {
      handles.push(attr(attribute, value));
    }
  }
  const id = element.getAttribute('id');
  if (id && !GENERATED_ID.test(id)) {
    handles.push(`#${cssEscape(id)}`);
  }
  const label = element.getAttribute('aria-label');
  if (label) {
    const role = element.getAttribute('role');
    handles.push(`${role ? attr('role', role) : element.localName}${attr('aria-label', label)}`);
  }
  const name = element.getAttribute('name');
  if (name) {
    handles.push(`${element.localName}${attr('name', name)}`);
  }
  return handles;
}

function stableClasses(element: Element): string {
  return Array.from(element.classList)
    .filter((className) => !UNSTABLE_CLASS.test(className))
    .slice(0, 2)
    .map((className) => `.${cssEscape(className)}`)
    .join('');
}

function step(element: Element, withClasses: boolean): string {
  const tag = element.localName;
  const classes = withClasses ? stableClasses(element) : '';
  const parent = element.parentElement;
  if (!parent) {
    return tag + classes;
  }
  const siblingsWithTag = Array.from(parent.children).filter(
    (sibling) => sibling.localName === tag,
  );
  return siblingsWithTag.length > 1
    ? `${tag}:nth-of-type(${siblingsWithTag.indexOf(element) + 1})${classes}`
    : tag + classes;
}

const isRoot = (element: Element) =>
  element === element.ownerDocument.body || element === element.ownerDocument.documentElement;

/** body > … > el with :nth-of-type everywhere: ugly, always valid. */
function structuralPath(element: Element): string {
  const parts: string[] = [];
  for (
    let current: Element | null = element;
    current && !isRoot(current);
    current = current.parentElement
  ) {
    parts.unshift(step(current, false));
  }
  return `body > ${parts.join(' > ')}`;
}

function landmarkLocator(element: Element): string {
  const landmark = element.parentElement?.closest(
    'main, nav, header, footer, aside, form[aria-label], section[aria-label], [role=dialog]',
  );
  if (!landmark) {
    return '';
  }
  const role = computeRole(landmark);
  const name = accessibleName(landmark);
  return role
    ? `role=${role}${name && role !== 'main' ? `[name=${quoted(name.slice(0, 100))}]` : ''}`
    : '';
}

function withFallbacks(
  selector: string,
  element: Element,
): { selector: string; fallbacks: string[] } {
  const fallbacks: string[] = [];
  const structural = structuralPath(element);
  if (structural !== selector && unique(structural, element)) {
    fallbacks.push(structural);
  }
  const role = computeRole(element);
  const name = accessibleName(element);
  if (role && name) {
    fallbacks.push(`role=${role}[name=${quoted(name.slice(0, 100))}]`);
  }
  const landmark = landmarkLocator(element);
  if (landmark && role) {
    fallbacks.push(`${landmark} >> role=${role}`);
  }
  return {
    selector: selector.slice(0, MAX_SELECTOR),
    fallbacks: fallbacks.slice(0, MAX_FALLBACKS).map((fallback) => fallback.slice(0, MAX_SELECTOR)),
  };
}

/**
 * The best stable CSS selector that matches exactly el, verified with
 * querySelectorAll. Order: el's own handle (data-ho-source, test ids, a
 * human id, aria-label, name); else a short path anchored at the nearest
 * ancestor with such a handle; else the structural path from body.
 */
export function buildSelector(element: Element): {
  selector: string;
  fallbacks: string[];
} {
  const located = locate(element);
  return { ...located, selector: withImageFile(located.selector, element) };
}

/**
 * Many photos share one viewer element and often one alt text, so an image's
 * selector ends in its file: the ticket then says which media item to change.
 */
function withImageFile(selector: string, element: Element): string {
  const candidate =
    element instanceof HTMLImageElement
      ? imageWithFile(selector, element)
      : captionOfPhoto(element);
  return candidate && candidate.length <= MAX_SELECTOR && unique(candidate, element)
    ? candidate
    : selector;
}

const imageWithFile = (selector: string, image: HTMLImageElement): string | null => {
  const file = fileOf(image);
  return file ? selector + attr('src', file) : null;
};

/** A caption shows the alt text, so it is pinned by the one photo it sits under. */
function captionOfPhoto(element: Element): string | null {
  if (element.localName !== 'figcaption') {
    return null;
  }
  const photos = element.parentElement?.querySelectorAll('img');
  const file = photos?.length === 1 ? fileOf(photos[0]) : null;
  return file ? `figure:has(img${attr('src', file)}) > figcaption` : null;
}

/** The src as written; an inline data: image has no file to name. */
function fileOf(image: HTMLImageElement): string | null {
  const file = image.getAttribute('src');
  return file && !file.startsWith('data:') ? file : null;
}

function locate(element: Element): {
  selector: string;
  fallbacks: string[];
} {
  for (const handle of ownHandles(element)) {
    if (unique(handle, element)) {
      return withFallbacks(handle, element);
    }
  }
  const path: string[] = [];
  for (let current: Element = element; ; ) {
    path.unshift(step(current, true));
    const parent = current.parentElement;
    if (!parent || isRoot(parent)) {
      break;
    }
    const anchor = ownHandles(parent).find((handle) => unique(handle, parent));
    if (anchor) {
      const selector = `${anchor} > ${path.join(' > ')}`;
      if (unique(selector, element)) {
        return withFallbacks(selector, element);
      }
    }
    current = parent;
  }
  const relative = `body > ${path.join(' > ')}`;
  return withFallbacks(unique(relative, element) ? relative : structuralPath(element), element);
}
