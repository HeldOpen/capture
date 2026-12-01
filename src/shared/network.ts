export type NetworkEvent = {
  method: string;
  /** origin + path only: no query string, no fragment. */
  url: string;
  /** 0 = network error. */
  status: number;
  durationMs: number;
  failed: boolean;
};

/**
 * origin + path of an http(s) URL. Query strings and fragments routinely
 * carry tokens, and userinfo carries credentials; none of them leave the
 * page. Any other scheme is blanked: a data: URL's payload lives in its path.
 */
export function sanitizeUrl(raw: string, base: string): string {
  try {
    const url = new URL(raw, base);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return '';
    }
    return url.origin + url.pathname;
  } catch {
    return '';
  }
}

const MAX_METHOD_LENGTH = 16;

/**
 * Patches fetch and XMLHttpRequest on `target` to report method, sanitized
 * URL, status and duration. Request/response bodies and headers are never
 * read (the Response is not cloned or consumed). Returns a function that
 * restores the originals.
 */
export function installNetworkCapture(
  target: Window & typeof globalThis,
  onEvent: (e: NetworkEvent) => void,
  ignore: (url: string) => boolean,
): () => void {
  let active = true;
  const now = () => target.performance.now();
  const report = (method: string, rawUrl: string, status: number, startedAt: number) => {
    if (!active) {
      return;
    }
    try {
      const url = sanitizeUrl(rawUrl, target.location.href);
      if (!url || ignore(url)) {
        return;
      }
      onEvent({
        method: method.toUpperCase().slice(0, MAX_METHOD_LENGTH),
        url,
        status,
        durationMs: Math.max(0, Math.round(now() - startedAt)),
        failed: status === 0 || status >= 400,
      });
    } catch {
      // Reporting must never break the host page's request.
    }
  };

  const originalFetch = target.fetch;
  let patchedFetch: typeof fetch | undefined;
  if (typeof originalFetch === 'function') {
    patchedFetch = async function patchedFetch(
      input: RequestInfo | URL,
      init?: RequestInit,
    ): Promise<Response> {
      const startedAt = now();
      // A Request carries .url, a URL carries .href; string/URL stringify to the address.
      const rawUrl =
        typeof input === 'object' && input !== null && 'url' in input ? input.url : String(input);
      const method =
        init?.method ??
        (typeof input === 'object' && input !== null && 'method' in input ? input.method : 'GET');
      let response: Response;
      try {
        response = await originalFetch.call(target, input, init);
      } catch (error) {
        report(method, rawUrl, 0, startedAt);
        throw error;
      }
      // An opaque (no-cors) response reports status 0 but did not fail: its outcome is unknowable.
      if (response.type !== 'opaque') {
        report(method, rawUrl, response.status, startedAt);
      }
      return response;
    };
    target.fetch = patchedFetch;
  }

  const XHR = target.XMLHttpRequest;
  const originalOpen = XHR?.prototype.open;
  const originalSend = XHR?.prototype.send;
  let patchedOpen: typeof originalOpen | undefined;
  let patchedSend: typeof originalSend | undefined;
  if (XHR && originalOpen && originalSend) {
    const requests = new WeakMap<XMLHttpRequest, { method: string; url: string }>();
    patchedOpen = function patchedOpen(
      this: XMLHttpRequest,
      method: string,
      url: string | URL,
      ...rest: unknown[]
    ) {
      requests.set(this, { method, url: String(url) });
      return (originalOpen as (...a: unknown[]) => void).call(this, method, url, ...rest);
    } as typeof XHR.prototype.open;
    patchedSend = function patchedSend(
      this: XMLHttpRequest,
      body?: Document | XMLHttpRequestBodyInit | null,
    ) {
      const request = requests.get(this);
      if (request) {
        const startedAt = now();
        this.addEventListener(
          'loadend',
          () => report(request.method, request.url, this.status, startedAt),
          {
            once: true,
          },
        );
      }
      return originalSend.call(this, body);
    };
    XHR.prototype.open = patchedOpen;
    XHR.prototype.send = patchedSend;
  }

  return () => {
    active = false;
    // Only undo what is still ours: if another library wrapped us afterwards,
    // clobbering its patch would break it. Ours goes silent via `active` either way.
    if (patchedFetch && target.fetch === patchedFetch) {
      target.fetch = originalFetch;
    }
    if (XHR && originalOpen && originalSend) {
      if (XHR.prototype.open === patchedOpen) {
        XHR.prototype.open = originalOpen;
      }
      if (XHR.prototype.send === patchedSend) {
        XHR.prototype.send = originalSend;
      }
    }
  };
}
