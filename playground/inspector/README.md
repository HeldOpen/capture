# Inspector

The sidebar. `controls.ts` builds the settings form once; `inspector.ts`
renders state, buffer counts and the two tabs; `requests.ts` lists uploads the
mock received; `data-flow.ts` is the pure sent/local/redacted classification;
`mock-client.ts` talks to `../mock`; `settings.ts` holds the settings type and
parsing. Widget data arrives through `src/debug-probe.ts`, which reports counts
and sizes only.
