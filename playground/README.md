# Playground

A dev-only page for trying the widget without a Held Open account: a fake
dashboard with the widget embedded and an inspector sidebar. Run it with
`pnpm dev`; `pnpm build:playground` makes a static copy. It imports the widget
from `../src`, so source edits show up immediately, and nothing under `src/`
imports it.

- `main.ts`: configures the widget from the inspector's settings and feeds it probe data.
- `dashboard/`: the Taskboard page, including masked and blocked areas and buttons that cause errors.
- `inspector/`: the sidebar (controls, upload log, sent/local/redacted table).
- `mock/`: dev-server stand-in for the capture endpoint.
