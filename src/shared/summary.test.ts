import { describe, expect, it } from 'vitest';
import { SummaryLog } from './summary';

const request = (status: number, failed: boolean) => ({
  method: 'GET',
  url: 'https://a.test/x',
  status,
  durationMs: 5,
  failed,
});

describe('SummaryLog', () => {
  it('counts retained entries for inspection', () => {
    const log = new SummaryLog();
    log.addConsole('error', 'boom', 1);
    log.addConsole('log', 'noise', 2);
    log.addRequest(request(500, true), 3);
    expect(log.counts()).toEqual({ console: 1, requests: 1 });
  });

  it('keeps only warn and error console entries', () => {
    const log = new SummaryLog();
    log.addConsole('log', 'noise', 1);
    log.addConsole('warn', 'careful', 2);
    log.addConsole('error', 'boom', 3);
    expect(log.snapshot().console.map((entry) => entry.message)).toEqual(['careful', 'boom']);
  });

  it('keeps only failed requests', () => {
    const log = new SummaryLog();
    log.addRequest(request(200, false), 1);
    log.addRequest(request(500, true), 2);
    log.addRequest(request(0, true), 3);
    expect(log.snapshot().requests.map((request) => request.status)).toEqual([500, 0]);
  });

  it('caps each list at the last 50', () => {
    const log = new SummaryLog();
    for (let i = 0; i < 60; i++) {
      log.addConsole('error', `e${i}`, i);
    }
    const entries = log.snapshot().console;
    expect(entries).toHaveLength(50);
    expect(entries[0]!.message).toBe('e10');
  });

  it('caps requests at the last 50', () => {
    const log = new SummaryLog();
    for (let i = 0; i < 60; i++) {
      log.addRequest(request(500 + (i % 10), true), i);
    }
    const entries = log.snapshot().requests;
    expect(entries).toHaveLength(50);
    expect(entries[0]!.atMs).toBe(10);
  });

  it('truncates an entry to 1 KB', () => {
    const log = new SummaryLog();
    log.addConsole('error', 'x'.repeat(5000), 1);
    expect(new TextEncoder().encode(log.snapshot().console[0]!.message).length).toBeLessThanOrEqual(
      1024,
    );
  });

  it('truncates by bytes without splitting a multi-byte character', () => {
    const log = new SummaryLog();
    log.addConsole('error', 'é'.repeat(2000) + '😀'.repeat(500), 1);
    log.addConsole('error', '😀'.repeat(600), 2);
    for (const entry of log.snapshot().console) {
      expect(new TextEncoder().encode(entry.message).length).toBeLessThanOrEqual(1024);
      expect(entry.message).not.toMatch(/�/);
      expect(entry.message).not.toMatch(
        /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/,
      );
    }
  });

  it('truncates a request URL so the whole entry stays under 1 KB', () => {
    const log = new SummaryLog();
    log.addRequest({ ...request(500, true), url: 'https://a.test/' + 'z'.repeat(5000) }, 1);
    expect(
      new TextEncoder().encode(JSON.stringify(log.snapshot().requests[0])).length,
    ).toBeLessThanOrEqual(1024);
  });

  it('stays under 64 KB in total by dropping the oldest entries', () => {
    const log = new SummaryLog();
    for (let i = 0; i < 50; i++) {
      log.addConsole('error', `${i}:` + 'y'.repeat(1000), i);
    }
    for (let i = 0; i < 50; i++) {
      log.addRequest({ ...request(500, true), url: 'https://a.test/' + 'z'.repeat(900) + i }, i);
    }
    const snapshot = log.snapshot();
    expect(new TextEncoder().encode(JSON.stringify(snapshot)).length).toBeLessThanOrEqual(
      64 * 1024,
    );
    expect(snapshot.console.at(-1)!.message.startsWith('49:')).toBe(true); // newest survive
    expect(snapshot.requests.at(-1)!.atMs).toBe(49);
  });

  it('stays under 64 KB even when JSON escaping doubles the size', () => {
    const log = new SummaryLog();
    for (let i = 0; i < 50; i++) {
      log.addConsole('error', '"'.repeat(2000), i);
    }
    expect(new TextEncoder().encode(JSON.stringify(log.snapshot())).length).toBeLessThanOrEqual(
      64 * 1024,
    );
  });

  it('snapshot does not mutate the log, and clear empties it', () => {
    const log = new SummaryLog();
    for (let i = 0; i < 50; i++) {
      log.addConsole('error', `${i}:` + 'y'.repeat(1000), i);
    }
    const firstSnapshot = log.snapshot();
    firstSnapshot.console.shift();
    firstSnapshot.requests.push({ ...request(500, true), atMs: 1 });
    expect(log.snapshot().console).toHaveLength(50);
    expect(log.snapshot().requests).toEqual([]);
    log.clear();
    expect(log.snapshot()).toEqual({ console: [], requests: [] });
  });
});
