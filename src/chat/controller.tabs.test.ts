import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatStorage, newChat } from './session/storage';
import { stubTabLocks } from './session/tabs/testing';
import { frame, message } from './session/testing';
import {
  $,
  api,
  controller,
  heartbeat,
  open,
  push,
  received,
  recreate,
  settle,
  startFromForm,
  store,
  streamSignal,
  tokenInUse,
  useController,
} from './testing';

useController();

describe('another tab', () => {
  const running = async () => {
    await open();
    await startFromForm();
    push(heartbeat());
    await settle();
  };
  const replaceChat = () => store().write({ ...newChat(), token: 'second' });

  it('is not written to or cleared by a tab left on the old chat', async () => {
    await running();
    replaceChat();
    push(frame({ event: { case: 'ended', value: {} } }));
    await settle();
    expect(store().read()?.token).toBe('second');
  });

  it('is joined, keeping the draft, when the old tab sends', async () => {
    await running();
    replaceChat();
    $<HTMLTextAreaElement>('composer').value = 'still there?';
    $('send').click();
    await settle();
    expect(api.sendMessage).not.toHaveBeenCalled();
    expect($<HTMLTextAreaElement>('composer').value).toBe('still there?');
    expect($('log').textContent).not.toContain('help');
    expect(api.watch).toHaveBeenCalledTimes(2);
  });

  it('is joined instead of overwritten by “Start new chat” or a stale form', async () => {
    await open();
    replaceChat();
    api.sendMessage.mockImplementation(async ({ clientMessageId, body }) => ({
      message: message(2, body, 'visitor', clientMessageId),
    }));
    await startFromForm('my text');
    expect(api.startChat).not.toHaveBeenCalled();
    expect(api.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ body: 'my text' }));
  });

  it('does not lend its token to the old tab', async () => {
    await running();
    replaceChat();
    expect(tokenInUse()).toBeUndefined();
  });

  it('survives “End chat” in the old tab', async () => {
    await running();
    replaceChat();
    $('end').click();
    await settle();
    expect(api.endChat).not.toHaveBeenCalled();
    expect(store().read()?.token).toBe('second');
  });
});

describe('the streams the server allows per chat', () => {
  let visibility: DocumentVisibilityState;
  const show = async (state: DocumentVisibilityState) => {
    visibility = state;
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
  };
  beforeEach(async () => {
    stubTabLocks();
    visibility = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    store().write({ ...newChat(), token: 't' });
    controller.resume();
    await settle();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('stays with the only tab when it is hidden', async () => {
    await show('hidden');
    expect(api.watch).toHaveBeenCalledOnce();
    expect(streamSignal.aborted).toBe(false);
  });

  it('is given up by a hidden tab while another hidden tab has one', async () => {
    let leave = () => {};
    void navigator.locks.request('ho-chat:site:background-stream', () => {
      return new Promise<void>((resolve) => (leave = resolve));
    });
    await settle();
    await show('hidden');
    expect(streamSignal.aborted).toBe(true);
    await show('visible');
    expect(api.watch).toHaveBeenCalledTimes(2);
    expect(streamSignal.aborted).toBe(false);
    await show('hidden');
    leave();
    await settle();
    expect(api.watch).toHaveBeenCalledTimes(3);
    expect(streamSignal.aborted).toBe(false);
  });
});

describe('a logout in another tab', () => {
  const logOutElsewhere = async () => {
    window.dispatchEvent(new StorageEvent('storage', { key: 'ho-chat:site:forgotten' }));
    await settle();
  };

  it('takes the transcript and what was typed off this page', async () => {
    recreate({ email: 'a@b.co' });
    chatStorage('site', () => 'a@b.co').write({ ...newChat(), token: 't' });
    await open();
    push(received(1, 'private', 'agent'));
    await settle();
    $<HTMLTextAreaElement>('composer').value = 'half typed';
    await logOutElsewhere();
    expect($('log').textContent).toBe('');
    expect($<HTMLTextAreaElement>('composer').value).toBe('');
    expect(streamSignal.aborted).toBe(true);
    $('new-chat').click();
    await settle();
    expect($<HTMLInputElement>('email-field').value).toBe('');
  });

  it('is not heard once destroyed', async () => {
    const removed = vi.spyOn(window, 'removeEventListener');
    controller.destroy();
    expect(removed).toHaveBeenCalledWith('storage', expect.any(Function));
    removed.mockRestore();
  });
});
