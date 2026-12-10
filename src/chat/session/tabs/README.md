# Tabs

The tabs of a site share one stored chat and one server session. This keeps them
from working against each other:

- `lock.ts`: one tab at a time asks for the chat's token.
- `stream-turn.ts`: which tabs may hold a stream.
- `in-use.ts`: which tabs have a visitor at them, so the others report no presence.

Logout reaches other tabs through `forgottenKey` in `../storage.ts`.
