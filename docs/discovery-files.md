# The discovery surface: the four our hosts assert, the six the probe measures, and what each host serves (#951, #957, #1247, #2043)

There is no single file in the tree that enumerates "the discovery files"; the names appear one per
route header. This page records the four files #951 asserts on our two hosts, the six files the
discovery probe measures across the top sellers, where each name comes from, the two hosts that must
answer the four, and what each host actually serves (#2043).

The checks are [`scripts/check-agent-discovery.mjs`](../scripts/check-agent-discovery.mjs) (the four
`.well-known` files, by declaration and by shape) and
[`scripts/check-discovery-surface.mjs`](../scripts/check-discovery-surface.mjs) (the whole seven-file
surface, host parity and the guessed paths); their negative fixtures are
[`scripts/check-agent-discovery.test.mjs`](../scripts/check-agent-discovery.test.mjs) and
[`scripts/check-discovery-surface.test.mjs`](../scripts/check-discovery-surface.test.mjs).

## The four

| File | The source that names it |
| --- | --- |
| `/.well-known/paystage.json` | `apps/console/src/lib/agent-manifest.ts:2` — "Single source of truth for the machine-readable surface". The console serves it through a middleware rewrite; the API host serves a derived copy whose tool list is `TOOL_NAMES`. |
| `/.well-known/x402` | `apps/hosted/src/x402-discovery.ts` — the compatibility discovery document; `buildX402Discovery` assembles it from `apps/hosted/src/generated/x402-sellers.generated.json`, and both hosts call that one builder (#957). |
| `/.well-known/mcp.json` | `apps/hosted/src/routes/well-known-mcp.ts:2` — "the server card an MCP-native crawler looks for first". |
| `/.well-known/agent-registration.json` | `apps/hosted/src/routes/well-known.ts:51` — "the three files an agent looks for"; published for standards-completeness, not as a discovery channel (#611). |

**Not in the four, named so nothing is dropped silently:**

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

## The API host's surface (#2043)

Measured 2026-12-26 by `node scripts/check-discovery-surface.mjs` against both hosts (sha256 of each
body, first 12 hex characters). Seven files answer `200` on both hosts; nothing in the set is missing
on either:

| Path | api.paystage.xyz | paystage.xyz | |
| --- | --- | --- | --- |
| `/.well-known/x402` | `676c7a89d78f` | `676c7a89d78f` | byte-identical |
| `/openapi.json` | `15b65c82d41e` | `15b65c82d41e` | byte-identical |
| `/.well-known/mcp.json` | `dd3acc993427` | `6b5b155e0d94` | same document, different bytes |
| `/.well-known/paystage.json` | `73bd0798f81b` | `99e97ab7cff4` | thin copy vs canonical |
| `/.well-known/agent-registration.json` | `2d3258311465` | `a8e0b9fd60a3` | `url` is the host |
| `/llms.txt` | `bb80af1096c9` | `9393cfa21fed` | per-host prose map |
| `/sitemap.xml` | `c188c6eda9d5` | `fb4487cb0590` | per-host inventory |

**The x402 and openapi documents are one document served twice.** `/.well-known/x402` is
`buildX402Discovery` on both hosts (`ownershipProofs` is the only host-local field, and it is absent
from both bodies today). `/openapi.json` is `OPENAPI_DOCUMENT` re-exported by the apex route
(`apps/console/src/app/openapi.json/route.ts`, #1149); its `servers` names `api.paystage.xyz` because
that is where the routes live.

**The MCP card is one document in two serialisations.** The two `mcp.json` bodies parse to the same
object. The difference is not a host string: the API host writes the em dash literally and no final
newline (1,217 B), the apex writes `\u2014` twice and a trailing newline (1,224 B). Every URL inside
both is `https://api.paystage.xyz/mcp` (the transport), `https://paystage.xyz` (the website) and
`https://paystage.xyz/llms.txt` (documentation) on both hosts.

**The API host's manifest is deliberately thin.** `/.well-known/paystage.json` on
`api.paystage.xyz` carries `canonical: "https://paystage.xyz/.well-known/paystage.json"`, the same ten
tool names as the apex (from `TOOL_NAMES`), `tool_count: 10`, and a `note` saying the apex copy is the
canonical manifest and this host names the same tools rather than copying the prose
(`apps/hosted/src/routes/well-known-manifest.ts`). The apex copy is the full document (14,374 B:
descriptions, versions, packages, reliability, access).

**The six guessed paths are not surfaces.** Each answers `404` on both hosts, with no redirect and no
stub: `/.well-known/agent.json`, `/.well-known/x402.json`, `/.well-known/ai-plugin.json`,
`/.well-known/mcp`, `/agent.json`, `/x402.json`. The checker requests them with `redirect: "manual"`
so a `301` to a `200` counts as a failure, not a pass. (R911: 470 of 524 guessed reads on the API host
came from crawlers and unknown agents; the same user agents read the real files 1,233 times.)

## The assertions

Source mode (`node scripts/check-agent-discovery.mjs`, wired into `ci-local`) proves the declaration,
the JSON response and the body shape in the tree. `--live` fetches the two hosts and asserts `200`,
`application/json` and the same shape; it is red until the change is deployed.

Eight, one per file per host, each named `<host> <path>` so a failure says which file and which
surface. The two manifest copies are additionally asserted to carry exactly the same tool set
(`TOOL_NAMES`), with `tool_count` equal to `tools.length` and `TOOL_NAMES.length` (the apex publishes
no count field today, so its tools length is checked against `TOOL_NAMES`), so a missing tool, an extra
tool or a wrong count fails. `--live` repeats this on the served bodies, and the `cadence` workflow runs
the live form daily at 09:00 NZDT (`0 20 * * *`), so a deploy that drifts turns the workflow red.

`scripts/check-discovery-surface.mjs` is the whole-surface check, and it is a network read like
`check-mcp-live.mjs`: all seven files `200` on both hosts (a redirect off the host is not a `200`), the
x402 and openapi bodies byte-identical, the MCP cards the same document, the API manifest naming the
apex as `canonical` with the apex's tool list, and all six guessed paths `404` with no redirect. It
runs in `ci-local`'s network block; its fixture runs with the offline tests.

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
