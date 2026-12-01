/**
 * Notices SPA route changes while annotation mode is active: wraps
 * history.pushState/replaceState and listens for popstate/hashchange. On
 * stop it restores a method only if it is still ours (another library may
 * have wrapped it since), the rule network.ts uses for fetch/XHR.
 */
export function watchRoute(win: Window, onChange: () => void): () => void {
  const history = win.history;
  const originalPushState = history.pushState;
  const originalReplaceState = history.replaceState;
  const pushState: History['pushState'] = function (this: History, ...args) {
    const result = originalPushState.apply(this, args);
    onChange();
    return result;
  };
  const replaceState: History['replaceState'] = function (this: History, ...args) {
    const result = originalReplaceState.apply(this, args);
    onChange();
    return result;
  };
  history.pushState = pushState;
  history.replaceState = replaceState;
  win.addEventListener('popstate', onChange);
  win.addEventListener('hashchange', onChange);
  return () => {
    if (history.pushState === pushState) {
      history.pushState = originalPushState;
    }
    if (history.replaceState === replaceState) {
      history.replaceState = originalReplaceState;
    }
    win.removeEventListener('popstate', onChange);
    win.removeEventListener('hashchange', onChange);
  };
}
