import { MASK_ATTR } from '../../shared/attrs';
import { renderPng } from '../../shared/screenshot';

/** The server's per-crop cap (capture.MaxCropBytes). */
export const MAX_CROP_BYTES = 512 * 1024;
const MAX_CROP_WIDTH = 1200;
/** How many parents a crop may include for context. */
const CONTEXT_LEVELS = 2;
/** A parent bigger than this is a page-level layout box, not context. */
const MAX_CONTEXT_WIDTH = 1600;
const MAX_CONTEXT_HEIGHT = 1000;

/**
 * The element to render: the target plus up to two parents, stopping before
 * body/html and before a parent too big to read in a crop.
 */
export function contextRoot(element: Element): Element {
  let root = element;
  for (let i = 0; i < CONTEXT_LEVELS; i++) {
    const parent = root.parentElement;
    if (
      !parent ||
      parent === element.ownerDocument.body ||
      parent === element.ownerDocument.documentElement
    ) {
      break;
    }
    const parentRect = parent.getBoundingClientRect();
    if (parentRect.width > MAX_CONTEXT_WIDTH || parentRect.height > MAX_CONTEXT_HEIGHT) {
      break;
    }
    root = parent;
  }
  return root;
}

/**
 * Draws the target's outline on the PNG of its context, so the picture shows
 * where inside the parents the pin sits. Any failure (no canvas, a decode
 * error) returns the plain render.
 */
async function outline(png: Blob, target: DOMRect, root: DOMRect, scale: number): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(png);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (!context) {
      return png;
    }
    context.drawImage(bitmap, 0, 0);
    const x = (target.x - root.x) * scale;
    const y = (target.y - root.y) * scale;
    const width = target.width * scale;
    const height = target.height * scale;
    context.lineWidth = 3;
    context.strokeStyle = '#ffffff';
    context.strokeRect(x - 1, y - 1, width + 2, height + 2);
    context.lineWidth = 2;
    context.strokeStyle = '#1d4ed8';
    context.strokeRect(x, y, width, height);
    const outlinedPng = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/png'),
    );
    return outlinedPng && outlinedPng.type === 'image/png' && outlinedPng.size <= MAX_CROP_BYTES
      ? outlinedPng
      : png;
  } catch {
    return png;
  }
}

/**
 * PNG of the element with one or two of its parents around it, <= 1200
 * px wide, the element outlined when the page can draw it; or null. Never
 * blocks a pin.
 */
export async function cropElement(element: Element): Promise<Blob | null> {
  const targetRect = element.getBoundingClientRect();
  if (targetRect.width < 1 || targetRect.height < 1) {
    return null;
  }
  const root = contextRoot(element);
  // Masking works on the clone's own attributes. A root *inside* a masked or editable
  // region carries none, so its text would be drawn in clear: no picture then.
  if (
    root.parentElement?.closest(`[${MASK_ATTR}], [contenteditable]:not([contenteditable="false"])`)
  ) {
    return null;
  }
  const rootRect = root.getBoundingClientRect();
  const scale = Math.min(1, MAX_CROP_WIDTH / rootRect.width);
  const png = await renderPng(root, {
    scale,
    timeoutMs: 4000,
    maxBytes: MAX_CROP_BYTES,
  });
  if (!png || root === element) {
    return png;
  }
  return outline(png, targetRect, rootRect, scale);
}
