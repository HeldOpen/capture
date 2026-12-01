import { renderPng } from '../shared/screenshot';

/** The server rejects a larger screenshot with 413, failing the whole capture, so it is dropped here instead. */
export const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024;

/** PNG of the current document, or null (see renderPng), within the server's size cap. */
export function captureScreenshot(timeoutMs = 5000): Promise<Blob | null> {
  return renderPng(document.documentElement, {
    scale: 1,
    timeoutMs,
    maxBytes: MAX_SCREENSHOT_BYTES,
  });
}
