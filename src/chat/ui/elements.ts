/** An element tagged with the `data-role` that styles and tests select it by. */
export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  role: string,
  text = '',
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.setAttribute('data-role', role);
  node.textContent = text;
  return node;
}

/** Writes only a change: rewriting a live region's text announces it again. */
export function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) {
    node.textContent = text;
  }
}

export function button(role: string, text: string, onClick?: () => void): HTMLButtonElement {
  const node = element('button', role, text);
  node.type = 'button';
  if (onClick) {
    node.addEventListener('click', onClick);
  }
  return node;
}

export type Field<T extends HTMLInputElement | HTMLTextAreaElement> = {
  row: HTMLElement;
  input: T;
  setLabel(text: string): void;
  setError(text: string): void;
};

/** A visibly labelled control with its own error text. */
export function field<T extends HTMLInputElement | HTMLTextAreaElement>(
  input: T,
  name: string,
): Field<T> {
  const row = element('div', `${name}-row`);
  row.className = 'field';
  const label = document.createElement('label');
  const error = element('span', `${name}-error`);
  error.className = 'error';
  input.setAttribute('data-role', `${name}-field`);
  input.id = `ho-chat-${name}`;
  label.htmlFor = input.id;
  error.id = `${input.id}-error`;
  row.append(label, input, error);
  return {
    row,
    input,
    setLabel(text) {
      label.textContent = text;
    },
    setError(text) {
      error.textContent = text;
      if (text) {
        input.setAttribute('aria-invalid', 'true');
        input.setAttribute('aria-describedby', error.id);
      } else {
        input.removeAttribute('aria-invalid');
        input.removeAttribute('aria-describedby');
      }
    },
  };
}
