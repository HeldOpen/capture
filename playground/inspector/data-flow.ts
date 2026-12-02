import { BLOCK_ATTR, MASK_ATTR } from '../../src/shared/attrs';
import type { MockEntry } from '../mock/parse';

export type FlowRow = {
  item: string;
  where: 'sent' | 'local' | 'redacted';
  reason: string;
  size?: string;
};

export type FlowInputs = {
  lastSent: MockEntry | null;
  buffer: { segments: number; events: number; bytes: number } | null;
  summary: { console: number; requests: number } | null;
  storageKeys: string[];
  dom: { masked: number; blocked: number; passwords: number };
};

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function scanDom(root: ParentNode): FlowInputs['dom'] {
  return {
    masked: root.querySelectorAll(`[${MASK_ATTR}]`).length,
    blocked: root.querySelectorAll(`[${BLOCK_ATTR}]`).length,
    passwords: root.querySelectorAll('input[type="password"]').length,
  };
}

/** One row per thing the widget holds, labelled by where it ends up. */
export function classify(input: FlowInputs): FlowRow[] {
  const rows: FlowRow[] = [];
  const { lastSent, buffer, summary, storageKeys, dom } = input;

  if (lastSent) {
    rows.push({
      item: 'Note',
      where: 'sent',
      reason: 'Typed by the reporter and uploaded on submit.',
    });
    if (lastSent.identity) {
      rows.push({ item: 'Identity', where: 'sent', reason: 'Name and email from identify().' });
    }
    if (lastSent.replay) {
      rows.push({
        item: 'Replay',
        where: 'sent',
        reason: `${lastSent.replay.events} events, gzipped, with text and inputs masked.`,
        size: formatBytes(lastSent.replay.bytes),
      });
    }
    if (lastSent.screenshot) {
      rows.push({
        item: 'Screenshot',
        where: 'sent',
        reason: 'Taken at submit, blocked areas skipped.',
        size: formatBytes(lastSent.screenshot.bytes),
      });
    }
    if (lastSent.summary) {
      rows.push({
        item: 'Log summary',
        where: 'sent',
        reason: `${lastSent.summary.console} console entries and ${lastSent.summary.requests} failed requests.`,
      });
    }
  }

  rows.push(
    buffer
      ? {
          item: 'Replay buffer',
          where: 'local',
          reason: `${buffer.segments} segment(s), ${buffer.events} events held in memory until a report is submitted.`,
          size: formatBytes(buffer.bytes),
        }
      : {
          item: 'Replay buffer',
          where: 'local',
          reason: 'Nothing reported yet: the recorder is idle or restarting.',
        },
  );
  if (summary) {
    rows.push({
      item: 'Log summary buffer',
      where: 'local',
      reason: `${summary.console} console entries and ${summary.requests} failed requests kept until submit.`,
    });
  }
  for (const key of storageKeys) {
    rows.push({
      item: key,
      where: 'local',
      reason: 'Persisted in this browser so an interrupted review can resume.',
    });
  }

  if (dom.masked > 0) {
    rows.push({
      item: 'Masked text',
      where: 'redacted',
      reason: `${dom.masked} elements with ${MASK_ATTR}; replaced in replay and screenshot.`,
    });
  }
  if (dom.blocked > 0) {
    rows.push({
      item: 'Blocked areas',
      where: 'redacted',
      reason: `${dom.blocked} elements with ${BLOCK_ATTR}; grey box in replay, skipped in screenshots.`,
    });
  }
  if (dom.passwords > 0) {
    rows.push({
      item: 'Password fields',
      where: 'redacted',
      reason: `${dom.passwords} password inputs; values are masked.`,
    });
  }
  return rows;
}
