/** Persistence keys belong to the annotation feature; storage never contains crops. */
export const queueKey = (siteKey: string) => `ho-annotate-queue:${siteKey}`;
export const reviewKey = (siteKey: string) => `ho-annotate:${siteKey}`;

/** Clear persisted identity data even when the annotation controller was never loaded. */
export function clearAnnotationStorage(siteKey: string): void {
  try {
    sessionStorage.removeItem(queueKey(siteKey));
  } catch {
    /* Storage may be blocked. */
  }
  try {
    localStorage.removeItem(reviewKey(siteKey));
  } catch {
    /* Storage may be blocked. */
  }
}
