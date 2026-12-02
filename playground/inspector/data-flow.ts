import { BLOCK_ATTR, MASK_ATTR } from '../../src/shared/attrs';
import type { MockEntry } from '../mock/parse';
import { type RedactionCounts, countRedactions, findRedactions } from './redaction';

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
  dom: RedactionCounts;
};

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function scanDom(root: ParentNode): RedactionCounts {
  return countRedactions(findRedactions(root));
}

/** One row per thing the widget holds, labelled by where it ends up. */
export function classify(input: FlowInputs): FlowRow[] {
  const { lastSent, buffer, summary, storageKeys, dom } = input;
  return [...sentRows(lastSent), ...localRows(buffer, summary, storageKeys), ...redactedRows(dom)];
}

function sentRows(lastSent: FlowInputs['lastSent']): FlowRow[] {
  const rows: FlowRow[] = [];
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

  return rows;
}

function localRows(
  buffer: FlowInputs['buffer'],
  summary: FlowInputs['summary'],
  storageKeys: string[],
): FlowRow[] {
  const rows: FlowRow[] = [];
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

  return rows;
}

function redactedRows(dom: RedactionCounts): FlowRow[] {
  const rows: FlowRow[] = [];
  if (dom.fields > 0) {
    rows.push({
      item: 'Form fields',
      where: 'redacted',
      reason: `${plural(dom.fields, 'field')}; values are masked in replays and screenshots.`,
    });
  }
  if (dom.passwords > 0) {
    rows.push({
      item: 'Password fields',
      where: 'redacted',
      reason: `${plural(dom.passwords, 'password input')}; values are masked.`,
    });
  }
  if (dom.maskedText > 0) {
    rows.push({
      item: 'Masked text',
      where: 'redacted',
      reason: `${plural(dom.maskedText, 'element')} with ${MASK_ATTR}; text is masked in replays and screenshots.`,
    });
  }
  if (dom.blocked > 0) {
    rows.push({
      item: 'Blocked areas',
      where: 'redacted',
      reason: `${plural(dom.blocked, 'element')} with ${BLOCK_ATTR}; a grey box in replays, skipped in screenshots.`,
    });
  }
  return rows;
}
