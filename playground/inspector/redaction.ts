import { BLOCK_ATTR, MASK_ATTR, ROOT_ATTR, WIDGET_ROOT_ATTR } from '../../src/shared/attrs';
import { TEXT_INPUT_TYPES } from '../../src/shared/screenshot';

export type RedactionKind = 'blocked' | 'password' | 'field' | 'text';
export type Redaction = { kind: RedactionKind; element: Element };

export const REDACTION_LABELS: Record<RedactionKind, string> = {
  blocked: 'Blocked',
  password: 'Password',
  field: 'Masked field',
  text: 'Masked text',
};

const CANDIDATES = `[${BLOCK_ATTR}], input, textarea, select, [contenteditable], [${MASK_ATTR}]`;

/**
 * What the widget hides, as it does in replays and screenshots: blocked areas
 * are skipped whole, form fields lose their values (the recorder runs with
 * maskAllInputs; screenshots blank the same inputs), and text under data-ho-mask
 * is masked. One kind per element: blocked, then password, field, text.
 */
export function findRedactions(root: ParentNode): Redaction[] {
  const found: Redaction[] = [];
  for (const element of root.querySelectorAll(CANDIDATES)) {
    if (isWidgetHost(element) || element.parentElement?.closest(`[${BLOCK_ATTR}]`)) {
      continue; // inside a blocked area, nothing is recorded at all
    }
    const kind = kindOf(element);
    if (kind) {
      found.push({ kind, element });
    }
  }
  return found;
}

/** The widget's own launcher and panels are blocked from recording, but they are not page content. */
function isWidgetHost(element: Element): boolean {
  return element.hasAttribute(ROOT_ATTR) || element.hasAttribute(WIDGET_ROOT_ATTR);
}

function kindOf(element: Element): RedactionKind | null {
  if (element.hasAttribute(BLOCK_ATTR)) {
    return 'blocked';
  }
  const tag = element.localName;
  if (tag === 'input' && (element as HTMLInputElement).type === 'password') {
    return 'password';
  }
  const isTextInput = tag === 'input' && TEXT_INPUT_TYPES.has((element as HTMLInputElement).type);
  const isEditable =
    element.getAttribute('contenteditable') !== null &&
    element.getAttribute('contenteditable') !== 'false';
  if (isTextInput || tag === 'textarea' || tag === 'select' || isEditable) {
    return 'field';
  }
  return element.hasAttribute(MASK_ATTR) ? 'text' : null;
}

export type RedactionCounts = {
  blocked: number;
  passwords: number;
  fields: number;
  maskedText: number;
};

export function countRedactions(redactions: Redaction[]): RedactionCounts {
  const count = (kind: RedactionKind) => redactions.filter((r) => r.kind === kind).length;
  return {
    blocked: count('blocked'),
    passwords: count('password'),
    fields: count('field'),
    maskedText: count('text'),
  };
}
