import type { WidgetMode } from '../../src/types';

/** What the playground is currently asking the widget to be. */
export type Settings = {
  features: 'both' | 'all' | WidgetMode;
  backend: 'mock' | 'real';
  realSiteKey: string;
  launcher: 'floating' | 'embedded';
  identified: boolean;
  contextJson: string;
};

export const MOCK_SITE_KEY = 'hoc_playground';

export function featureList(features: Settings['features']): WidgetMode[] {
  if (features === 'all') {
    return ['capture', 'annotation', 'chat'];
  }
  return features === 'both' ? ['capture', 'annotation'] : [features];
}

/** `null` when the text is not a JSON object of values the widget accepts as context. */
export function parseContext(text: string): Record<string, string> | null {
  try {
    const value: unknown = JSON.parse(text || '{}');
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return null;
    }
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, String(item)]));
  } catch {
    return null;
  }
}
