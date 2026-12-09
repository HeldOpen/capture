import { describe, expect, it } from 'vitest';
import { type ChatState, initialChat, reduce } from './state';
import { frame, message } from './testing';

const agentJoined = frame({ event: { case: 'agentJoined', value: { firstName: 'Ada' } } });
const received = (seq: number, body: string, author: 'visitor' | 'agent', clientId?: string) => ({
  kind: 'watch' as const,
  event: { case: 'message' as const, value: message(seq, body, author, clientId) },
});
const waiting: ChatState = { ...initialChat, view: 'waiting' };

describe('chat state', () => {
  it('drops a message it already has', () => {
    const once = reduce(waiting, received(2, 'hi', 'agent'));
    expect(reduce(once, received(2, 'hi', 'agent'))).toBe(once);
    expect(reduce(once, received(1, 'old', 'agent'))).toBe(once);
  });

  it('ignores a repeated agent join', () => {
    const joined = reduce(waiting, { kind: 'watch', event: agentJoined });
    expect(joined).toMatchObject({ view: 'live', agentName: 'Ada' });
    expect(reduce(joined, { kind: 'watch', event: agentJoined })).toBe(joined);
  });

  it('replaces the pending line with its echo', () => {
    const queued = reduce(waiting, {
      kind: 'queued',
      line: {
        clientId: 'c1',
        from: 'visitor',
        name: '',
        body: 'yo',
        at: new Date(),
        sending: true,
      },
    });
    const echoed = reduce(queued, received(1, 'yo', 'visitor', 'c1'));
    expect(echoed.lines).toHaveLength(1);
    expect(echoed.lines[0]).toMatchObject({ seq: 1n, body: 'yo' });
    expect(echoed.lines[0]!.sending).toBeUndefined();
  });

  it('keeps the cursor behind a send response, so an unseen reply is still fetched', () => {
    const sent = reduce(waiting, { kind: 'sent', message: message(3, 'mine', 'visitor', 'c1') });
    expect(sent.lastSeq).toBe(0n);
    const reply = reduce(sent, received(2, 'theirs', 'agent'));
    expect(reply.lines.map((line) => line.body)).toEqual(['theirs', 'mine']);
    expect(reduce(reply, received(3, 'mine', 'visitor', 'c1')).lines).toHaveLength(2);
  });

  it('goes live on an agent message and back from reconnecting on any frame', () => {
    const live = reduce(waiting, received(1, 'hello', 'agent'));
    expect(live.view).toBe('live');
    const lost = reduce(live, { kind: 'lost' });
    expect(lost.view).toBe('reconnecting');
    const heartbeat = frame({ event: { case: 'heartbeat', value: {} } });
    expect(reduce(lost, { kind: 'watch', event: heartbeat }).view).toBe('live');
  });

  it('shows typing until the message arrives', () => {
    const typing = frame({ event: { case: 'typing', value: { typing: true } } });
    const state = reduce(waiting, { kind: 'watch', event: typing });
    expect(state.agentTyping).toBe(true);
    expect(reduce(state, received(1, 'x', 'agent')).agentTyping).toBe(false);
  });

  it('stays ended when the stream drops afterwards', () => {
    const ended = reduce(waiting, {
      kind: 'watch',
      event: frame({ event: { case: 'ended', value: {} } }),
    });
    expect(ended.view).toBe('ended');
    expect(reduce(ended, { kind: 'lost' }).view).toBe('ended');
  });

  it('marks what never left as not sent once the chat is over', () => {
    const queued = reduce(waiting, {
      kind: 'queued',
      line: { clientId: 'c1', from: 'visitor', name: '', body: 'x', at: new Date(), sending: true },
    });
    for (const over of [
      reduce(queued, { kind: 'show', view: 'ended' }),
      reduce(queued, { kind: 'watch', event: frame({ event: { case: 'ended', value: {} } }) }),
    ]) {
      expect(over.lines[0]).toMatchObject({ sending: false, failed: true });
    }
  });

  it('removes a refused line', () => {
    const queued = reduce(waiting, {
      kind: 'queued',
      line: { clientId: 'c1', from: 'visitor', name: '', body: 'x', at: new Date() },
    });
    expect(reduce(queued, { kind: 'dropped', clientId: 'c1' }).lines).toEqual([]);
  });
});
