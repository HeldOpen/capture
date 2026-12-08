import { ConnectError } from '@connectrpc/connect';
import { ErrorInfoSchema } from './gen/google/rpc/error_info_pb';

/** The site or workspace switched chat off, which ends running chats. */
export const SWITCHED_OFF = ['CHAT_FLAG_OFF', 'CHAT_SITE_DISABLED'];

/** Refusals that the same request may get past later. */
const TRANSIENT = ['CHAT_RATE_LIMITED', 'CHAT_UNAVAILABLE'];

/** No code means the server was never reached. */
export const isTransient = (code: string | undefined): boolean =>
  !code || TRANSIENT.includes(code);

/** The server's catalog code, e.g. "CHAT_NO_AGENT". */
export function errorCode(error: unknown): string | undefined {
  return ConnectError.from(error)
    .findDetails(ErrorInfoSchema)
    .find((detail) => detail.domain === 'heldopen')?.reason;
}
