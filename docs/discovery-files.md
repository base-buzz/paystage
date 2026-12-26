# The four discovery files our hosts assert, and the six the probe measures (#951, #957, #1247)

There is no single file in the tree that enumerates "the discovery files"; the names appear one per
route header. This page records the four files #951 asserts on our two hosts, the six files the
discovery probe measures across the top sellers, where each name comes from, and the two hosts that
must answer the four. The check is [`scripts/check-agent-discovery.mjs`](../scripts/check-agent-discovery.mjs);
the fixture that proves it can fail is
[`scripts/check-agent-discovery.test.mjs`](../scripts/check-agent-discovery.test.mjs).

## The four

| File | The source that names it |
| --- | --- |
| `/.well-known/paystage.json` | `apps/console/src/lib/agent-manifest.ts:2` — "Single source of truth for the machine-readable surface". The console serves it through a middleware rewrite; the API host serves a derived copy whose tool list is `TOOL_NAMES`. |
| `/.well-known/x402` | `apps/hosted/src/x402-discovery.ts` — the compatibility discovery document; `buildX402Discovery` assembles it from `apps/hosted/src/generated/x402-sellers.generated.json`, and both hosts call that one builder (#957). |
| `/.well-known/mcp.json` | `apps/hosted/src/routes/well-known-mcp.ts:2` — "the server card an MCP-native crawler looks for first". |
| `/.well-known/agent-registration.json` | `apps/hosted/src/routes/well-known.ts:51` — "the three files an agent looks for"; published for standards-completeness, not as a discovery channel (#611). |

**Not in the set, named so nothing is dropped silently:**

- `/.well-known/paystage-receipt-key.json` — a JWKS. Its route header says it is published "so any
  caller can verify a receipt": verification material, not discovery.
- `/.well-known/security.txt` — a security-contact convention.

`grep -rn "discovery file" docs/ apps/ scripts/` finds no list that fixes four; the set above is the
one those headers support. If the intended set was different, the table in the checker is the one
place to change it.

## The six the probe measures (#1247)

R363 found that R344's probe and this page asserted different sets: R344 measured `llms.txt`,
`sitemap.xml`, `/.well-known/x402` and `/openapi.json` on the top 20 host listings, while this page asserts
the four on our own hosts. The discovery probe (`bin/discovery-probe.mjs`) now covers all six
crawler-facing files on the top sellers and records `{file, status, real, clientFamily}` per host in a
dated `docs/state/discovery-probe-YYYY-MM-DD.json`.

| File | Client family that reads it first | What it gives |
| --- | --- | --- |
| `llms.txt` | LLM-agent crawlers | prose guidance and a question-to-call map |
| `sitemap.xml` | search / site crawlers | pages, not endpoints |
| `/.well-known/x402` | x402-native indexers | the protocol-native resource and price manifest |
| `/openapi.json` | OpenAPI tooling / API agents | operations and schemas, not the x402 prices |
| `/.well-known/mcp.json` | MCP-native crawlers | the server card: name and transports |
| `/.well-known/agent-registration.json` | agent registries / standards completeness | operator identity; published for completeness (#611) |

**Set note (#1247):** this page asserts the four files our two hosts declare, while the probe covers six — the same MCP card, `/.well-known/x402` and `/.well-known/agent-registration.json` plus the three general crawler files `llms.txt`, `sitemap.xml` and `/openapi.json` — because `llms.txt`, `sitemap.xml` and `/openapi.json` are general crawler conventions rather than PayStage-only declarations, and `/.well-known/paystage.json` is ours alone so it is not probed on other sellers.

**The payment client reads the 402, not a discovery file.** `@x402/fetch` fetches no discovery file
(a grep of its `dist` finds no `well-known`, `llms.txt` or `openapi`): it calls the resource URL and
reads the 402 challenge, which carries scheme, network, asset, amount and `payTo`. The files above
are for crawlers and agents still choosing a seller, and no single one of them is universal.

## The two hosts

- **MCP host — `api.paystage.xyz`.** Route in `apps/hosted/wrangler.toml`; `apps/hosted/src/app.ts`
  mounts `app.all("/mcp", …)`, which is the canonical MCP endpoint (`llms.txt`: "MCP endpoint
  (canonical)").
- **Paid endpoint host — `paystage.xyz`.** `apps/console/src/app/api/hosted/[slug]/route.ts:16` is
  labelled "the paid endpoint": it builds the x402 `402` and settles it. The console Worker is the
  host that serves it.

## The assertions

Eight, one per file per host, each named `<host> <path>` so a failure says which file and which
surface. Source mode (`node scripts/check-agent-discovery.mjs`, wired into `ci-local`) proves the
declaration, the JSON response and the body shape in the tree. `--live` fetches the two hosts and
asserts `200`, `application/json` and the same shape; it is red until the change is deployed.

The manifest copies are additionally asserted to name exactly the tools the server registers
(`TOOL_NAMES`), so two manifests cannot advertise different tool sets.

## One x402 document, two hosts (#957)

The shape assertion above was green while `paystage.xyz/.well-known/x402` still answered a
hand-written three-resource copy and `api.paystage.xyz` answered six resources plus the derived seller
list. Shape is not parity, so there is a ninth line:

- **source mode** — `paystage.xyz + api.paystage.xyz /.well-known/x402 one source` follows the imports:
  both `apps/hosted/src/routes/well-known.ts` and `apps/console/src/app/x402/discovery/route.ts` must
  call `buildX402Discovery` from `apps/hosted/src/x402-discovery.ts`, and that builder must import
  `apps/hosted/src/generated/x402-sellers.generated.json`. An apex route that carries its own
  `https://api.paystage.xyz/...` list is red;
- **live mode** — `paystage.xyz + api.paystage.xyz /.well-known/x402 one document` compares the two
  bodies already fetched by the eight assertions: `version`, `resources`, `instructions`,
  `sellersSchema`, `generatedAt`, `count`, `cap` and `sellers` must match. `ownershipProofs` is
  host-local (the API host adds its `PAYSTAGE_PAY_TO` binding) and is the only allowed difference.

Tests: `apps/console/tests/apex-x402-parity.test.ts` asserts equal `generatedAt`, equal `count`, the
same seller hosts and the whole seller array against the committed document, and equality with the
hosted builder apart from `ownershipProofs`; `apps/hosted/tests/well-known-x402.test.ts` asserts the
API route is the shared builder's output.

## The MCP card: one canonical URL, one read (#1857)

`api.paystage.xyz/.well-known/mcp.json` used to answer a `308` to
`/.well-known/mcp/v<version>.json`. R809 measured the cost: 251 card reads on that host in seven
days meant 251 extra requests, and a client that does not follow a redirect got no card at all.

The canonical path now answers the card at `200`. The versioned URL stays as the pinned address (its
bytes never change for a version, so it keeps the one-year immutable cache), and
[`scripts/check-agent-discovery.mjs`](../scripts/check-agent-discovery.mjs) counts it as the same
card: `isMcpCardPath` matches both, and `countCardReads` scores a followed redirect as **one** card
read, not zero and not two. The fixture that proves it is
[`scripts/fixtures/discovery/card-read-redirect.json`](../scripts/fixtures/discovery/card-read-redirect.json),
replayed by `scripts/check-agent-discovery.test.mjs`.

`paystage.xyz/mcp` is the other half: it answered `200` HTML (the manifest page), so a discovery
client that found the endpoint convention on the apex was handed a page instead of JSON-RPC. The
manifest page moved to `/mcp-manifest`, and the middleware permanently redirects `/mcp` on
`paystage.xyz` and `www.paystage.xyz` to `https://api.paystage.xyz/mcp`. `402board.com/mcp` keeps its
own page: it is a published list of MCP endpoints, not a claim to be one.
