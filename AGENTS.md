# Working on the capture widget

## Readability is an acceptance criterion

Correct behavior and readable code are both required. Passing tests alone does
not complete a change.

- Prefer explicit domain types for configuration, public contracts and state.
  Use type utilities when they make the contract easier to understand.
- Give mutable state one owner. A session owns its controllers, listeners and
  pending work. Explain the invariant behind any lifecycle flag or counter.
- Keep the normal path visible. A reader must be able to follow
  `init → identify → open → close → destroy` without reconstructing it from
  unrelated callbacks.
- Add an abstraction only for a concrete requirement or repeated behavior.
  Moving difficult code behind a helper is not sufficient simplification.
- Use ordinary names and direct control flow. Comments explain constraints
  and invariants; they do not compensate for obscure code.
- Test observable guarantees, including identity isolation and async cleanup.
  Avoid tests that repeat constants, object literals or the implementation.
- Keep browser code React-free and safe to import during SSR. Author static
  styles in CSS files and inject them into shadow roots.

## Checks

```sh
CI=true pnpm install --frozen-lockfile
pnpm check
pnpm build
pnpm check:size
pnpm build:playground
```

`pnpm check` runs typechecking, the readability check and unit tests.
`pnpm check:readability` checks all supported source, test, style, example and
configuration files in the repository. Build outputs and dependencies are
excluded through `.gitignore`. Documentation and unsupported file formats
still require readability review.
TypeScript checks unused imports, variables and parameters across the project.
Complexity warnings are review prompts, not readability scores or automatic
permission to split a function.

## Required readability review

Before completion, obtain a separate review of the changed code. The reviewer
must check the normal path, state ownership, async cancellation and cleanup,
as well as any complexity warnings. Report concrete findings and resolve them
before claiming completion. A reviewer may reject code even when tests pass.
Do not enforce arbitrary function-length limits or add layers to satisfy a metric.

## Ownership

- `src/core.ts`: public lifecycle and session coordination.
- `src/options.ts`: input validation and resolved configuration.
- `src/types.ts`: public widget types.
- `src/capture/`, `src/annotation/` and `src/chat/`: feature behavior and UI.
- `proto/`: vendored visitor chat contract; `pnpm gen` regenerates `src/chat/api/gen/`.
- `src/shared/`: functionality genuinely used across features.
- `src/adapters/`: framework integrations, which depend on the public widget.
- `src/debug-probe.ts`: internal inspection seam for the playground; not public API, counts and sizes only.
- `playground/`: dev-only dashboard, inspector and mock ingest. Never imported by `src/` or shipped in the package.

Tests remain colocated. Held Open is hosted at `https://app.heldopen.com`;
explicit origin overrides support local development.
