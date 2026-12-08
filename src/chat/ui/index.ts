import { BLOCK_ATTR, ROOT_ATTR } from '../../shared/attrs';
import { isEmail } from '../../shared/email';
import { createWidgetHost } from '../../shared/ui/host';
import type { WidgetPosition } from '../../types';
import type { ChatState, ChatView } from '../session/state';
import { button, element, field } from './elements';
import { type ChatForm, MAX_MESSAGE_LENGTH, type VisitorEntry, VisitorForm } from './form';
import { MessageLog } from './log';
import { type ChatStrings, chatStrings, typingText } from './strings';
import css from './styles.css?inline';

export type { ChatForm, VisitorEntry };

export type ChatHandlers = {
  onStart(entry: VisitorEntry): void;
  onSend(body: string): void;
  onLeaveMessage(entry: VisitorEntry): void;
  onEmail(email: string): void;
  onEnd(): void;
  onNewChat(): void;
  onRetry(): void;
  onClose(): void;
};

export type ChatNotice = {
  busy: boolean;
  askEmail: boolean;
  /** A start or a left message is on its way. */
  pending?: boolean;
  /** The left message arrived. */
  sent?: boolean;
  error?: string;
};

const IN_CHAT: readonly ChatView[] = ['waiting', 'live', 'reconnecting'];

/**
 * The chat panel in its own shadow root. Owns DOM state, drafts and focus; the
 * controller chooses what to render.
 */
export class ChatUi {
  readonly host = createWidgetHost();
  private readonly strings: ChatStrings;
  private readonly panel = element('section', 'panel');
  private readonly log: MessageLog;
  private readonly form: VisitorForm;
  private readonly status = element('p', 'status');
  private readonly typing = element('p', 'typing');
  private readonly followup = element('form', 'followup');
  private readonly followupEmail = field(document.createElement('input'), 'followup');
  private readonly composer = element('div', 'composer-row');
  private readonly draft = element('textarea', 'composer');
  private readonly end: HTMLButtonElement;
  private readonly retry: HTMLButtonElement;
  private readonly newChat: HTMLButtonElement;
  private view: ChatView = 'loading';
  /** Where focus was before the panel opened. */
  private returnFocus: Element | null = null;

  constructor(
    private readonly options: { position: WidgetPosition; bottomOffset: number; lang: string },
    private readonly handlers: ChatHandlers,
  ) {
    this.strings = chatStrings(options.lang);
    this.log = new MessageLog(this.strings);
    this.form = new VisitorForm(this.strings, (entry, offline) =>
      offline ? handlers.onLeaveMessage(entry) : handlers.onStart(entry),
    );
    this.end = button('end', this.strings.end, () => handlers.onEnd());
    this.retry = button('retry', this.strings.retry, () => handlers.onRetry());
    this.newChat = button('new-chat', this.strings.newChat, () => handlers.onNewChat());
    this.newChat.setAttribute('data-variant', 'primary');
    this.build();
  }

  render(state: ChatState, form: ChatForm | null, notice: ChatNotice): void {
    const changed = state.view !== this.view;
    this.view = state.view;
    const inChat = IN_CHAT.includes(state.view);
    const offline = state.view === 'offline';
    const asking = (offline && !notice.sent) || state.view === 'prechat';

    this.log.show(state.lines);
    this.log.root.hidden = !inChat && state.view !== 'ended';
    this.form.root.hidden = !asking || !form;
    if (asking && form) {
      this.form.show(form, offline, notice.pending === true);
    }
    if (notice.sent) {
      this.form.clearMessage();
    }
    this.status.textContent = notice.error ?? this.statusText(state.view, notice);
    this.status.toggleAttribute('data-error', Boolean(notice.error) || state.view === 'error');
    this.typing.textContent =
      inChat && state.agentTyping
        ? typingText(this.options.lang, state.agentName || this.strings.agent)
        : '';
    this.followup.hidden = !inChat || !notice.askEmail;
    this.composer.hidden = !inChat;
    this.end.hidden = !inChat;
    this.retry.hidden = state.view !== 'error';
    this.newChat.hidden = state.view !== 'ended';
    if (changed && !this.panel.hidden) {
      this.focusView();
    }
  }

