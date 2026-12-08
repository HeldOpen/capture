import { ConnectError } from '@connectrpc/connect';
import { ErrorInfoSchema } from './gen/google/rpc/error_info_pb';

/** The server's catalog code, e.g. "CHAT_NO_AGENT". */
export function errorCode(error: unknown): string | undefined {
  return ConnectError.from(error)
    .findDetails(ErrorInfoSchema)
    .find((detail) => detail.domain === 'heldopen')?.reason;
}
