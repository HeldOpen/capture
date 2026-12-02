import { describe, expect, it } from 'vitest';
import { featureList, parseContext } from './settings';

describe('featureList', () => {
  it('expands both into the two widget modes', () => {
    expect(featureList('both')).toEqual(['capture', 'annotation']);
    expect(featureList('capture')).toEqual(['capture']);
  });
});

describe('parseContext', () => {
  it('reads a JSON object and stringifies its values', () => {
    expect(parseContext('{"plan":"pro","seats":3}')).toEqual({ plan: 'pro', seats: '3' });
  });
  it('treats empty text as no context', () => {
    expect(parseContext('')).toEqual({});
  });
  it('rejects invalid JSON, arrays and scalars', () => {
    expect(parseContext('{nope')).toBeNull();
    expect(parseContext('[1]')).toBeNull();
    expect(parseContext('3')).toBeNull();
  });
});
