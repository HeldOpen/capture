// Builders shared by the session and controller tests.
import { create } from '@bufbuild/protobuf';
import { timestampFromDate } from '@bufbuild/protobuf/wkt';
import { ConnectError, Code } from '@connectrpc/connect';
import { ErrorInfoSchema } from '../api/gen/google/rpc/error_info_pb';
import {
  ChatAuthorKind,
  ChatMessageSchema,
  WatchResponseSchema,
} from '../api/gen/heldopen/v1/chat_pb';

export const message = (seq: number, body: string, author: 'visitor' | 'agent', clientId = '') =>
  create(ChatMessageSchema, {
    seq: BigInt(seq),
    body,
    author: author === 'agent' ? ChatAuthorKind.AGENT : ChatAuthorKind.VISITOR,
    agentFirstName: author === 'agent' ? 'Ada' : '',
    clientMessageId: clientId,
    createdAt: timestampFromDate(new Date(0)),
  });

export const frame = (event: Parameters<typeof create<typeof WatchResponseSchema>>[1]) =>
  create(WatchResponseSchema, event).event;

export const refusal = (reason: string, code = Code.FailedPrecondition) =>
  new ConnectError(reason, code, undefined, [
    { desc: ErrorInfoSchema, value: { reason, domain: 'heldopen' } },
  ]);
