import { describe, expect, it } from 'vitest';
import type { MockEntry } from '../mock/parse';
import { type FlowInputs, classify, formatBytes, scanDom } from './data-flow';

const sentEntry: MockEntry = {
  id: 'mock-1',
  at: 0,
  siteKey: 'hoc_playground',
  status: 201,
  note: 'broken',
  identity: { email: 'ada@example.com', name: 'Ada' },
  context: {},
  summary: { console: 1, requests: 0 },
  replay: { bytes: 2048, events: 40, durationMs: 5000 },
  screenshot: null,
};

const base: FlowInputs = {
  lastSent: null,
  buffer: null,
  summary: null,
  storageKeys: [],
  dom: { maskedText: 0, fields: 0, blocked: 0, passwords: 0 },
};

const row = (rows: ReturnType<typeof classify>, item: string) => rows.find((r) => r.item === item);

describe('classify', () => {
  it('marks what the last upload contained as sent and omits absent parts', () => {
    const rows = classify({ ...base, lastSent: sentEntry });
    expect(row(rows, 'Note')?.where).toBe('sent');
    expect(row(rows, 'Identity')?.where).toBe('sent');
    expect(row(rows, 'Replay')).toMatchObject({ where: 'sent', size: '2.0 KB' });
    expect(row(rows, 'Screenshot')).toBeUndefined();
  });

  it('keeps the unsent replay buffer local until an upload carries it', () => {
    const buffer = { segments: 2, events: 120, bytes: 40_000 };
    const rows = classify({ ...base, buffer });
    expect(row(rows, 'Replay buffer')).toMatchObject({ where: 'local', size: '39.1 KB' });
  });

  it('says nothing was reported yet instead of showing zeros', () => {
    expect(row(classify(base), 'Replay buffer')?.reason).toMatch(/nothing reported yet/i);
  });

  it('lists each persisted storage key as local', () => {
    const rows = classify({ ...base, storageKeys: ['ho-annotate:hoc_playground'] });
    expect(row(rows, 'ho-annotate:hoc_playground')?.where).toBe('local');
  });

  it('reports each kind of hidden content as redacted, only when present', () => {
    expect(classify(base).some((r) => r.where === 'redacted')).toBe(false);
    const rows = classify({
      ...base,
      dom: { maskedText: 2, fields: 3, blocked: 1, passwords: 1 },
    });
    expect(rows.filter((r) => r.where === 'redacted').map((r) => r.item)).toEqual([
      'Form fields',
      'Password fields',
      'Masked text',
      'Blocked areas',
    ]);
  });
});

describe('classify wording', () => {
  it('uses the singular for a single element', () => {
    const rows = classify({ ...base, dom: { maskedText: 0, fields: 0, blocked: 1, passwords: 1 } });
    expect(row(rows, 'Blocked areas')?.reason).toMatch(/^1 element with/);
    expect(row(rows, 'Password fields')?.reason).toMatch(/^1 password input;/);
  });
});

describe('scanDom', () => {
  it('counts each kind of hidden element', () => {
    document.body.innerHTML = `
      <p data-ho-mask>a</p><p data-ho-mask>b</p>
      <div data-ho-block></div><input type="password" /><input type="text" />`;
    expect(scanDom(document)).toEqual({ maskedText: 2, fields: 1, blocked: 1, passwords: 1 });
  });
});

describe('formatBytes', () => {
  it('formats with one decimal above 1 KB', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.0 MB');
  });
});
