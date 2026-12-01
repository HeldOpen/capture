import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installNetworkCapture, sanitizeUrl } from './network';
import type { NetworkEvent } from './network';

describe('sanitizeUrl', () => {
  it('drops the query string and fragment', () => {
    expect(
      sanitizeUrl('https://api.example.com/v1/users?token=secret#frag', 'https://app.example.com'),
    ).toBe('https://api.example.com/v1/users');
  });
  it('resolves relative URLs against the page', () => {
    expect(sanitizeUrl('/api/me?x=1', 'https://app.example.com/settings')).toBe(
      'https://app.example.com/api/me',
    );
  });
  it('never throws on garbage', () => {
    expect(sanitizeUrl('http://[bad', 'https://app.example.com')).toBe('');
  });
  it('drops embedded credentials', () => {
    expect(
      sanitizeUrl('https://user:hunter2@api.example.com/x?y=1', 'https://app.example.com'),
    ).toBe('https://api.example.com/x');
  });
  it('keeps a non-default port', () => {
    expect(sanitizeUrl('http://localhost:8080/a?b=c', 'http://localhost:5173/')).toBe(
      'http://localhost:8080/a',
    );
  });
  it("blanks non-http(s) schemes: a data: URL's payload is its path", () => {
    expect(sanitizeUrl('data:text/plain,my-secret', 'https://app.example.com')).toBe('');
    expect(sanitizeUrl('javascript:alert(1)', 'https://app.example.com')).toBe('');
    expect(sanitizeUrl('blob:https://app.example.com/1234', 'https://app.example.com')).toBe('');
  });
});

async function listen(handler: RequestListener): Promise<Server> {
  const server = createServer(handler);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return server;
}

