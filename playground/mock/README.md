# Mock ingest

Dev-server stand-in for the Held Open capture endpoint, so the playground
runs without an account. `plugin.ts` serves `POST /mock/capture/v1/:siteKey`
(the same path `ingestUrl` builds), `parse.ts` reads the multipart upload, and
the inspector reads what arrived from `GET /mock/__log`. `POST /mock/__config`
sets latency and the response status (201, 429 or 500) to exercise retries.
Static builds have no server, so the inspector reports the mock as unavailable.
