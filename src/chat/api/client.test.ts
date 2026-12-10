import { create, toBinary } from '@bufbuild/protobuf';
import { base64Encode } from '@bufbuild/protobuf/wire';
import { describe, expect, it, vi } from 'vitest';
import { createChatClient } from './client';
import { errorCode } from './errors';
import { ErrorInfoSchema } from './gen/google/rpc/error_info_pb';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('chat client', () => {
  it('calls the site-keyed path without cookies and with the token', async () => {
    const fetchImpl = vi.fn(async (_url: unknown, _init?: RequestInit) => json({}));
    await createChatClient('https://h.example/', 'k 1', () => 'tok', fetchImpl).ackMessages({
      seq: 1n,
    });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toBe('https://h.example/chat/v1/k%201/heldopen.v1.ChatService/AckMessages');
    expect(init!.credentials).toBe('omit');
    expect(new Headers(init!.headers).get('Ho-Chat-Token')).toBe('tok');
  });

  it('reads the catalog code from the error detail', async () => {
    const detail = create(ErrorInfoSchema, { reason: 'CHAT_NO_AGENT', domain: 'heldopen' });
    const fetchImpl = async () =>
      json(
        {
          code: 'failed_precondition',
          details: [
            {
              type: 'google.rpc.ErrorInfo',
              value: base64Encode(toBinary(ErrorInfoSchema, detail)),
            },
          ],
        },
        400,
      );
    const error = await createChatClient('https://h.example', 'k', () => undefined, fetchImpl)
      .endChat({})
      .catch((e) => e);
    expect(errorCode(error)).toBe('CHAT_NO_AGENT');
  });
});
