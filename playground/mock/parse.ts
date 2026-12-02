/** What the playground's mock ingest endpoint records about one capture upload. */
export type MockEntry = {
  id: string;
  at: number;
  siteKey: string;
  status: number;
  note: string;
  identity: { email: string; name: string } | null;
  context: unknown;
  summary: { console: number; requests: number } | null;
  replay: { bytes: number; events: number; durationMs: number } | null;
  screenshot: { bytes: number } | null;
  parseError?: string;
};

export type ParsedCapture = Omit<MockEntry, 'id' | 'at' | 'siteKey' | 'status'>;

const EMPTY: ParsedCapture = {
  note: '',
  identity: null,
  context: null,
  summary: null,
  replay: null,
  screenshot: null,
};

/** Reads a multipart capture body the way the real server would. Never throws: a bad body becomes `parseError`. */
export async function parseCapture(body: Uint8Array, contentType: string): Promise<ParsedCapture> {
  try {
    const form = await new Request('http://mock.invalid/', {
      method: 'POST',
      headers: { 'content-type': contentType },
      body: new Uint8Array(body),
    }).formData();
    const summary = JSON.parse(String(form.get('summary') ?? 'null')) as {
      console: unknown[];
      requests: unknown[];
    } | null;
    const replay = form.get('replay');
    const screenshot = form.get('screenshot');
    return {
      note: String(form.get('note') ?? ''),
      identity: JSON.parse(String(form.get('identity') ?? 'null')),
      context: JSON.parse(String(form.get('context') ?? 'null')),
      summary: summary && { console: summary.console.length, requests: summary.requests.length },
      replay:
        replay instanceof Blob
          ? {
              bytes: replay.size,
              events: await countReplayEvents(replay),
              durationMs: Number(form.get('replayDurationMs') ?? 0),
            }
          : null,
      screenshot: screenshot instanceof Blob ? { bytes: screenshot.size } : null,
    };
  } catch (error) {
    return { ...EMPTY, parseError: error instanceof Error ? error.message : String(error) };
  }
}

async function countReplayEvents(replay: Blob): Promise<number> {
  const text = await new Response(
    replay.stream().pipeThrough(new DecompressionStream('gzip')),
  ).text();
  const events: unknown = JSON.parse(text);
  return Array.isArray(events) ? events.length : 0;
}
