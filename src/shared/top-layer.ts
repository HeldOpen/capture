const isOpenModalDialog = (dialog: HTMLDialogElement): boolean => {
  try {
    return dialog.matches(':modal');
  } catch {
    return false; // browser without :modal; showModal() is absent there too
  }
};

/** A modal dialog sits in the top layer and makes everything outside it inert, so only its own children stay clickable. */
function topmostModalDialog(): HTMLDialogElement | null {
  const open = [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')];
  return open.filter(isOpenModalDialog).at(-1) ?? null;
}

/**
 * Mounts `host` where the user can reach it: inside the topmost open modal
 * dialog (a lightbox), otherwise on the body. Follows dialogs opening and
 * closing until the returned function is called.
 */
export function mountOnTop(host: HTMLElement): () => void {
  const place = () => {
    const parent = topmostModalDialog() ?? document.body;
    if (host.parentElement !== parent) {
      parent.append(host);
    }
  };
  const observer = new MutationObserver(place);
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['open'],
  });
  place();
  return () => observer.disconnect();
}
