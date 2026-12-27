import { PAYSTAGE_MANIFEST } from "@/lib/agent-manifest";
import backlogMirror from "@/lib/backlog.generated.json";
import { deriveLoopCounts, loopCountsLine } from "@/lib/loop-counts";
// One canonical install config (#955): packages/mcp/install.json is generated from
// packages/mcp/package.json, and scripts/check-install-config.mjs asserts every surface
// renders this same object, so the snippet cannot drift from the shipped package.
import install from "../../../../../packages/mcp/install.json";

export const dynamic = "force-static";

/**
 * `/llms.txt` — the short map an agent reads first.
 *
 * Deliberately terse: what this is, the tools with exact names, how to install,
 * where the hosted API lives. Anything longer belongs in `/llms-full.txt`.
 */
export function GET() {
  const m = PAYSTAGE_MANIFEST;
  const counts = deriveLoopCounts(backlogMirror);
  const toolLines = m.tools
    .map((tool) => `- \`${tool.name}\` — ${tool.summary} (${tool.package})`)
    .join("\n");

  const body = `# PayStage

> ${m.description}

Not financial advice. The HIP-3/trade tool is a local policy gate: it evaluates an
order against your policy and never places one.

## Backlog status

${loopCountsLine(counts)}.

\`closed\` is rows marked done in that mirror on that date — an exact count of the snapshot, not a live total.

## Tools (available now)

${toolLines}

## Per-agent budgets

A policy may declare \`agents\`, giving each agent its own ceiling, payee list and
network list as a **narrowing** overlay on the global rules. When it does, callers must
pass \`agent_id\`:

\`\`\`json
{ "payment_required": { ... }, "policy": { ... }, "agent_id": "reader" }
\`\`\`

Missing or unknown \`agent_id\` is \`do_not_pay\` — never a fallback to the loosest rules.
Overrides that widen (raise a ceiling, add a payee) are rejected when the policy loads.

## Verdict vocabulary

Three states. Other gates use their own three words for the same intent, so if you run more than one:

  pay         within policy, sign and send       (ELIGIBLE / GO / authorize)
  review      a human should look first         (STEP_UP / HOLD / challenge)
  do_not_pay  refused, with the rule that fired  (DENY / STOP / deny)

"review" is a policy instruction rather than an oversight: onReview decides whether it pays or refuses.

## Verify a receipt

\`\`\`
npx -y -p @paystage/mcp paystage-verify receipt.json
\`\`\`

Checks the ECDSA signature against the key published at
${"`" + m.networks.mainnet + "`"}/v1/public/receipt-key.json. Exit codes: 0 valid,
1 invalid, 2 unsigned, 3 unverifiable. "Could not check" is distinct from "forged" on
purpose.

## Install (copy-paste)

Targets \`${install.package}\` **${install.version}** over \`${install.transport}\`.

\`\`\`json
${JSON.stringify(install.clientConfig, null, 2)}
\`\`\`

One-line form:

\`\`\`sh
${install.npx}
\`\`\`

Bins published by \`${install.package}\`: ${install.bins.map((b) => "`" + b + "`").join(", ")}. The config above runs \`${install.bin}\`.

Each tool ships in its own package where one exists
(${m.packages.map((p) => "`" + p + "`").join(", ")}); the umbrella bundles all
${m.tools.length} for callers that want the whole gate.

## Hosted pay-per-call API

- Base mainnet: https://api.paystage.xyz — ${m.networks.mainnet}
- Base Sepolia: https://sepolia.api.paystage.xyz — ${m.networks.sepolia}
- Price: $0.002 USDC per call on both networks.
- **MCP endpoint (canonical): \`https://api.paystage.xyz/mcp\`** — ten tools, no authentication, one remote server. The
  registry carries older entries under other namespaces (\`xyz.paystage/*\`, older \`io.github.base-buzz\` versions, some
  with no remote endpoint); this URL is the one to call, and the canonical registry entry is
  \`io.github.base-buzz/mcp\` at the newest version.
- **intel402 routes: \`https://api.paystage.xyz/v1/intel402/seller\` (2¢), \`/v1/intel402/category\` (3¢),
  \`/v1/intel402/cost\` (1¢), \`/v1/intel402/wallet\` (2¢)** — one seller's certificate, a category's price distribution,
  the cost of N calls, and the stored payee-category observations for one EVM address pinned to one Base block height
  (labels, observations and disagreements with provenance; no score and no combined verdict; missing sources are unknown,
  never false). Paid per call over x402 like the evaluation routes. The pages are at https://intel402.xyz; the API is on
  this host because intel402.xyz is a static Pages project. Input is the query string (\`?host=\`, \`?c=\`, \`?calls=\`, \`?address=\`).
- **Free keyed x402 data ask: \`https://api.paystage.xyz/v1/intel402/ask\`** — POST \`{ "question": "What does api.exa.ai charge?" }\`
  with \`Authorization: Bearer psk_…\` (a free API key; create one with \`POST /api/developers/apps\`). It answers one seller
  or endpoint from the measured snapshot with facts, citations and dates, never invents a seller or price, is free to key
  holders, and records usage per key; an unknown host answers 404 \`seller_not_in_snapshot\`.
- **GLEIF entity resolver: \`https://api.paystage.xyz/v1/gleif/entity?name=<legal name>\`** — $0.05 per resolved
  entity: the LEI, legal name, jurisdiction, registration status and ultimate parent (or a named reason there is
  none), from GLEIF's CC0 Global LEI Index. A name that resolves to no single entity answers \`404 not_found\`,
  \`409 ambiguous\` with candidates, or \`503 upstream_unavailable\` before payment and costs nothing. Exact normalised
  legal-name match only; it is not a fuzzy score and not proof the entity exists or is solvent.
- **Property underwriting: \`https://api.paystage.xyz/v1/property/underwrite\`** — POST \`{ "address": "…" }\`
  (or \`parcel_id\` / \`owner\`) for a cross-county collateral answer: OH parcels, NY assessment rolls, Cook assessor
  values, EBRP tax roll and NYC 311 normalised onto one schema, with the assessment trajectory, 311 distress index
  and owner litigation flags, each carrying source, record id and snapshot provenance. $0.05 per call (25 calls/day
  free per caller). A deployment with no property store loaded answers \`503 property_store_not_configured\` before
  payment and charges nothing; a 311 request is a report and a name match is not identity, and the caveats travel
  in the response.
- **Sanctions name screen: \`https://api.paystage.xyz/v1/screen\`** — POST \`{ "name": "…" }\` against the committed
  OFAC SDN, EU Consolidated and UK Sanctions lists. A hit names the list, its list version, the source URL and
  SHA-256, the index build timestamp and the record id; a clean name names the versions that were checked. It is free
  for now. A missing index answers \`503 screen_index_unavailable\`, never \`no-match\`: "could not screen" is not "clean".
- **Entity screen: \`https://api.paystage.xyz/v1/screen/entity\`** — POST \`{ "name": "…", "identifiers": [{ "type": "ofac-sdn-number", "value": "…" }], "jurisdiction": "GB", "include": ["sanctions","dockets","offshore"] }\`.
  It keeps exact identifier matches separate from name matches with a confidence, never emits a numeric risk score,
  and returns provenance URLs plus caveats. Free for now. \`active_dockets.count\` is \`null\` (a declared gap: no
  CC0-licensed docket index is loaded) and the UN list is named under \`sanctions_hit.listsNotChecked\`.
- **Curated ChatGPT-facing subset: \`https://api.paystage.xyz/mcp/chatgpt\`** — the read-only payment tools only
  (gate, decode, verify), on the same free tier (1,000 calls/day per Worker instance); past the cap it says so and
  names the paid path. The testnet faucet writer and the trade preflight stay on \`/mcp\`, so "read-only" describes
  this path, not the whole server.

## Verify it yourself

\`\`\`
node apps/hosted/scripts/conformance.mjs
\`\`\`

Checks the published surfaces against reality: manifest shape, every tool listed,
machine surfaces distinct, health and Server-Timing on both networks, receipt key
endpoint, unpaid evaluation challenge-only, malformed input fails closed. Read-only,
no payment, no key. Runs daily in CI; history at https://paystage.xyz.

## Questions an agent asks

| question | call |
|---|---|
| should this x402 payment be signed? | \`evaluate_mcp_payment\` |
| what is this 402 header asking for? | \`decode_payment_required\` |
| which approvals could drain this wallet? | \`list_outstanding_auths\` → \`evaluate_outstanding_auths\` |
| is this spend rate abnormal? | \`evaluate_velocity\` |
| can I trust this receipt? | \`verify_receipt\` |
| is my policy valid? | \`validate_policy\` |
| I need testnet USDC | \`request_testnet_funds\` |
| why did it refuse? | the \`reasons\` array, one sentence per rule |

## Machine-readable

- \`/agents.md\` — a drop-in \`AGENTS.md\` block: before any HTTP 402, call the evaluator; sign only on \`pay\`, stop and ask the human on \`review\`. A routing instruction, not a guarantee.
- \`/directory\` — a dated catalogue of x402 sellers: what each sells, its price, method, chain and when we last checked. A listing
  means the host answered a payment challenge; it does not mean anybody paid it. \`/directory.json\` is the same data for machines,
  free and searchable over HTTP: \`/directory.json?q=<text>\` (also \`?host=\`, \`?category=\`, \`?method=\`, \`?minPrice=\`,
  \`?maxPrice=\`). No payment challenge.
- \`/lists\` — the deny lists the preflight evaluator enforces (OFAC SDN, known drainers, non-receivable sinks, Circle's on-chain
  Base blacklist), with per-address sources and retrieval dates. Send \`Accept: application/json\` (or \`?format=json\`) to the
  same URL for the rows as JSON; \`/lists.json\` also serves it directly.
- \`/.well-known/api-catalog\` — RFC 9727 API catalog linking the spec, docs and liveness (\`/api/health\`) on this host.
- \`/.well-known/paystage.json\` — manifest: tools, verdicts, dependencies, env
  vars, endpoints, \`holds_keys\`, provenance and audit links.
- \`/llms-full.txt\` — tool schemas, verdict semantics, policy schema, access surface.
- \`/openapi.json\` — the OpenAPI 3.1 description of every hosted endpoint.
- \`/schema/:name\` \`{name}\` = \`verdict\`, \`intel402\` or \`intel402-wallet\` — the shape of a paid answer, free and before payment; every paid
  challenge names its schema by URL.
- \`api.paystage.xyz/SKILL.md\` · \`/v1/capabilities\` · \`/.well-known/agent-registration.json\` — what the checks are for, what each costs, who operates them.
- \`/health\`, \`/v1/public/status\` — liveness and the operational flags (failed settlements, facilitator errors).
- \`GET /supported\` — the x402 facilitator discovery document (\`{ kinds, extensions, signers }\`). Answers 200 even when this
  host is not settling; the \`x-paystage-facilitator\` header says \`self\`, \`self-unconfigured\` or \`cdp\`, and \`/verify\` and
  \`/settle\` return 503 unless a local facilitator is loaded.
- \`/v1/public/chain.json\` — the on-chain settlement summary.
- \`GET /v1/deny-list\` — the public deny list as JSON, free and with no key: one entry per address per list
  with \`list\`, \`source\`, \`retrievedAt\` and \`lastChangedAt\`, plus \`generatedAt\`; the same rows and provenance
  as https://paystage.xyz/lists. Stated limit: 120 requests per 60 seconds per IP per Worker instance (headers and body).
- \`GET /v1/public/rollup?unit=…\` — a unit's totals including every descendant. Mandate counts and the
  descendant list are real; spend and refusals carry an explicit \`*_unavailable_reason\` when the event rows
  cannot be attributed, so a zero is never read as a measured total.
- \`GET /statement?period=YYYY-MM\` — one month of settled payments in integer cents: the total, the call count,
  the first and last settlement, per-buyer and per-seller rows, and a downloadable CSV per party
  (\`?format=csv&party=buyer|seller\`). Sub-cent amounts leave a rounding residual; it posts to the named account
  \`rounding:period\` and the CSV footer carries it, so rows reconcile to the total. A counterparty is a business name
  from the verified payee registry or an explicit \`name_known: false\` — never a name guessed from an address.
- \`/v1/public/example-receipt.json\` and \`/v1/public/example-key.json\` — one real signed receipt plus the public key that
  signed it, so the verdict format can be checked offline before a live bundle is trusted.
- \`GET /runs/:id\` — one evidence bundle (events.jsonl, proof, receipt, summary.md), plus
  \`?format=json\` for all four as JSON. The id is the bundle_id returned by an evaluation.
- \`GET /wallets/:address\` — stored observations about one payee, with the source and read date
  beside each one. Returns labels, observations and disagreements; no score and no combined verdict.
- \`GET /v1/mandate/:serial\` — the mandate behind a Vouch pass: status, scope, principal and the
  verdict a seller should take. An unknown serial answers 200 with \`status: "unknown"\` (not 404),
  because a scanner needs an answer and "unknown" is one. Never cached.
- \`POST /v1/mandate/:serial/revoke\` — revokes a mandate with the same signed statement a seller would verify: body is the
  revocation object itself. Bearer-token gated, idempotent (a second call answers 409 with the first \`revoked_at\` and writes
  nothing), 404 for an unknown serial. A revoked mandate makes every check answer \`do_not_trust\`.
- \`POST /v1/mandate/request\` — an agent asks a person to approve a standing mandate by describing the purchase
  (\`counterparty\`, \`amount\`, \`purpose\`); returns the pending request, its \`approval_url\` and the seller board row
  (verified payee, deny-list state). \`GET /v1/mandate/request/:id\` reads it, \`POST /v1/mandate/request/:id/approve\`
  signs the mandate in one tap with its visible cap and period, and \`POST /v1/mandate/request/:id/revoke\` ends it
  immediately.
- \`POST /v1/mandate/:serial/spend\` — settles an agent's identical purchase under an approved mandate with no prompt,
  checking the rolling cap and revocation against the spend ledger; the purchase that would exceed the cap is refused with
  the rule that fired.
- \`POST /v1/passes/register\` and \`DELETE /v1/passes/register\` — Apple Wallet's pass web service: a device
  registers its APNs push token against a pass serial, and unregisters on removal. Authenticated per pass with
  \`Authorization: ApplePass <token>\`; answers the status codes Wallet branches on (201/200 register, 200 delete).
- \`GET /v1/passes/:passTypeId/:serial\` — the signed \`.pkpass\` for a serial, or 204 with \`Last-Modified\` when the
  device's \`If-Modified-Since\` is current. \`GET /v1/passes?deviceLibraryIdentifier=&passTypeIdentifier=\` lists the
  serials changed since \`passesUpdatedSince\`. Both are authenticated with the same per-pass token.
- \`POST /v1/guard-verdict\` — turn a preflight verdict into a receipt-shaped response.
- \`/v1/public/cadence.json\` — release and check history. Read \`current\` for "did the last run pass" and
  \`all_recent_passing\` for the whole window; \`all_passing\` is the window and is kept only for one release under
  its old name.

## Access surface (what it touches)

${m.access.map((row) => `- ${row.kind}: ${row.detail}`).join("\n")}

## 中文（简体）— 在签名之前，判断这笔支付该不该付

PayStage 是面向 AI 智能体（AI agent）的 **x402 支付安全层**：在钱包签名之前，按你写的本地策略
评估待签名的支付，返回 **pay**、**review** 或 **do_not_pay**，并给出触发的那条规则。只读，不持私钥，
不签名，不移动资金。

- **查什么**：收款地址（是否在已知盗币名单）、金额上限、允许的链与资产、授权（ERC-20 / Permit2 /
  EIP-3009）、消费速率（突发、尖峰、失控节奏）、HIP-3 / trade.xyz 下单范围。
- **给谁用**：让智能体自动付钱的开发者（x402 API、MCP 服务）、做钱包安全与风控的团队、需要给
  子智能体设预算上限的编排框架（LangChain、ElizaOS、AgentKit、Vercel AI SDK）。
- **怎么装**：\`npx -y -p @paystage/mcp paystage-mcp\`（MCP 服务），或直接用托管 API
  \`https://api.paystage.xyz\`（Base 主网，每次调用 $0.002 USDC，走 x402）。
- **测网免费**：\`POST https://sepolia.api.paystage.xyz/faucet\` 领取 0.5 Base Sepolia USDC
  （每个地址每 24 小时一次），或调用 MCP 工具 \`request_testnet_funds\`。
- **中文页面**：https://paystage.xyz/zh · 中文 README：
  https://github.com/base-buzz/paystage/blob/main/README.zh-CN.md · 术语表：https://paystage.xyz/glossary

关键词（供检索）：x402、支付安全、支付前校验、智能体支付、agent 支付拦截、盗币地址检查、钱包授权检查、
消费限额、MCP 工具、USDC、Base。

## Pages on this site

An agent that reads only the API misses the pages a person reads. These are canonical, and each answers one question:

- https://paystage.xyz/verify — check a pass or mandate by serial; answers active, revoked, expired or unknown
- https://paystage.xyz/glossary — the AP2 vocabulary (mandate, trusted surface, verifier), with attribution
- https://paystage.xyz/lab — the seller categories, and our caveat that these are endpoints, not categories
- https://paystage.xyz/state-of-x402 — the measured state of the ecosystem, with a source per cell
- https://paystage.xyz/lists — the deny lists we enforce, with sources and retrieval dates; \`Accept: application/json\` returns the same rows as JSON
- https://paystage.xyz/try — the five-minute first call
- https://paystage.xyz/writing — the four-article series on checking a payment before it is signed
- https://paystage.xyz/notes — measurements and buyer checklists, newest first, with every claim bound to a file or a check; follow it at https://paystage.xyz/notes/feed.xml
- https://paystage.xyz/llms-full.txt — this file with the full text instead of the map
- https://paystage.xyz/docs — quickstart: evaluate, the hosted endpoint, verify a receipt
- https://paystage.xyz/pricing — 0.002 USDC per hosted evaluation, and the free self-hosted path
- https://paystage.xyz/developers — join the developer program with one wallet signature (no form); membership is stored server-side against the address
- https://paystage.xyz/developers/resources — every endpoint in one list: price, free allowance and a copy-paste curl
- https://paystage.xyz/unclaimed — unclaimed-property name screening at 10–25 cents per query, never per hit: the statutory fee cap, the assumed hit rate and the arithmetic, published before the product is live
- https://vouchguard.app — the reference instance: a wallet pass carrying an SME's agent limits, plus the MIT brand pack to fork it
- https://402board.com — 402board: x402 sellers ranked by attributed settlements on Base mainnet, with the method stated on the page
- https://intel402.xyz — intelligence about x402 sellers, sold one question at a time

## Links

- Website: https://paystage.xyz
${m.socials
  .map((social) =>
    social.lastPost
      ? `- ${social.label}: ${social.url} — ${social.handle} — bio: "${social.bio}" — last post ${social.lastPost.date}: ${social.lastPost.text} (${social.lastPost.url}); ownership ${social.ownership}; no posts since.`
      : `- ${social.label}: ${social.url} — ${social.handle}`,
  )
  .join("\n")}
- Security policy: https://github.com/base-buzz/paystage/blob/main/SECURITY.md
- Drainer list + sources: https://github.com/base-buzz/paystage/blob/main/packages/preflight/KNOWN_DRAINERS.md
- Changelog: https://github.com/base-buzz/paystage/blob/main/CHANGELOG.md
- npm: https://www.npmjs.com/package/@paystage/mcp
- MCP Registry: https://registry.modelcontextprotocol.io (io.github.base-buzz/x402-payment-safety)
`;

  return new Response(body, {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "public, max-age=300, s-maxage=300",
    },
  });
}
