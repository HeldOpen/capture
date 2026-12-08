import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCaptureController, type CaptureController } from './controller';
import type { RecorderHooks } from './recorder';

const mocks = vi.hoisted(() => ({
  startRecorder: vi.fn(),
  stopRecorder: vi.fn(),
  gzipJson: vi.fn(),
  captureScreenshot: vi.fn(),
  submitCapture: vi.fn(),
}));

vi.mock('./recorder', () => ({ startRecorder: mocks.startRecorder }));
vi.mock('./screenshot', () => ({ captureScreenshot: mocks.captureScreenshot }));
vi.mock('../shared/report', async (original) => ({
  ...(await original<typeof import('../shared/report')>()),
  submitCapture: mocks.submitCapture,
}));
vi.mock('../shared/transport', async (original) => ({
  ...(await original<typeof import('../shared/transport')>()),
  gzipJson: mocks.gzipJson,
}));

let controller: CaptureController;
let recorderHooks: RecorderHooks;
const onStatus = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  mocks.startRecorder.mockImplementation((hooks: RecorderHooks) => {
    recorderHooks = hooks;
    return { snapshot: vi.fn(), stop: mocks.stopRecorder, replaying: true };
  });
  mocks.gzipJson.mockResolvedValue(new Blob(['replay']));
  mocks.captureScreenshot.mockResolvedValue(null);
  mocks.submitCapture.mockResolvedValue({ ok: true, captureId: 'capture' });
  controller = createCaptureController({
    baseUrl: 'https://help.example.com',
    siteKey: 'hoc_abc',
    position: 'bottom-left',
    bottomOffset: 16,
    user: { email: 'ada@example.com' },
    options: {},
    hostContext: () => ({}),
    onStatus,
    onClose: vi.fn(),
  });
});

afterEach(() => {
  controller.destroy();
  vi.restoreAllMocks();
});

describe('capture controller lifetime', () => {
  it.each(['replay', 'screenshot'] as const)(
    'does not upload when destroyed during %s preparation',
    async (attachment) => {
      let finish!: (blob: Blob) => void;
      const pending = new Promise<Blob>((resolve) => {
        finish = resolve;
      });
      const preparation = attachment === 'replay' ? mocks.gzipJson : mocks.captureScreenshot;
      preparation.mockReturnValueOnce(pending);
      await controller.resume();
      recorderHooks.onEvent({ type: 2, timestamp: 1000, data: 'private replay' }, true);
      controller.open();
      const root = document.querySelector('[data-ho-capture-root]')!.shadowRoot!;
      (root.querySelector('[data-role=note]') as HTMLTextAreaElement).value = 'private note';
      (root.querySelector('[data-role=submit]') as HTMLElement).click();
      expect(preparation).toHaveBeenCalledOnce();
      expect(onStatus).toHaveBeenLastCalledWith('submitting');

      controller.destroy();
      finish(new Blob(['private attachment']));
      await pending;
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mocks.submitCapture).not.toHaveBeenCalled();
      expect(document.querySelector('[data-ho-capture-root]')).toBeNull();
      expect(onStatus).toHaveBeenLastCalledWith('submitting');
      await controller.resume();
      expect(mocks.startRecorder).toHaveBeenCalledOnce();
    },
  );

  it('stops a started recorder when its own UI fails to build', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(Element.prototype, 'attachShadow').mockImplementationOnce(() => {
      throw new Error('no shadow DOM');
    });

    await controller.resume();

    expect(mocks.startRecorder).toHaveBeenCalledOnce();
    expect(mocks.stopRecorder).toHaveBeenCalledOnce();
    expect(document.querySelector('[data-ho-capture-root]')).toBeNull();
    expect(onStatus).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledOnce();
  });
});
