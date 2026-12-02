import type { IncomingMessage } from 'node:http';
import type { Plugin } from 'vite';
import { type MockEntry, parseCapture } from './parse';

export type MockConfig = { latencyMs: number; status: 201 | 429 | 500 };

const MAX_ENTRIES = 50;
const INGEST_PATH = /^\/mock\/capture\/v1\/([^/?]+)/;

/** Stands in for app.heldopen.com so the playground works with no account. State lives only as long as the dev server. */
export function mockIngest(): Plugin {
  const entries: MockEntry[] = [];
  let config: MockConfig = { latencyMs: 0, status: 201 };
  let counter = 0;

  return {
    name: 'heldopen-mock-ingest',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const path = (req.url ?? '').split('?')[0]!;
        if (!path.startsWith('/mock/')) {
          return next();
        }
        const json = (status: number, value: unknown) => {
          res.statusCode = status;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(value));
        };

        if (path === '/mock/__log' && req.method === 'GET') {
          return json(200, { entries, config });
        }
        if (path === '/mock/__log' && req.method === 'DELETE') {
          entries.length = 0;
          return json(200, { entries });
        }
        if (path === '/mock/__config' && req.method === 'POST') {
          config = JSON.parse(new TextDecoder().decode(await readBody(req)));
          return json(200, { config });
        }

        const ingest = INGEST_PATH.exec(path);
        if (ingest && req.method === 'POST') {
          const body = await readBody(req);
          if (config.latencyMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, config.latencyMs));
          }
          counter += 1;
          const entry: MockEntry = {
            id: `mock-${counter}`,
            at: Date.now(),
            siteKey: decodeURIComponent(ingest[1]!),
            status: config.status,
            ...(await parseCapture(body, req.headers['content-type'] ?? '')),
          };
          entries.push(entry);
          if (entries.length > MAX_ENTRIES) {
            entries.shift();
          }
          return config.status === 201 ? json(201, { captureId: entry.id }) : json(config.status, { error: 'mock fault' });
        }

        json(404, { error: 'not a mock route' });
      });
    },
  };
}

async function readBody(req: IncomingMessage): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
  }
  return new Uint8Array(Buffer.concat(chunks));
}
