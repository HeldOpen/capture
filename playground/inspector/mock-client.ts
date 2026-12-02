import type { MockConfig } from '../mock/plugin';
import type { MockEntry } from '../mock/parse';

export type MockLog = { entries: MockEntry[]; config: MockConfig };

/** `null` where the page is a static build with no dev server behind it. */
export async function fetchMockLog(): Promise<MockLog | null> {
  try {
    const response = await fetch('/mock/__log');
    if (!response.ok || !response.headers.get('content-type')?.includes('json')) {
      return null;
    }
    return (await response.json()) as MockLog;
  } catch {
    return null;
  }
}

export async function setMockConfig(config: MockConfig): Promise<void> {
  await fetch('/mock/__config', { method: 'POST', body: JSON.stringify(config) });
}

export async function clearMockLog(): Promise<void> {
  await fetch('/mock/__log', { method: 'DELETE' });
}
