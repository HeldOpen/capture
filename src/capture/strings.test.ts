import { describe, expect, it } from 'vitest';
import { pickStrings, submitErrorMessage } from './strings';

describe('pickStrings', () => {
  it('selects the primary language catalog and falls back to English', () => {
    expect(pickStrings('de-AT')).toBe(pickStrings('de'));
    expect(pickStrings('fr')).toBe(pickStrings('en'));
  });
});

describe('submitErrorMessage', () => {
  const strings = pickStrings('en');
  it('maps rate limiting and oversize to their own messages', () => {
    expect(submitErrorMessage(strings, 429)).toBe(strings.errorRate);
    expect(submitErrorMessage(strings, 413)).toBe(strings.errorTooLarge);
  });
  it('treats a network error and a 5xx as a generic, retryable failure', () => {
    for (const status of [0, 500, 503]) {
      expect(submitErrorMessage(strings, status)).toBe(strings.errorGeneric);
    }
  });
  it('tells the user a rejection cannot be fixed by retrying', () => {
    for (const status of [400, 403, 404]) {
      expect(submitErrorMessage(strings, status)).toBe(strings.errorRejected);
    }
  });
});
