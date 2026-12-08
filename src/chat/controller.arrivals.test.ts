import { describe, expect, it } from 'vitest';
import { frame, message } from './session/testing';
import {
  api,
  heartbeat,
  open,
  push,
  received,
  recreate,
  settle,
  startFromForm,
  useController,
  $,
} from './testing';

useController();

/** The stream's copy of the first message, under the id the form gave it. */
const echo = () => {
  const { clientMessageId } = api.startChat.mock.calls[0]![0];
  const value = message(1, 'help', 'visitor', clientMessageId);
  return frame({ event: { case: 'message', value } });
};

const popped = () =>
  [...$('log').querySelectorAll('[data-pop] [data-role=body]')].map((body) => body.textContent);

describe('which bubbles pop in', () => {
  it('those sent or received now, never the history of a reload', async () => {
    api.sendMessage.mockImplementation(async ({ clientMessageId, body }) => ({
      message: message(3, body, 'visitor', clientMessageId),
    }));
    await open();
    await startFromForm();
    expect(popped()).toEqual(['help']);
    push(heartbeat());
    push(echo());
    push(heartbeat());
    push(received(2, 'hello', 'agent'));
    await settle();
    $<HTMLTextAreaElement>('composer').value = 'more';
    $('send').click();
    await settle();
    expect(popped()).toEqual(['help', 'hello', 'more']);

    recreate();
    await open();
    push(heartbeat());
    push(echo());
    push(received(2, 'hello', 'agent'));
    push(heartbeat());
    await settle();
    expect($('log').textContent).toContain('hello');
    expect(popped()).toEqual([]);
  });
});
