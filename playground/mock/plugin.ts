import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { mockChat } from './chat';
import { type MockEntry, parseCapture } from './parse';

export type MockConfig = { latencyMs: number; status: 201 | 429 | 500 };

const MAX_ENTRIES = 50;
const INGEST_PATH = /^\/mock\/capture\/v1\/([^/?]+)/;
const CHAT_PATH = '/mock/chat/v1/';

/** Stands in for app.heldopen.com so the playground works with no account. State lives only as long as the dev server. */
export function mockIngest(): Plugin {
  const entries: MockEntry[] = [];
  let config: MockConfig = { latencyMs: 0, status: 201 };
  let counter = 0;
  const chat = mockChat();

  async function record(siteKey: string, req: IncomingMessage): Promise<MockEntry> {
    const body = await readBody(req);
    if (config.latencyMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, config.latencyMs));
    }
    counter += 1;
    const entry: MockEntry = {
      id: `mock-${counter}`,
      at: Date.now(),
      siteKey,
      status: config.status,
      ...(await parseCapture(body, req.headers['content-type'] ?? '')),
    };
    entries.push(entry);
    if (entries.length > MAX_ENTRIES) {
      entries.shift();
    }
    return entry;
  }

  async function route(req: IncomingMessage, res: ServerResponse, path: string) {
    const json = (status: number, value: unknown) => {
      res.statusCode = status;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(value));
    };
    const ingest = INGEST_PATH.exec(path);
    const target = ingest && req.method === 'POST' ? 'POST ingest' : `${req.method} ${path}`;

    switch (target) {
      case 'GET /mock/__log':
        return json(200, { entries, config });
      case 'DELETE /mock/__log':
        entries.length = 0;
        return json(200, { entries });
      case 'POST /mock/__config':
        config = JSON.parse(new TextDecoder().decode(await readBody(req)));
        return json(200, { config });
      case 'POST ingest': {
        const entry = await record(decodeURIComponent(ingest![1]!), req);
        // The real endpoint answers 201 with the capture id; anything else is a fault we were asked to inject.
        return json(
          entry.status,
          entry.status === 201 ? { captureId: entry.id } : { error: 'mock fault' },
        );
      }
      default:
        return json(404, { error: 'not a mock route' });
    }
  }

  return {
    name: 'heldopen-mock-ingest',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').split('?')[0]!;
        if (path.startsWith(CHAT_PATH)) {
          void forward(req, res, chat);
        } else if (path.startsWith('/mock/')) {
          void route(req, res, path);
        } else {
          next();
        }
      });
    },
  };
}

/** Adapts the Node request to the web handler, streaming the answer until the browser leaves. */
async function forward(
  req: IncomingMessage,
  res: ServerResponse,
  handler: (request: Request) => Promise<Response>,
) {
  const gone = new AbortController();
  res.on('close', () => gone.abort());
  const body = (await readBody(req)) as BodyInit;
  const request = new Request(`http://mock${req.url}`, {
    method: 'POST',
    body,
    signal: gone.signal,
  });
  const response = await handler(request);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  try {
    for await (const chunk of response.body!) {
      res.write(chunk);
    }
    res.end();
  } catch {
    // The browser closed the stream.
  }
}

async function readBody(req: IncomingMessage): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
  }
  return new Uint8Array(Buffer.concat(chunks));
}
