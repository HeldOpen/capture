# Held Open Capture Widget

Feedback capture and page annotations for [Held Open](https://heldopen.com).
Install one widget and enable capture, annotation, or both. The core is
framework-independent; a React adapter and an embeddable script are included.

This widget is the client for a Held Open server; it does nothing on its own.
By default it talks to the hosted service at **https://app.heldopen.com**,
where mailbox owners create capture sites and configure their allowed origins.
Annotation must also be enabled on the capture site. Held Open is not
available for self-hosting. Set `baseUrl` only if your account uses a vanity
URL.

## Install

```sh
pnpm add @heldopen/capture
# or
npm install @heldopen/capture
```

## JavaScript

```ts
import { init, identify, open, setContext, destroy } from '@heldopen/capture';

init({
  siteKey: 'hoc_YOUR_SITE_KEY',
  features: ['capture', 'annotation'],
  position: 'bottom-right',
});
identify({ email: 'ada@example.com', name: 'Ada' });
setContext({ appVersion: '1.2.3' });

// Optional: open from your own controls instead of the widget launcher.
open('capture');
open('annotation');

// On logout, stop the widget and discard this person's data.
destroy();
```

Initialization alone does not display the widget or start recording. Call
`identify()` only for users your application permits to use it.
`identify(null)` clears the current person's data while keeping configuration;
`destroy()` clears both configuration and identity.

Choose the features you need:

```ts
init({ siteKey: 'hoc_YOUR_SITE_KEY', features: ['capture'] });
init({ siteKey: 'hoc_YOUR_SITE_KEY', features: ['annotation'] });
init({ siteKey: 'hoc_YOUR_SITE_KEY', features: ['capture', 'annotation'] });
init({ siteKey: 'hoc_YOUR_SITE_KEY', features: ['chat'] });
```

See [Live chat](#live-chat) for the chat feature.

Annotation-only installations load no capture recorder and collect no replay,
console log, or network diagnostics. With both features, one launcher selects
the active mode. Switching preserves drafts and shows one feature at a time.
Annotations never attach a session replay.

## React

```tsx
import { WidgetProvider, useWidget } from '@heldopen/capture/react';

function FeedbackButtons() {
  const { open, status } = useWidget();
  return (
    <>
      <button onClick={() => open('capture')}>Report a problem</button>
      <button onClick={() => open('annotation')}>Annotate this page</button>
      <span aria-live="polite">{status === 'submitting' ? 'Sending…' : ''}</span>
    </>
  );
}

export function App({ user }: { user: { email: string; name?: string } | null }) {
  return (
    <WidgetProvider
      siteKey="hoc_YOUR_SITE_KEY"
      features={['capture', 'annotation']}
      user={user}
      launcher={false}
      context={{ appVersion: '1.2.3' }}
    >
      <FeedbackButtons />
    </WidgetProvider>
  );
}
```

Pass `user={null}` to disable the widget. One provider owns the page-wide
widget; it shuts down on unmount. `WidgetProvider` accepts the same options
as `init()`, plus `user`, `context`, and `children`. `useWidget()` exposes
`mode`, `status`, `open(mode?)`, and `close()`.

## Script embed

Use this optional queue stub when calling the API before the async script
loads:

```html
<script>
  (function (w) {
    if (w.HeldOpenCapture) return;
    var q = [];
    var api = { q: q };
    ['identify', 'setContext', 'open', 'close', 'destroy'].forEach(function (name) {
      api[name] = function () {
        q.push([name, arguments]);
      };
    });
    w.HeldOpenCapture = api;
  })(window);
</script>
<script
  src="https://app.heldopen.com/capture.js"
  data-site="hoc_YOUR_SITE_KEY"
  data-features="capture,annotation"
  data-position="bottom-right"
  async
></script>
<script>
  HeldOpenCapture.identify({ email: 'ada@example.com', name: 'Ada' });
  HeldOpenCapture.setContext({ appVersion: '1.2.3' });
</script>
```

The loader fetches feature code after identification, or at once with `chat`. For annotation-only,
use `data-features="annotation"`; for capture-only, omit `data-features` or
set it to `capture`. Use `data-mode="annotation"` to start in annotation mode,
and `data-launcher="false"` to use your own controls.

Additional script options map to the same configuration as JavaScript:

| Attribute                                          | JavaScript option          |
| -------------------------------------------------- | -------------------------- |
| `data-capture-close-on-submit="true"`              | `capture.closeOnSubmit`    |
| `data-annotation-hotkey="Ctrl+Alt+K"` or `"false"` | `annotation.hotkey`        |
| `data-annotation-keep-hash="true"`                 | `annotation.keepHashRoute` |
| `data-annotation-warn-on-leave="false"`            | `annotation.warnOnLeave`   |

If you serve `capture.js` yourself instead of from Held Open, tell it where
both things live:

- `data-base-url="https://app.heldopen.com"`: the Held Open origin that
  receives reports. Default: the script's origin.
- `data-assets-url="https://example.com/widget"`: the folder that contains
  `assets/` from `dist-script/`. Default: `<script origin>/capture`. On another
  origin than the page, it must send CORS headers.

Both must be absolute http(s) URLs without credentials, query or fragment, and
`data-base-url` takes no path. An invalid or empty value stops the loader.

After the loader runs, the global exposes `identify`, `setContext`, `open`,
`close`, `destroy`, `getState`, and `subscribe`. Configuration comes from the
script attributes. Before feature code loads, `getState()` returns a stable
`{ mode: null, status: 'disabled' }` snapshot and subscriptions can already
be registered and removed. The optional stub queues mutations only; reads
and subscriptions become available when the loader runs. Mutation calls are
replayed in order after loading. `destroy()` and `identify(null)` discard
pending calls, so logging out during loading cannot restore the old person.

## Live chat

Chat is opt-in and must also be enabled for the capture site in Held Open. It
needs no `identify()`: anyone on the page can chat. Calling `identify()` fills
in the visitor's name and email; `identify(null)` or another email removes that
person's chat from the browser.

Chat alone, with its own chat bubble and no feedback UI:

```html
<script
  src="https://app.heldopen.com/capture.js"
  data-site="hoc_YOUR_SITE_KEY"
  data-features="chat"
  async
></script>
```

Feedback plus chat. "Chat" is an entry in the launcher menu; add
`data-chat-launcher="bubble"` (`chat: { launcher: 'bubble' }`) for a separate
chat button beside the feedback button. Until the visitor is identified only
chat is offered, as its own bubble.

```html
<script
  src="https://app.heldopen.com/capture.js"
  data-site="hoc_YOUR_SITE_KEY"
  data-features="capture,chat"
  data-chat-launcher="bubble"
  async
></script>
```

When nobody is available, the panel offers to leave a message, sent as an
ordinary report and answered by email.

A content security policy must permit `https://app.heldopen.com` in
`connect-src`. To survive reloads, the browser's `localStorage` keeps, under
`ho-chat:<siteKey>`: the chat's access token and id, the identified person's
email, messages not yet delivered, how far the visitor has read and, until the
chat is confirmed, the first message with the name, email and page URL sent
with it. The transcript is not stored. It is cleared when the chat ends or on
`identify(null)`. Call that when someone logs out, also if logging out reloads
the page (in React, change `user` to `null` without unmounting the provider);
otherwise the data stays in the browser, though nobody else is shown it.

## Launcher and theming

The launcher is the Held Open ring. At rest the ring is open. Hovering or
focusing it widens the gap, pressing it closes the ring, and it stays closed
while the widget is open. The ring's left edge never moves: the gap opens and
closes from its right edge. With one feature enabled a click opens that feature;
with more, a click opens a small menu to choose. With `prefers-reduced-motion`
the ring does not animate.

To put the launcher inside your own page, for example in a nav bar or footer,
give it a container instead of letting it float in the corner:

```ts
init({ siteKey: 'hoc_YOUR_SITE_KEY', launcherContainer: '#feedback' });
// or an element: launcherContainer: document.querySelector('nav')
```

The script embed takes `data-launcher-container="#feedback"`, and the React
provider takes `launcherContainer="#feedback"` (a selector, not an element).
The launcher then sits inline as a "Leave feedback" button (the ring plus a
label, sized by `--ho-launcher-size`, default 40px; style the `label` part to
change the text's look). Its
menu opens toward whichever side of the screen has room, and report and
annotation panels still appear in the `position` corner. If the selector matches
nothing, the widget warns in the console and shows the floating launcher.

The widget follows your visitor's light or dark preference. To restyle it, set
custom properties on `:root` or any ancestor of the page:

```css
:root {
  --ho-accent: #0a6c5a; /* primary buttons, pins, selected states */
  --ho-ring-start: #0a6c5a; /* launcher ring gradient */
  --ho-ring-end: #123;
  --ho-ring-in: 0.2s; /* widen on hover/focus */
  --ho-ring-out: 0.3s; /* release */
  --ho-ring-press: 0.15s; /* close on press */
}
```

Also available: `--ho-bg`, `--ho-surface`, `--ho-fg`, `--ho-muted`, `--ho-line`,
`--ho-accent-fg`, `--ho-accent-hover`, `--ho-accent-hover-fg`, `--ho-focus`, `--ho-danger`, `--ho-success`, `--ho-radius`,
`--ho-shadow`, `--ho-font`, `--ho-launcher-size`, and `--ho-ring-in-ease`, `--ho-ring-out-ease`,
`--ho-ring-press-ease`. For anything beyond that, style the exposed shadow parts,
for example `[data-ho-widget-root]::part(ring) { ... }`. Parts: `launcher`, `ring`, `label` (embedded only),
`menu`, `menu-item`, `panel`, `toolbar`, `chat-launcher`, `chat-icon`. To use your own trigger instead, pass
`launcher: false` and call `open()`.

## Configuration

| Option                     | Purpose                                                                     | Default                                  |
| -------------------------- | --------------------------------------------------------------------------- | ---------------------------------------- |
| `siteKey`                  | Public capture-site key                                                     | Required                                 |
| `baseUrl`                  | Held Open origin; set only for a vanity URL (or local development)          | `https://app.heldopen.com`               |
| `features`                 | Enabled modes: any of `capture`, `annotation`, `chat`                       | `['capture']`                            |
| `initialMode`              | Initially selected mode; must be enabled                                    | Capture, else annotation, else chat      |
| `position`                 | `bottom-left` or `bottom-right`                                             | `bottom-left`                            |
| `launcher`                 | Show the shared floating launcher                                           | `true`                                   |
| `launcherContainer`        | Selector or element to render the launcher inline instead of floating       | none (floating)                          |
| `capture.closeOnSubmit`    | Close the report panel after validation, reporting its result through state | `false`                                  |
| `annotation.hotkey`        | Toggle annotation mode; `false` disables it                                 | `Alt+Shift+A`                            |
| `annotation.keepHashRoute` | Retain a hash-router route in pin URLs                                      | `false`                                  |
| `annotation.warnOnLeave`   | Warn before leaving with unsent pins                                        | `true`                                   |
| `chat.launcher`            | `menu` or `bubble`: where chat sits beside the other features               | `menu`                                   |

An empty feature list is invalid. Neither a shortcut nor a URL parameter
can enable a feature that was not configured.

`open(mode?)` opens an enabled mode. `close()` closes the active UI while
keeping the widget configured. `getState()` returns `{ mode, status }`;
`subscribe(listener)` observes changes and returns an unsubscribe function.

Status is `disabled`, `idle`, `recording`, or `submitting`. A capture with
`closeOnSubmit` also exposes `sent` or `failed` briefly before returning to
`idle`. `mode` is `null` while disabled and otherwise names the selected mode.

## Privacy and trust

Capture keeps a rolling replay in memory. Reports upload when the reporter
sends them; loading widget assets still makes requests to Held Open.

- Replay input values are masked. Screenshots blank text-like inputs,
  textareas, selects, and editable text. Other controls can reveal state or
  filenames.
- Add `data-ho-block` to exclude a sensitive element and its descendants from
  replay, screenshots, and annotation selection. Use `data-ho-mask` to mask
  text while keeping layout.
- Rich-text and `contenteditable` content is not covered by the replay's
  native-input masking. Block its container explicitly. Mark portaled dialogs
  and menus themselves, since they may render outside a blocked parent.
- Network diagnostics omit request/response bodies and headers, query strings,
  fragments, and URL credentials. Capture report page URLs are included in full.
- Console output, user identity, and custom context can contain sensitive data;
  DOM masking does not redact them.
- Feature selection controls UI and loaded code. The site key is public, and
  reporter identity is host-supplied rather than independently verified.
  Origin checks do not authenticate reporters.

JSX helpers are exported from both package entries:

```tsx
import { blockProps, maskProps } from '@heldopen/capture';

<section {...blockProps}>Sensitive account details</section>
<span {...maskProps}>Customer name</span>
```

For a content security policy, permit `https://app.heldopen.com` in
`script-src` and `connect-src`. Widget styles are inserted into shadow roots;
the host's style policy must allow them. Screenshot rendering can also need
`data:` and `blob:` image sources, depending on the host page.

## Development

Use Node 22 or a compatible newer version and the pnpm version in
`package.json`.

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm build
pnpm check:size
```

### Playground

```sh
pnpm dev
```

Open **http://127.0.0.1:5173** for a small fake dashboard with the widget
embedded and an inspector sidebar. By default reports go to a local mock
endpoint inside the dev server, so no Held Open account is needed.

- **Inspector tab:** widget state, replay buffer and log counts, and every
  upload the mock received, with its parsed payload. Controls change the enabled
  features, reporter identity and host context, and make the mock answer slowly
  or with 429/500 to exercise retries.
- **Data flow tab:** what a report sends, what stays in the browser, and what is
  redacted, updated live.
- **Redaction layer:** a labelled overlay on the page showing what replays and
  screenshots hide: blocked areas (`data-ho-block`, hatched red), password
  fields (purple), other form fields (dashed amber) and text under
  `data-ho-mask` (dotted amber). Toggle it in the Inspector tab.
- **Launcher:** switch between the floating launcher and one embedded in the
  dashboard sidebar.

To send to Held Open instead, switch "Send reports to" to the real backend and
enter a site key, or start with `VITE_CAPTURE_SITE_KEY=hoc_YOUR_SITE_KEY pnpm dev`.
Allow `http://127.0.0.1:5173` in that capture site's origins first.
`pnpm build:playground` builds a static copy into `dist-playground/` without
changing the library or hosted script outputs; the mock and upload log need the
dev server, so the static copy reports them as unavailable.

`pnpm check` runs typechecking, the repository-wide formatting/readability check,
and unit tests. Complexity warnings require a separate readability review;
see [AGENTS.md](AGENTS.md) for the review criteria.

- `src/core.ts` coordinates identity, lifecycle, and mode changes.
- `src/options.ts` validates input and applies configuration defaults.
- `src/types.ts` defines the public widget contract.
- `src/capture/` owns reports, recording, and capture UI.
- `src/annotation/` owns pins, reviews, and annotation UI.
- `src/chat/` owns live chat.
- `src/shared/` holds privacy utilities, transport, diagnostics, and shared UI.
- `src/adapters/react/` connects the widget to React.

Feature code depends on shared code; adapters depend on the public widget.
Tests are colocated with the code they exercise. Styles are authored in CSS
files and imported with `?inline` for injection into shadow roots.

The published package also carries the script build (`dist-script/`), which the
Held Open server serves as `/capture.js`.

`pnpm build` produces the ESM library in `dist/` and the hosted script build
in `dist-script/`. The latter contains `capture.js` and hashed JavaScript
chunks under `assets/`; deploy both together. Styles stay inside JavaScript,
and the core entry stays React-free and safe to import during SSR.

## License

[MIT](LICENSE).
