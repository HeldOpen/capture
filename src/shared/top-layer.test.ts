import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountOnTop } from './top-layer';

// jsdom has no :modal; a dialog counts as modal while it carries this test flag.
const realMatches = Element.prototype.matches;
vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, selector) {
  return selector === ':modal'
    ? this.hasAttribute('data-test-modal')
    : realMatches.call(this, selector);
});

function openDialog(modal = true): HTMLDialogElement {
  const dialog = document.createElement('dialog');
  if (modal) {
    dialog.setAttribute('data-test-modal', '');
  }
  document.body.append(dialog);
  dialog.setAttribute('open', '');
  return dialog;
}

const flush = () => new Promise((resolve) => setTimeout(resolve));

afterEach(() => {
  document.body.replaceChildren();
});

describe('mountOnTop', () => {
  it('mounts on the body when no modal dialog is open', () => {
    const host = document.createElement('div');
    mountOnTop(host);
    expect(host.parentElement).toBe(document.body);
  });

  it('mounts inside a modal dialog that is already open', () => {
    const dialog = openDialog();
    const host = document.createElement('div');
    mountOnTop(host);
    expect(host.parentElement).toBe(dialog);
  });

  it('ignores a non-modal dialog, which is not in the top layer', () => {
    openDialog(false);
    const host = document.createElement('div');
    mountOnTop(host);
    expect(host.parentElement).toBe(document.body);
  });

  it('moves into a dialog opened later and back to the body when it closes', async () => {
    const host = document.createElement('div');
    mountOnTop(host);
    const dialog = openDialog();
    await flush();
    expect(host.parentElement).toBe(dialog);

    dialog.removeAttribute('open');
    await flush();
    expect(host.parentElement).toBe(document.body);
  });

  it('uses the most recently opened of nested modal dialogs', async () => {
    const first = openDialog();
    const host = document.createElement('div');
    mountOnTop(host);
    const second = openDialog();
    await flush();
    expect(host.parentElement).toBe(second);
    expect(first.contains(host)).toBe(false);
  });

  it('stops following once released', async () => {
    const host = document.createElement('div');
    const release = mountOnTop(host);
    release();
    openDialog();
    await flush();
    expect(host.parentElement).toBe(document.body);
  });

  it('survives its own moves without looping', async () => {
    const dialog = openDialog();
    const host = document.createElement('div');
    mountOnTop(host);
    await flush();
    await flush();
    expect(host.parentElement).toBe(dialog);
  });
});
