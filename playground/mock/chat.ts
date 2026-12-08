/**
 * Just enough of the visitor chat API to try the panel with no account: one
 * conversation, and an "agent" who answers every message shortly after.
 */
const REPLY_AFTER_MS = 1_500;
const POLL_MS = 500;
const AGENT = 'Ada';

type Message = {
  seq: string;
  author: 'CHAT_AUTHOR_KIND_VISITOR' | 'CHAT_AUTHOR_KIND_AGENT';
  agentFirstName?: string;
  body: string;
  createdAt: string;
  clientMessageId?: string;
};

export function mockChat(): (request: Request) => Promise<Response> {
  const messages: Message[] = [];

  function add(message: Omit<Message, 'seq' | 'createdAt'>): Message {
    const stored = {
      ...message,
      seq: String(messages.length + 1),
      createdAt: new Date().toISOString(),
    };
    messages.push(stored);
    return stored;
  }

  function fromVisitor(body: string, clientMessageId: string): Message {
    const message = add({ author: 'CHAT_AUTHOR_KIND_VISITOR', body, clientMessageId });
    setTimeout(() => {
      const reply = `Thanks, I am looking at "${body}".`;
      add({ author: 'CHAT_AUTHOR_KIND_AGENT', agentFirstName: AGENT, body: reply });
    }, REPLY_AFTER_MS);
    return message;
  }

  /** The Connect streaming envelope: a flag byte, the length, then the JSON. */
  function watch(afterSeq: number, signal: AbortSignal): Response {
    let sent = afterSeq;
    let timer: ReturnType<typeof setInterval>;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const push = (event: object) => {
          const json = new TextEncoder().encode(JSON.stringify(event));
          const frame = new Uint8Array(5 + json.length);
          new DataView(frame.buffer).setUint32(1, json.length);
          frame.set(json, 5);
          controller.enqueue(frame);
        };
        const catchUp = () => {
          for (const message of messages.slice(sent)) {
            push({ message });
          }
          sent = Math.max(sent, messages.length);
        };
        push({ agentJoined: { firstName: AGENT } });
        catchUp();
        timer = setInterval(() => {
          catchUp();
          push({ heartbeat: {} });
        }, POLL_MS);
        signal.addEventListener('abort', () => {
          clearInterval(timer);
          controller.error(signal.reason);
        });
      },
      cancel: () => clearInterval(timer),
    });
    return new Response(stream, { headers: { 'content-type': 'application/connect+json' } });
  }

  return async (request) => {
    const method = request.url.split('/').at(-1);
    const bytes = new Uint8Array(await request.arrayBuffer());
    // A streaming request is enveloped too: skip its five header bytes.
    const text = new TextDecoder().decode(method === 'Watch' ? bytes.slice(5) : bytes);
    const body = JSON.parse(text || '{}');
    const json = (value: object) => Response.json(value);
    switch (method) {
      case 'GetChatConfig':
        return json({
          enabled: true,
          available: true,
          nameMode: 'CHAT_FIELD_MODE_OPTIONAL',
          emailMode: 'CHAT_FIELD_MODE_OPTIONAL',
        });
      case 'StartChat':
        messages.length = 0;
        return json({
          token: 'mock-token',
          message: fromVisitor(body.message, body.clientMessageId),
        });
      case 'SendMessage':
        return json({ message: fromVisitor(body.body, body.clientMessageId) });
      case 'Watch':
        return watch(Number(body.afterSeq ?? 0), request.signal);
      default:
        return json({});
    }
  };
}
