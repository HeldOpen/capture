const MAX_HOST_CONTEXT_BYTES = 4 * 1024;

export function ingestUrl(baseUrl: string, siteKey: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/capture/v1/${encodeURIComponent(siteKey)}`;
}

/**
 * Whether a failed submit is worth offering "try again later" rather than a
 * fatal error. The server answers 429 before it drains the request body, so a
 * browser mid-way through a large upload can see a reset connection (status
 * 0) instead of a readable 429; both mean "later".
 */
export function isRetryableStatus(status: number): boolean {
  return status === 0 || status === 429 || status >= 500;
}

/** gzip(JSON(value)), or null where CompressionStream does not exist. */
export async function gzipJson(value: unknown): Promise<Blob | null> {
  if (typeof CompressionStream === 'undefined') {
    return null;
  }
  // Response(string).body rather than Blob.stream(): same result in browsers, and it also exists where Blob.stream does not (jsdom).
  const body = new Response(JSON.stringify(value)).body;
  if (!body) {
    return null;
  }
  return await new Response(body.pipeThrough(new CompressionStream('gzip'))).blob();
}

/**
 * Size of `hostContext` as the server measures it: Go's json.Marshal, which
 * escapes <, > and & as 6-byte \u00XX and U+2028/2029 as 6 bytes where
 * JSON.stringify emits them raw. Measuring with JSON.stringify alone would
 * let a payload through that the server then rejects with 413, failing the
 * whole capture.
 */
function serverJsonBytes(value: Record<string, string>): number {
  const json = JSON.stringify(value);
  let escapeBytes = 0;
  for (const character of json) {
    if (character === '<' || character === '>' || character === '&') {
      escapeBytes += 5;
    } else if (character === '\u2028' || character === '\u2029') {
      escapeBytes += 3;
    }
  }
  return new TextEncoder().encode(json).length + escapeBytes;
}

/** The server unmarshals into map[string]string: anything else is a 400 for the whole capture. */
function stringMap(input: Record<string, unknown>): Record<string, string> {
  const strings: Record<string, string> = {};
  for (const [key, value] of Object.entries(input ?? {})) {
    if (typeof value === 'string') {
      strings[key] = value;
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      strings[key] = String(value);
    }
  }
  return strings;
}

/** The server unmarshals viewport into ints; a fractional or NaN value is a 400. */
export const px = (n: number): number => (Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0);

export type ContextInput = {
  pageUrl: string;
  userAgent: string;
  viewport: { w: number; h: number };
  locale: string;
  hostContext: Record<string, string>;
};

/** The "context" part as the server reads it, for reports and annotate batches alike. */
export function contextJson(input: ContextInput): string {
  let hostContext = stringMap(input.hostContext);
  if (serverJsonBytes(hostContext) > MAX_HOST_CONTEXT_BYTES) {
    hostContext = {};
  }
  return JSON.stringify({
    pageUrl: input.pageUrl,
    userAgent: input.userAgent,
    viewport: { w: px(input.viewport.w), h: px(input.viewport.h) },
    locale: input.locale,
    hostContext,
  });
}
