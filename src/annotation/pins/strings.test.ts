import { describe, expect, it } from 'vitest';
import { annotationStrings, fmt } from './strings';

describe('annotation strings', () => {
  it('normalizes language tags and falls back to English', () => {
    for (const translation of Object.values(annotationStrings('de'))) {
      expect(translation.trim()).not.toBe('');
    }
    expect(annotationStrings('de-AT').send).not.toBe(annotationStrings('en').send);
    expect(annotationStrings('fr')).toEqual(annotationStrings('en'));
  });
  it('keeps the same placeholders in both languages', () => {
    const en = annotationStrings('en') as Record<string, string>;
    const de = annotationStrings('de') as Record<string, string>;
    const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
    for (const key of Object.keys(en)) {
      expect(placeholders(de[key]!), key).toEqual(placeholders(en[key]!));
    }
  });
  it('fills placeholders', () => {
    expect(fmt('Send ({n})', { n: 3 })).toBe('Send (3)');
  });
});