  setOpen(open: boolean): void {
    if (open === !this.panel.hidden) {
      return;
    }
    if (open) {
      this.returnFocus = document.activeElement;
      this.panel.hidden = false;
      this.focusView();
      return;
    }
    const hadFocus = this.host.shadowRoot!.activeElement !== null;
    this.panel.hidden = true;
    if (hadFocus && this.returnFocus instanceof HTMLElement && this.returnFocus.isConnected) {
      this.returnFocus.focus();
    }
    this.returnFocus = null;
  }

  setBottomOffset(px: number): void {
    this.host.style.bottom = `${px}px`;
  }

  destroy(): void {
    this.host.remove();
  }

  private build(): void {
    const { position, bottomOffset } = this.options;
    this.host.setAttribute(ROOT_ATTR, '');
    this.host.setAttribute(BLOCK_ATTR, ''); // the recorder never records a conversation
    this.host.style.cssText += `position:fixed;bottom:${bottomOffset}px;${position === 'bottom-right' ? 'right' : 'left'}:16px;z-index:2147483001;`;
    const root = this.host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = css;

    const header = document.createElement('header');
    const title = document.createElement('h2');
    title.textContent = this.strings.title;
    const close = button('close', '×', () => this.handlers.onClose());
    close.setAttribute('aria-label', this.strings.close);
    header.append(title, this.end, close);

    this.panel.setAttribute('role', 'dialog');
    this.panel.setAttribute('aria-label', this.strings.title);
    this.panel.setAttribute('part', 'panel');
    this.panel.hidden = true;
    this.status.setAttribute('role', 'status');
    this.typing.setAttribute('role', 'status');
    this.buildFollowup();
    this.buildComposer();
    this.panel.append(
      header,
      this.log.root,
      this.status,
      this.typing,
      this.followup,
      this.form.root,
      this.composer,
      this.retry,
      this.newChat,
    );
    this.panel.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        this.handlers.onClose();
      }
    });
    // Key events are retargeted to the host element, where a page's hotkeys would see them.
    for (const type of ['keydown', 'keyup', 'keypress']) {
      this.panel.addEventListener(type, (event) => event.stopPropagation());
    }
    root.append(style, this.panel);
    document.body.append(this.host);
  }

  private buildFollowup(): void {
    const { row, input } = this.followupEmail;
    this.followup.noValidate = true;
    input.type = 'email';
    input.autocomplete = 'email';
    this.followupEmail.setLabel(this.strings.askEmail);
    const save = element('button', 'followup-send', this.strings.saveEmail);
    save.type = 'submit';
    this.followup.append(row, save);
    this.followup.addEventListener('submit', (event) => {
      event.preventDefault();
      const email = input.value.trim();
      const valid = isEmail(email);
      this.followupEmail.setError(valid ? '' : this.strings.emailInvalid);
      if (valid) {
        this.handlers.onEmail(email);
      } else {
        input.focus();
      }
    });
  }

  private buildComposer(): void {
    this.draft.maxLength = MAX_MESSAGE_LENGTH;
    this.draft.rows = 2;
    this.draft.setAttribute('aria-label', this.strings.message);
    const send = button('send', this.strings.send, () => this.send());
    send.setAttribute('data-variant', 'primary');
    this.composer.append(this.draft, send);
    this.draft.addEventListener('keydown', (event) => {
      // Enter also confirms an input method's composition; 229 is how Safari reports that.
      const composing = event.isComposing || event.keyCode === 229;
      if (event.key === 'Enter' && !event.shiftKey && !composing) {
        event.preventDefault();
        this.send();
      }
    });
  }

  private send(): void {
    const body = this.draft.value.trim();
    if (body) {
      this.draft.value = '';
      this.handlers.onSend(body);
    }
  }

  private statusText(view: ChatView, notice: ChatNotice): string {
    if (view === 'offline') {
      return notice.sent ? this.strings.sent : this.strings.offline;
    }
    if (view === 'waiting') {
      return notice.busy ? this.strings.busy : this.strings.waiting;
    }
    const texts: Partial<Record<ChatView, string>> = {
      loading: this.strings.loading,
      reconnecting: this.strings.reconnecting,
      ended: this.strings.ended,
      error: this.strings.failed,
    };
    return texts[view] ?? '';
  }

  /** The control a person most likely wants in this view. */
  private focusView(): void {
    if (!this.form.root.hidden) {
      this.form.focus();
    } else if (!this.composer.hidden) {
      this.draft.focus();
    } else {
      const action = [this.retry, this.newChat].find((control) => !control.hidden);
      (action ?? this.panel.querySelector<HTMLElement>('[data-role=close]')!).focus();
    }
  }
}
