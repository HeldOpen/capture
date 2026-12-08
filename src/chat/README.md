# Chat

The visitor side of live chat, loaded only when the `chat` feature is enabled.

- `controller.ts`: lifecycle; owns the chat state and the panel, and starts chats.
- `live.ts`: a started chat; owns the stream, the outbox and their timers.
- `api/`: the Connect client and error codes. `api/gen/` is generated from
  `proto/` with `pnpm gen`; never edit either by hand.
- `session/`: chat state, the stored session, the live stream and activity reports.
  `session/tabs/` keeps the tabs of a site from working against each other.
- `testing.ts`: the controller with a scripted server, for the `controller*.test.ts`.
- `ui/`: the panel.
- `offline.ts`: "leave a message" through the capture endpoint.

## Size

`scripts/check-size.mjs` allows the chat chunk 46 KB gzipped. The Connect and
protobuf runtime with the generated contract measured 33.1 KB on its own; with
the state, panel, strings and tab coordination the whole feature measures 45.3 KB.
