import { type Client, createClient, type Interceptor } from '@connectrpc/connect';
import { createConnectTransport } from '@connectrpc/connect-web';
import { ChatService } from './gen/heldopen/v1/chat_pb';

export type ChatClient = Client<typeof ChatService>;

/** `token` is read per call: it changes when a chat starts, restarts or moves to another tab. */
export function createChatClient(
  baseUrl: string,
  siteKey: string,
  token: () => string | undefined,
  fetchImpl: typeof fetch = fetch,
): ChatClient {
  const withToken: Interceptor = (next) => (request) => {
    const value = token();
    if (value) {
      request.header.set('Ho-Chat-Token', value);
    }
    return next(request);
  };
  return createClient(
    ChatService,
    createConnectTransport({
      baseUrl: `${baseUrl.replace(/\/+$/, '')}/chat/v1/${encodeURIComponent(siteKey)}`,
      interceptors: [withToken],
      // The endpoint is keyed, not session-authenticated: never send the host app's cookies.
      fetch: (input, init) => fetchImpl(input, { ...init, credentials: 'omit' }),
    }),
  );
}
