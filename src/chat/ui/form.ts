import { isEmail } from '../../shared/email';
import { ChatFieldMode } from '../api/gen/heldopen/v1/chat_pb';
import { element, field } from './elements';
import type { ChatStrings } from './strings';

/** Same limit as the server's, so a long message is stopped while typing. */
export const MAX_MESSAGE_LENGTH = 4000;

export type ChatForm = {
  nameMode: ChatFieldMode;
  emailMode: ChatFieldMode;
  prefill: { name: string; email: string };
};
export type VisitorEntry = { name: string; email: string; message: string };

/**
 * The form before a chat, also used to leave a message when nobody is there:
 * one set of inputs, so what was typed survives the switch.
 */
export class VisitorForm {
  readonly root = element('form', 'form');
  private readonly name = field(document.createElement('input'), 'name');
  private readonly email = field(document.createElement('input'), 'email');
  private readonly message = field(document.createElement('textarea'), 'message');
  private readonly submit = element('button', 'submit');
  private form: ChatForm | null = null;
  private offline = false;

  constructor(
    private readonly strings: ChatStrings,
    onSubmit: (entry: VisitorEntry, offline: boolean) => void,
  ) {
    this.root.noValidate = true;
    this.name.input.autocomplete = 'name';
    this.email.input.type = 'email';
    this.email.input.autocomplete = 'email';
    this.message.input.maxLength = MAX_MESSAGE_LENGTH;
    this.submit.type = 'submit';
    this.submit.setAttribute('data-variant', 'primary');
    this.root.append(this.name.row, this.email.row, this.message.row, this.submit);
    this.root.addEventListener('submit', (event) => {
      event.preventDefault();
      const entry = this.validEntry();
      if (entry) {
        onSubmit(entry, this.offline);
      }
    });
  }

  show(form: ChatForm, offline: boolean, pending: boolean): void {
    this.form = form;
    this.offline = offline;
    const label = (text: string, mode: ChatFieldMode) =>
      mode === ChatFieldMode.REQUIRED ? text : `${text} ${this.strings.optional}`;
    this.name.row.hidden = form.nameMode === ChatFieldMode.OFF;
    this.name.setLabel(label(this.strings.name, form.nameMode));
    this.email.row.hidden = this.emailMode() === ChatFieldMode.OFF;
    this.email.setLabel(label(this.strings.email, this.emailMode()));
    this.message.setLabel(this.strings.message);
    this.name.input.value ||= form.prefill.name;
    this.email.input.value ||= form.prefill.email;
    this.submit.textContent = offline ? this.strings.leaveMessage : this.strings.start;
    this.submit.disabled = pending;
  }

  focus(): void {
    const first = [this.name, this.email, this.message].find(
      ({ row, input }) => !row.hidden && !input.value,
    );
    (first ?? this.message).input.focus();
  }

  clearMessage(): void {
    this.message.input.value = '';
  }

  /** An answer by email is the point of leaving a message. */
  private emailMode(): ChatFieldMode {
    return this.offline ? ChatFieldMode.REQUIRED : this.form!.emailMode;
  }

  /** The trimmed values, or null after marking each field that needs work. */
  private validEntry(): VisitorEntry | null {
    const value = ({ row, input }: { row: HTMLElement; input: { value: string } }) =>
      row.hidden ? '' : input.value.trim();
    const entry = {
      name: value(this.name),
      email: value(this.email),
      message: value(this.message),
    };
    const required = (mode: ChatFieldMode, text: string) =>
      mode === ChatFieldMode.REQUIRED && !text;
    const badEmail = entry.email ? !isEmail(entry.email) : required(this.emailMode(), '');
    const errors = [
      [this.name, required(this.form!.nameMode, entry.name) ? this.strings.nameRequired : ''],
      [this.email, badEmail ? this.strings.emailInvalid : ''],
      [this.message, entry.message ? '' : this.strings.messageRequired],
    ] as const;
    for (const [control, error] of errors) {
      control.setError(error);
    }
    const invalid = errors.find(([, error]) => error);
    invalid?.[0].input.focus();
    return invalid ? null : entry;
  }
}