describe('installNetworkCapture', () => {
  let uninstall = () => {};
  const realFetch = window.fetch;
  const XHR = window.XMLHttpRequest;
  const realOpen = XHR.prototype.open;
  const realSend = XHR.prototype.send;
  afterEach(() => {
    uninstall();
    window.fetch = realFetch;
    XHR.prototype.open = realOpen;
    XHR.prototype.send = realSend;
  });

  it('records fetch method, sanitized URL, status and failure; never bodies or headers', async () => {
    const events: NetworkEvent[] = [];
    const original = vi.fn(async () => new Response('secret body', { status: 503 }));
    window.fetch = original as unknown as typeof fetch;
    uninstall = installNetworkCapture(
      window,
      (e) => events.push(e),
      () => false,
    );

    const res = await window.fetch('https://api.example.com/save?token=abc', {
      method: 'post',
      headers: { Authorization: 'Bearer xyz' },
      body: 'payload',
    });

    expect(await res.text()).toBe('secret body'); // the page still gets its response untouched
    expect(original).toHaveBeenCalledOnce();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      method: 'POST',
      url: 'https://api.example.com/save',
      status: 503,
      failed: true,
    });
    expect(JSON.stringify(events[0])).not.toMatch(/abc|xyz|payload|secret/);
  });

  it('forwards the exact arguments and leaves the response body unread', async () => {
    const events: NetworkEvent[] = [];
    const res = new Response('body', { status: 200 });
    const original = vi.fn(async () => res);
    window.fetch = original as unknown as typeof fetch;
    uninstall = installNetworkCapture(
      window,
      (e) => events.push(e),
      () => false,
    );
    const init = { method: 'PUT', body: 'x' };
    const got = await window.fetch('/a', init);
    expect(original).toHaveBeenCalledWith('/a', init);
    expect(got).toBe(res);
    expect(got.bodyUsed).toBe(false);
    expect(events[0]).toMatchObject({
      method: 'PUT',
      failed: false,
      status: 200,
    });
  });

  it('handles Request and URL inputs', async () => {
    const events: NetworkEvent[] = [];
    window.fetch = vi.fn(async () => new Response('', { status: 404 })) as unknown as typeof fetch;
    uninstall = installNetworkCapture(
      window,
      (e) => events.push(e),
      () => false,
    );
    await window.fetch(
      new Request('https://api.example.com/r?k=v', {
        method: 'DELETE',
        body: 'b',
      }),
    );
    await window.fetch(new URL('https://api.example.com/u?k=v'));
    expect(events.map((e) => [e.method, e.url])).toEqual([
      ['DELETE', 'https://api.example.com/r'],
      ['GET', 'https://api.example.com/u'],
    ]);
  });

  it('records a rejected fetch as status 0 and rethrows', async () => {
    const events: NetworkEvent[] = [];
    window.fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    uninstall = installNetworkCapture(
      window,
      (e) => events.push(e),
      () => false,
    );
    await expect(window.fetch('/down')).rejects.toThrow('Failed to fetch');
    expect(events[0]).toMatchObject({ status: 0, failed: true });
  });

  it('does not call an opaque no-cors response (status 0) a failure', async () => {
    const events: NetworkEvent[] = [];
    const opaque = { status: 0, type: 'opaque' } as Response;
    window.fetch = vi.fn(async () => opaque) as unknown as typeof fetch;
    uninstall = installNetworkCapture(
      window,
      (e) => events.push(e),
      () => false,
    );
    expect(await window.fetch('https://cdn.example.com/x', { mode: 'no-cors' })).toBe(opaque);
    expect(events.filter((e) => e.failed)).toHaveLength(0);
  });

  it("a throwing onEvent never breaks the page's request", async () => {
    window.fetch = vi.fn(async () => new Response('ok')) as unknown as typeof fetch;
    uninstall = installNetworkCapture(
      window,
      () => {
        throw new Error('boom');
      },
      () => false,
    );
    expect(await (await window.fetch('/a')).text()).toBe('ok');
  });

  it("skips ignored URLs (the widget's own upload) and restores fetch on uninstall", async () => {
    const events: NetworkEvent[] = [];
    const original = vi.fn(async () => new Response('', { status: 201 }));
    window.fetch = original as unknown as typeof fetch;
    uninstall = installNetworkCapture(
      window,
      (e) => events.push(e),
      (url) => url.includes('/capture/v1/'),
    );
    await window.fetch('https://help.example.com/capture/v1/hoc_x');
    expect(events).toHaveLength(0);
    uninstall();
    expect(window.fetch).toBe(original);
  });

  it('stops reporting after uninstall even if another patch wrapped ours', async () => {
    const events: NetworkEvent[] = [];
    window.fetch = vi.fn(async () => new Response('')) as unknown as typeof fetch;
    uninstall = installNetworkCapture(
      window,
      (e) => events.push(e),
      () => false,
    );
    const ours = window.fetch;
    const theirs = vi.fn((...a: Parameters<typeof fetch>) => ours(...a));
    window.fetch = theirs as unknown as typeof fetch;
    uninstall();
    expect(window.fetch).toBe(theirs); // never clobber a later patch
    await window.fetch('/a');
    expect(events).toHaveLength(0);
  });

  describe('XMLHttpRequest', () => {
    let server: Server | undefined;
    afterEach(async () => {
      const s = server;
      server = undefined;
      if (s) {
        await new Promise<void>((resolve, reject) =>
          s.close((err) => (err ? reject(err) : resolve())),
        );
      }
    });

    const start = async () => {
      server = await listen((req, res) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Headers', 'authorization');
        if (req.method === 'OPTIONS') {
          res.statusCode = 204; // CORS preflight for the POST + Authorization request
          return res.end();
        }
        if (req.url?.startsWith('/fail')) {
          res.statusCode = 500;
        }
        res.end('secret response');
      });
      return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    };

    const run = (method: string, url: string, body?: string) =>
      new Promise<XMLHttpRequest>((resolve) => {
        const x = new XMLHttpRequest();
        x.addEventListener('loadend', () => resolve(x));
        x.open(method, url);
        x.setRequestHeader('Authorization', 'Bearer xyz');
        x.send(body ?? null);
      });

    it('records method, sanitized URL and status with a real jsdom XHR; the page still gets its response', async () => {
      const base = await start();
      const events: NetworkEvent[] = [];
      uninstall = installNetworkCapture(
        window,
        (e) => events.push(e),
        () => false,
      );
      const ok = await run('get', `${base}/ok?token=abc`);
      const bad = await run('POST', `${base}/fail?token=abc`, 'payload');
      expect(ok.responseText).toBe('secret response');
      expect(bad.status).toBe(500);
      expect(events).toHaveLength(2);
      expect(events[0]).toMatchObject({
        method: 'GET',
        url: `${base}/ok`,
        status: 200,
        failed: false,
      });
      expect(events[1]).toMatchObject({
        method: 'POST',
        url: `${base}/fail`,
        status: 500,
        failed: true,
      });
      expect(JSON.stringify(events)).not.toMatch(/abc|xyz|payload|secret/);
    });

    it('records a network error as status 0', async () => {
      const base = await start();
      await new Promise<void>((resolve, reject) =>
        server!.close((err) => (err ? reject(err) : resolve())),
      );
      server = undefined;
      const events: NetworkEvent[] = [];
      uninstall = installNetworkCapture(
        window,
        (e) => events.push(e),
        () => false,
      );
      await run('GET', `${base}/gone`);
      expect(events[0]).toMatchObject({ status: 0, failed: true });
    });

    it('skips ignored URLs', async () => {
      const base = await start();
      const events: NetworkEvent[] = [];
      uninstall = installNetworkCapture(
        window,
        (e) => events.push(e),
        (u) => u.endsWith('/ok'),
      );
      await run('GET', `${base}/ok`);
      expect(events).toHaveLength(0);
    });

    it('restores open/send on uninstall and stops reporting', async () => {
      const base = await start();
      const events: NetworkEvent[] = [];
      uninstall = installNetworkCapture(
        window,
        (e) => events.push(e),
        () => false,
      );
      expect(XHR.prototype.open).not.toBe(realOpen);
      uninstall();
      expect(XHR.prototype.open).toBe(realOpen);
      expect(XHR.prototype.send).toBe(realSend);
      await run('GET', `${base}/ok`);
      expect(events).toHaveLength(0);
    });
  });
});
