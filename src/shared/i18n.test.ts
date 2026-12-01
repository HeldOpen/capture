import { describe, expect, it } from 'vitest';
import { primaryLang } from './i18n';

describe('primaryLang', () => {
  it('normalizes region tags, separators and whitespace', () => {
    expect(primaryLang('de-AT')).toBe('de');
    expect(primaryLang(' EN_us ')).toBe('en');
  });

  it('returns an empty language when none is supplied', () => {
    expect(primaryLang(null)).toBe('');
    expect(primaryLang(undefined)).toBe('');
    expect(primaryLang('')).toBe('');
  });
});
