/**
 * Every public resource we serve, in one list (#1171).
 *
 * This file is the one place the developer resources screen reads from. The prices and free
 * allowances are the same numbers the Worker enforces (`apps/hosted/src/free-tier.ts`,
 * `apps/hosted/src/routes/intel402.ts`, `apps/hosted/src/routes/gleif.ts`, `apps/hosted/src/x402.ts`),
 * and a test compares the path list against the routes derived from `apps/hosted/src/app.ts` so a new
 * route cannot ship without appearing here.
 *
 * The MBIE-derived `/v1/nz/entity` route is deliberately absent: it is release-gated and must not be
 * publicly listed until `docs/nz-entity-unpublished.md` is satisfied.
 */

export type ResourceCategory =
  | "evaluate"
  | "intel402"
  | "gleif"
  | "mcp"
  | "data"
  | "facilitator"
  | "mandate"
  | "directory";

export interface DeveloperResource {
  id: string;
  method: "GET" | "POST" | "DELETE" | "ALL";
  /** The path on `host`; parameterised segments use `:name`. */
  path: string;
  host: string;
  url: string;
  title: string;
  description: string;
  /** Human price line: "Free" or e.g. "$0.002 USDC per call". */
  price: string;
  /** Human free allowance line; never blank — "None" is an answer. */
  freeAllowance: string;
  category: ResourceCategory;
  curl: string;
}

const API = "https://api.paystage.xyz";
const APEX = "https://paystage.xyz";

const CURL_EVALUATE = `curl -s -X POST ${API}/v1/evaluate_mcp_payment \\
  -H 'content-type: application/json' \\
  -d '{"payment_required":{"x402Version":2,"accepts":[{"scheme":"exact","network":"eip155:8453","amount":"12500000","asset":"0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913","payTo":"0x6160a0d8a3a1f8b0c4e2d1f7b3a9c6e5d4f23757","maxTimeoutSeconds":300}]},"policy":{"version":1,"max_amount":{"value":"5","asset":"USDC","decimals":6},"allowed_pay_to":["0x209693Bc6afc0C5328bA36FaF03C514EF312287C"],"allowed_assets":[{"symbol":"USDC","decimals":6,"address":"0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"}],"allowed_networks":["eip155:8453"],"max_timeout_seconds":600,"unknown_payee":"deny"}}'`;

const CURL_OUTSTANDING = `curl -s -X POST ${API}/v1/evaluate_outstanding_auths \\
  -H 'content-type: application/json' \\
  -d '{"wallet":"0x0000000000000000000000000000000000000001","network":"eip155:8453","policy":{"version":1,"allowed_assets":[{"symbol":"USDC","decimals":6,"address":"0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"}],"allowed_networks":["eip155:8453"],"allowed_pay_to":["0x209693Bc6afc0C5328bA36FaF03C514EF312287C"],"limits":{"max_approval":{"value":"5","asset":"USDC","decimals":6}}}}'`;

function api(entry: Omit<DeveloperResource, "host" | "url"> & { host?: string }): DeveloperResource {
  const host = entry.host ?? "api.paystage.xyz";
  return {
    ...entry,
    host,
    url: `https://${host}${entry.path.replace(/:([A-Za-z0-9_]+)/g, "<$1>")}`,
  };
}

export const DEVELOPER_RESOURCES: DeveloperResource[] = [
  api({
    id: "evaluate-mcp-payment",
    method: "POST",
    path: "/v1/evaluate_mcp_payment",
    title: "Evaluate an x402 payment",
    description:
      "Judge one decoded x402 challenge against your policy before signing. Answers pay, review or do_not_pay with the rule that fired; never signs or moves funds. Send `Authorization: Bearer psk_…` to count the free tier against your account and record usage per key; the key never bypasses x402.",
    price: "$0.002 USDC per call",
    freeAllowance: "1,000 calls/day per key account per Worker instance (or per caller IP per instance with no key), then x402",
    category: "evaluate",
    curl: CURL_EVALUATE,
  }),
  api({
    id: "evaluate-mcp-payment-paid-alias",
    method: "POST",
    path: "/v1/paid/evaluate_mcp_payment",
    title: "Evaluate an x402 payment (paid-only alias)",
    description:
      "The same evaluation as /v1/evaluate_mcp_payment, at a path that always answers 402 to an unpaid caller. For directories that index only routes which challenge; agents should use the canonical path.",
    price: "$0.002 USDC per call",
    freeAllowance: "None — always challenges an unpaid caller",
    category: "evaluate",
    curl: CURL_EVALUATE.replace("/v1/evaluate_mcp_payment", "/v1/paid/evaluate_mcp_payment"),
  }),
  api({
    id: "evaluate-outstanding-auths",
    method: "POST",
    path: "/v1/evaluate_outstanding_auths",
    title: "Judge outstanding token authorisations",
    description:
      "List ERC-20, Permit2 and EIP-3009 authorisations for a wallet over RPC and flag the ones that need attention before the next payment. Reports only; revocation stays with the wallet owner.",
    price: "$0.002 USDC per call",
    freeAllowance: "None — x402 payment required per call",
    category: "evaluate",
    curl: CURL_OUTSTANDING,
  }),
  api({
    id: "intel402-seller",
    method: "POST",
    path: "/v1/intel402/seller",
    title: "Seller certificate",
    description:
      "One x402 seller from the checked-sellers snapshot: liveness, verified date, price, category median and attributed settlements. Query: ?host=<seller host>. Send `Authorization: Bearer psk_…` to count the 20/day preview per key account; the key is identity, not payment — x402 stays the payment above the allowance.",
    price: "$0.02 USDC per call",
    freeAllowance: "20 calls/day per key account per Worker instance (or per IP with no key) across the three intel402 routes while the free preview is on; over the allowance answers by key with x402 (the key is identity, not payment)",
    category: "intel402",
    curl: `curl -s -X POST '${API}/v1/intel402/seller?host=example.com'`,
  }),
  api({
    id: "intel402-category",
    method: "POST",
    path: "/v1/intel402/category",
    title: "Category price distribution",
    description:
      "Seller count and price distribution (p50 and p90) for one category, plus the three sellers x402scan attributes the most payments to. Query: ?c=<category slug>. Send `Authorization: Bearer psk_…` to count the 20/day preview per key account; the key is identity, not payment — x402 stays the payment above the allowance.",
    price: "$0.03 USDC per call",
    freeAllowance: "20 calls/day per key account per Worker instance (or per IP with no key) across the three intel402 routes while the free preview is on; over the allowance answers by key with x402 (the key is identity, not payment)",
    category: "intel402",
    curl: `curl -s -X POST '${API}/v1/intel402/category?c=data'`,
  }),
  api({
    id: "intel402-cost-paid",
    method: "POST",
    path: "/v1/intel402/cost",
    title: "Cost of N calls",
    description:
      "Arithmetic from one seller's advertised price: total for N calls, per-call price, the category median and the percentage difference. Query: ?host=<seller host>&calls=100. Send `Authorization: Bearer psk_…` to count the 20/day preview per key account; the key is identity, not payment — x402 stays the payment above the allowance.",
    price: "$0.01 USDC per call",
    freeAllowance: "20 calls/day per key account per Worker instance (or per IP with no key) across the three intel402 routes while the free preview is on; over the allowance answers by key with x402 (the key is identity, not payment)",
    category: "intel402",
    curl: `curl -s -X POST '${API}/v1/intel402/cost?host=example.com&calls=100'`,
  }),
  api({
    id: "intel402-wallet",
    method: "POST",
    path: "/v1/intel402/wallet",
    title: "Wallet observations at a pinned block",
    description:
      "What was observed about one EVM wallet from the stored payee-category observations at a pinned Base block height: labels, per-source observations with provenance, disagreements kept in full, and expected sources with no row reported as unknown. No score, no risk level and no combined verdict. Query: ?address=<0x-prefixed 40-hex EVM address>.",
    price: "$0.02 USDC per call",
    freeAllowance: "20 calls/day per key account per Worker instance (or per IP with no key) across the intel402 routes while the free preview is on; over the allowance the route charges x402.",
    category: "intel402",
    curl: `curl -s -X POST '${API}/v1/intel402/wallet?address=0x0000000000000000000000000000000000000000'`,
  }),
  api({
    id: "intel402-quote",
    method: "GET",
    path: "/v1/intel402/cost",
    title: "Free quote for one request",
    description:
      "The seller's advertised price for one exact resource row, echoed back with its request. Free and before payment. Query: ?host=<seller host>&resource=<path>.",
    price: "Free",
    freeAllowance: "Free; shares the 20/day key-account or per-IP preview counter when the free preview is on",
    category: "intel402",
    curl: `curl -s '${API}/v1/intel402/cost?host=example.com&resource=/fetch'`,
  }),
  api({
    id: "intel402-ask",
    method: "POST",
    path: "/v1/intel402/ask",
    title: "Ask about an x402 seller or endpoint",
    description:
      "A free, keyed natural-language answer over the measured x402 seller snapshot: advertised price, resource rows, 402 challenge metadata, payee, probe dates, networks (including Stellar) and MPP-labelled routes. It cites the snapshot and row with dates and never invents a seller or price. Send `Authorization: Bearer psk_…` — the free key is the gateway, usage is recorded per key, and the allowance is 1,000 calls/day per key account per Worker instance; no payment and no runtime model call.",
    price: "Free (API key required)",
    freeAllowance: "Free with a psk_ API key: 1,000 calls/day per key account per Worker instance; usage is recorded per key",
    category: "intel402",
    curl: `curl -s -X POST '${API}/v1/intel402/ask' -H 'Authorization: Bearer psk_…' -H 'content-type: application/json' -d '{"question":"What does api.exa.ai charge?"}'`,
  }),
  api({
    id: "gleif-entity",
    method: "GET",
    path: "/v1/gleif/entity",
    title: "GLEIF legal entity lookup",
    description:
      "Resolve a company legal name to its GLEIF Global LEI Index record: LEI, jurisdiction, registration status and ultimate parent. An unresolved or ambiguous name answers before payment at no charge.",
    price: "$0.05 USDC per resolved entity",
    freeAllowance: "None per day on a resolved lookup; 404/409/503 answers before payment cost nothing",
    category: "gleif",
    curl: `curl -s '${API}/v1/gleif/entity?name=Microsoft%20Corporation'`,
  }),
  api({
    id: "property-underwrite",
    method: "POST",
    path: "/v1/property/underwrite",
    title: "Cross-county property underwriting",
    description:
      "One cross-county collateral answer for an address, parcel/APN/PIN or owner: OH parcels, NY assessment rolls, Cook assessor values, EBRP tax roll and NYC 311 normalised onto one schema, with the assessment trajectory, 311 distress index and owner litigation flags, each with source, record id and snapshot provenance. A deployment with no property store loaded answers 503 property_store_not_configured before payment and charges nothing.",
    price: "$0.05 USDC per call",
    freeAllowance: "25 calls/day per key account per Worker instance (or per caller IP with no key), then x402",
    category: "data",
    curl: `curl -s -X POST ${API}/v1/property/underwrite \\
  -H 'content-type: application/json' \\
  -d '{"address":"123 Main St, Albany NY"}'`,
  }),
  api({
    id: "mcp",
    method: "ALL",
    path: "/mcp",
    title: "MCP server (streamable HTTP)",
    description:
      "The ten MCP tools over streamable HTTP, including payment evaluation, receipt verification, outstanding-auth checks, trade preflight and the testnet faucet writer. No authentication.",
    price: "Free",
    freeAllowance: "No x402 charge; tools evaluate against the policy you send",
    category: "mcp",
    curl: `curl -s -X POST ${API}/mcp \\
  -H 'content-type: application/json' \\
  -H 'accept: application/json, text/event-stream' \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`,
  }),
  api({
    id: "mcp-chatgpt",
    method: "ALL",
    path: "/mcp/chatgpt",
    title: "Curated read-only MCP surface",
    description:
      "The read-only payment tools (gate, decode, verify) over streamable HTTP, for ChatGPT clients that cannot pay in-chat. The faucet writer and trade preflight stay on /mcp.",
    price: "Free",
    freeAllowance: "1,000 calls/day per key account per Worker instance, or per caller IP with no key; past the cap it answers 429 naming the reset",
    category: "mcp",
    curl: `curl -s -X POST ${API}/mcp/chatgpt \\
  -H 'content-type: application/json' \\
  -H 'accept: application/json, text/event-stream' \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`,
  }),
  api({
    id: "faucet-describe",
    method: "GET",
    path: "/faucet",
    title: "Testnet faucet terms",
    description:
      "The drip size, per-address window and request body for the Base Sepolia testnet faucet, without spending a call.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "data",
    curl: `curl -s ${API}/faucet`,
  }),
  api({
    id: "faucet-request",
    method: "POST",
    path: "/faucet",
    title: "Request testnet USDC",
    description:
      "Send 0.5 Base Sepolia USDC to one testnet address, at most once per 24 hours. The refusal names when the window resets.",
    price: "Free (Base Sepolia testnet USDC)",
    freeAllowance: "1 drip per address per 24 hours",
    category: "data",
    curl: `curl -s -X POST ${API}/faucet \\
  -H 'content-type: application/json' \\
  -d '{"address":"0x0000000000000000000000000000000000000001"}'`,
  }),
  api({
    id: "guard-verdict",
    method: "POST",
    path: "/v1/guard-verdict",
    title: "Record a guard verdict",
    description:
      "Opt-in collector for guardFetch({ telemetryUrl }): stores a verdict, reason codes, payee and timestamp so a refusal has a record. No wallet address, signature or request body.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "data",
    curl: `curl -s -X POST ${API}/v1/guard-verdict \\
  -H 'content-type: application/json' \\
  -d '{"verdict":"pay","reasonCodes":[]}'`,
  }),
  api({
    id: "health",
    method: "GET",
    path: "/health",
    title: "Liveness and telemetry health",
    description:
      "Whether the Worker answers and whether the event pipe is configured and dropping writes. Flags and incident state live on /v1/public/status.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "data",
    curl: `curl -s ${API}/health`,
  }),
  api({
    id: "public-status",
    method: "GET",
    path: "/v1/public/status",
    title: "Operational status",
    description:
      "Current flags, incidents and published limits, with status derived from the flags. Always 200; a missing telemetry pipe is a note, not an empty healthy list.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "data",
    curl: `curl -s ${API}/v1/public/status`,
  }),
  api({
    id: "public-chain",
    method: "GET",
    path: "/v1/public/chain.json",
    title: "Base chain snapshot",
    description:
      "Latest Base mainnet block and gas price from public RPCs, cached for three seconds. When no RPC answers, ok is false and the fields are null.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "data",
    curl: `curl -s ${API}/v1/public/chain.json`,
  }),
  api({
    id: "deny-list",
    method: "GET",
    path: "/v1/deny-list",
    title: "Deny list with per-entry provenance",
    description:
      "Every OFAC, known-drainer, protocol-sink and Circle-blacklisted address with its list, source, retrievedAt and lastChangedAt, plus generatedAt. Same rows and provenance as 402board.com/lists.",
    price: "Free",
    freeAllowance: "120 requests per 60 seconds per IP per Worker instance (in-memory; limit and reset in headers)",
    category: "data",
    curl: `curl -s ${API}/v1/deny-list`,
  }),
  api({
    id: "public-example-receipt",
    method: "GET",
    path: "/v1/public/example-receipt.json",
    title: "Example signed receipt",
    description:
      "One real signed receipt for checking a verifier offline. Not a record of your payment; pair it with /v1/public/example-key.json.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "data",
    curl: `curl -s ${API}/v1/public/example-receipt.json`,
  }),
  api({
    id: "public-example-key",
    method: "GET",
    path: "/v1/public/example-key.json",
    title: "Example receipt public key",
    description: "The public key that signed /v1/public/example-receipt.json.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "data",
    curl: `curl -s ${API}/v1/public/example-key.json`,
  }),
  api({
    id: "public-receipt-key",
    method: "GET",
    path: "/v1/public/receipt-key.json",
    title: "Live receipt key set",
    description:
      "The deployed receipt signing keys as a JWK set, with the active key id and retired keys that still verify.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "data",
    curl: `curl -s ${API}/v1/public/receipt-key.json`,
  }),
  api({
    id: "public-rollup",
    method: "GET",
    path: "/v1/public/rollup",
    title: "Org unit roll-up",
    description:
      "Totals for one unit including every descendant. Spend and refusals carry an explicit *_unavailable_reason when rows cannot be attributed, so zero is never read as measured.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "data",
    curl: `curl -s '${API}/v1/public/rollup?unit=paystage'`,
  }),
  api({
    id: "statement",
    method: "GET",
    path: "/statement",
    title: "Monthly statement",
    description:
      "One month of settled payments in integer cents with call count, first/last settlement, per-buyer and per-seller rows, and CSV export per party. Query: ?period=YYYY-MM.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "data",
    curl: `curl -s '${API}/statement?period=2026-11'`,
  }),
  api({
    id: "runs",
    method: "GET",
    path: "/runs/:id",
    title: "Evidence bundle",
    description:
      "One decision bundle: events.jsonl, proof, receipt and summary.md; ?format=json returns all four as JSON. The id is the bundle_id returned by an evaluation.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "data",
    curl: `curl -s '${API}/runs/<bundle_id>?format=json'`,
  }),
  api({
    id: "wallets",
    method: "GET",
    path: "/wallets/:address",
    title: "Payee observations",
    description:
      "Stored observations about one payee with source and read date beside each. Returns labels and disagreements; no score and no combined verdict.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "data",
    curl: `curl -s ${API}/wallets/0x0000000000000000000000000000000000000001`,
  }),
  api({
    id: "mandate-read",
    method: "GET",
    path: "/v1/mandate/:serial",
    title: "Read a Vouch mandate",
    description:
      "Status, scope, principal and seller verdict for one mandate serial. An unknown serial answers 200 with status unknown, never 404.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "mandate",
    curl: `curl -s ${API}/v1/mandate/<serial>`,
  }),
  api({
    id: "mandate-mint",
    method: "POST",
    path: "/v1/mandate",
    title: "Mint a Vouch mandate",
    description:
      "Write one signed mandate envelope to the store. Requires the deployment's bearer service token (MANDATE_MINT_TOKEN); not an x402 payment and not a user account.",
    price: "Free (service token required)",
    freeAllowance: "Not a public self-serve route — bearer token required",
    category: "mandate",
    curl: `curl -s -X POST ${API}/v1/mandate \\
  -H 'authorization: Bearer <service_token>' \\
  -H 'content-type: application/json' \\
  -d '{"envelope":{}}'`,
  }),
  api({
    id: "mandate-revoke",
    method: "POST",
    path: "/v1/mandate/:serial/revoke",
    title: "Revoke a Vouch mandate",
    description:
      "End a mandate with a signed revocation statement. Bearer-token gated, idempotent (a repeat answers 409 with the first revoked_at), 404 for an unknown serial.",
    price: "Free (service token required)",
    freeAllowance: "Not a public self-serve route — bearer token required",
    category: "mandate",
    curl: `curl -s -X POST ${API}/v1/mandate/<serial>/revoke \\
  -H 'authorization: Bearer <service_token>' \\
  -H 'content-type: application/json' \\
  -d '{"v":1,"serial":"<serial>","revoked_at":"2026-12-14T00:00:00Z","kid":"<kid>","signature":"<signature>"}'`,
  }),
  api({
    id: "mandate-request",
    method: "POST",
    path: "/v1/mandate/request",
    title: "Request a standing approval",
    description:
      "Turn a described purchase into a one-tap standing approval: the body names the counterparty, the amount and the purpose; the answer is a pending request with an approval URL and the seller's board row (verified payee, deny-list state) so the person's decision is informed. The approval signs the mandate; the request never moves money.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "mandate",
    curl: `curl -s -X POST ${API}/v1/mandate/request \\
  -H 'content-type: application/json' \\
  -d '{"counterparty":"0x0000000000000000000000000000000000000001","amount_usdc":"2.00","purpose":"2c of data"}'`,
  }),
  api({
    id: "mandate-request-read",
    method: "GET",
    path: "/v1/mandate/request/:id",
    title: "Read a standing-approval card",
    description:
      "The approval card and its status. The seller row is re-read from the shipped lists on every read, so the verified-payee and deny-list state shown is the current one, not the state captured at request time.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "mandate",
    curl: `curl -s ${API}/v1/mandate/request/<id>`,
  }),
  api({
    id: "mandate-request-approve",
    method: "POST",
    path: "/v1/mandate/request/:id/approve",
    title: "Approve a standing approval in one tap",
    description:
      "Signs the mandate with the request's stored cap and period and one allowed payee. Idempotent: a repeat approve returns the same mandate rather than a second one.",
    price: "Free",
    freeAllowance: "Free and unauthenticated — the approval link is the capability",
    category: "mandate",
    curl: `curl -s -X POST ${API}/v1/mandate/request/<id>/approve \\
  -H 'content-type: application/json' \\
  -d '{"approve":true}'`,
  }),
  api({
    id: "mandate-request-revoke",
    method: "POST",
    path: "/v1/mandate/request/:id/revoke",
    title: "Revoke a standing approval",
    description:
      "Signs a revocation and flips the request immediately: the next spend is refused with the revoked rule, the public read is do_not_trust and the card says the mandate can no longer pay. Idempotent.",
    price: "Free",
    freeAllowance: "Free and unauthenticated — the approval link is the capability",
    category: "mandate",
    curl: `curl -s -X POST ${API}/v1/mandate/request/<id>/revoke`,
  }),
  api({
    id: "mandate-spend",
    method: "POST",
    path: "/v1/mandate/:serial/spend",
    title: "Settle a purchase against a standing approval",
    description:
      "Settles an identical purchase and records the spend against the rolling window, with no prompt. Revoked is checked first, then the policy: a spend past the cap answers 403 with the rule and the reason, and nothing is recorded.",
    price: "Free",
    freeAllowance: "Free and unauthenticated — the mandate is the authority",
    category: "mandate",
    curl: `curl -s -X POST ${API}/v1/mandate/<serial>/spend \\
  -H 'content-type: application/json' \\
  -d '{"counterparty":"0x0000000000000000000000000000000000000001","amount_usdc":"0.02","purpose":"2c of data"}'`,
  }),
  api({
    id: "pass-create",
    method: "POST",
    path: "/v1/passes",
    title: "Mint a Vouch pass from a signed mandate",
    description:
      "An issuer business sends a signed mandate and a holder delivery object with `Authorization: Bearer vg_issuer_…` to mint a signed .pkpass and deliver it to the holder. The issuer key is identity, not payment: it names the business allowed to mint and holds no balance. A bad envelope is 400 and stores nothing; a revoked key is 401 on the next mint with no deploy.",
    price: "Free (issuer key required)",
    freeAllowance: "Not a public self-serve route — issuer key required; the key is identity, not payment",
    category: "mandate",
    curl: `curl -s -X POST ${API}/v1/passes \\
  -H 'authorization: Bearer <issuer_key>' \\
  -H 'content-type: application/json' \\
  -d '{"envelope":{},"holder":{"delivery":"<holder_address>"}}'`,
  }),
  api({
    id: "pass-register-post",
    method: "POST",
    path: "/v1/passes/register",
    title: "Register an Apple Wallet device",
    description:
      "Apple Wallet calls this after a pass is installed, with the device library identifier, pass type, serial and APNs push token. Authenticated per pass with Authorization: ApplePass <token>.",
    price: "Free",
    freeAllowance: "Free; authenticated per pass",
    category: "mandate",
    curl: `curl -s -X POST ${API}/v1/passes/register \\
  -H 'authorization: ApplePass <pass_token>' \\
  -H 'content-type: application/json' \\
  -d '{"deviceLibraryIdentifier":"<device>","passTypeIdentifier":"<pass_type>","serialNumber":"<serial>","pushToken":"<push_token>"}'`,
  }),
  api({
    id: "pass-register-delete",
    method: "DELETE",
    path: "/v1/passes/register",
    title: "Unregister an Apple Wallet device",
    description:
      "Idempotently removes a device registration when the pass is removed. Query: ?deviceLibraryIdentifier=&passTypeIdentifier=&serialNumber=.",
    price: "Free",
    freeAllowance: "Free; authenticated per pass",
    category: "mandate",
    curl: `curl -s -X DELETE '${API}/v1/passes/register?deviceLibraryIdentifier=<device>&passTypeIdentifier=<pass_type>&serialNumber=<serial>' \\
  -H 'authorization: ApplePass <pass_token>'`,
  }),
  api({
    id: "pass-list",
    method: "GET",
    path: "/v1/passes",
    title: "List changed pass serials",
    description:
      "The serials that changed for one device and pass type, optionally only those newer than passesUpdatedSince. 204 means nothing changed.",
    price: "Free",
    freeAllowance: "Free; authenticated per pass",
    category: "mandate",
    curl: `curl -s '${API}/v1/passes?deviceLibraryIdentifier=<device>&passTypeIdentifier=<pass_type>' \\
  -H 'authorization: ApplePass <pass_token>'`,
  }),
  api({
    id: "pass-fetch",
    method: "GET",
    path: "/v1/passes/:passTypeId/:serial",
    title: "Fetch a signed Apple Wallet pass",
    description:
      "Returns the .pkpass bytes with Last-Modified, or 204 when If-Modified-Since is at or after the tag.",
    price: "Free",
    freeAllowance: "Free; authenticated per pass",
    category: "mandate",
    curl: `curl -s -o pass.pkpass '${API}/v1/passes/<passTypeId>/<serial>' \\
  -H 'authorization: ApplePass <pass_token>'`,
  }),
  api({
    id: "supported",
    method: "GET",
    path: "/supported",
    title: "Facilitator discovery document",
    description:
      "The x402 SupportedResponse: kinds, extensions and signers. The x-paystage-facilitator header names self, self-unconfigured or cdp.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "facilitator",
    curl: `curl -s ${API}/supported`,
  }),
  api({
    id: "verify",
    method: "POST",
    path: "/verify",
    title: "Verify an x402 payment without settling",
    description:
      "Ask the facilitator whether a signed payment would be accepted. A well-formed but invalid payment answers 200 with isValid: false; malformed input is a 4xx.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "facilitator",
    curl: `curl -s -X POST ${API}/verify \\
  -H 'content-type: application/json' \\
  -d '{"x402Version":2,"paymentPayload":{},"paymentRequirements":{}}'`,
  }),
  api({
    id: "settle",
    method: "POST",
    path: "/settle",
    title: "Settle an x402 payment",
    description:
      "The facilitator write path: settle a verified x402 payment. Available only when this deployment runs its own facilitator; otherwise it answers 503 with the reason.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "facilitator",
    curl: `curl -s -X POST ${API}/settle \\
  -H 'content-type: application/json' \\
  -d '{"x402Version":2,"paymentPayload":{},"paymentRequirements":{}}'`,
  }),
  api({
    id: "skill-md",
    method: "GET",
    path: "/SKILL.md",
    title: "Skill description",
    description: "What this server is for, how to call it and what it is not, as a single markdown file.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "data",
    curl: `curl -s ${API}/SKILL.md`,
  }),
  api({
    id: "capabilities",
    method: "GET",
    path: "/v1/capabilities",
    title: "Machine capability list",
    description: "Each hosted capability with its method, path, per-call USDC price and the question it answers.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "data",
    curl: `curl -s ${API}/v1/capabilities`,
  }),
  api({
    id: "llms-txt",
    method: "GET",
    path: "/llms.txt",
    title: "Agent map (llms.txt)",
    description:
      "The prose map an agent reads first: every surface, how to pay, and where the records live.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "data",
    curl: `curl -s ${API}/llms.txt`,
  }),
  api({
    id: "sanctions-screen",
    method: "POST",
    path: "/v1/screen",
    title: "Screen a name against the sanctions lists",
    description:
      "Screen a name against the committed OFAC SDN, EU Consolidated and UK Sanctions index; a hit names the list, version, source URL and SHA-256, and a clean answer names the versions that were checked.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "evaluate",
    curl: `curl -s -X POST ${API}/v1/screen \\\n  -H 'content-type: application/json' \\\n  -d '{"name":"Vladimir Putin"}'`,
  }),
  api({
    id: "sanctions-entity-screen",
    method: "POST",
    path: "/v1/screen/entity",
    title: "Screen an entity for sanctions, dockets and offshore links",
    description:
      "Entity screen against the committed OFAC SDN, EU Consolidated and UK Sanctions index, with exact identifier matches separate from name matches (each with a confidence), offshore-registry search links, provenance URLs and caveats. No numeric risk score. UN is listed as not checked (its terms restrict redistribution); the active-docket count is a declared gap (count null) because no CC0-licensed docket index is loaded.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "evaluate",
    curl: `curl -s -X POST ${API}/v1/screen/entity \\\n  -H 'content-type: application/json' \\\n  -d '{"name":"Acme Holdings Ltd","identifiers":[{"type":"ofac-sdn-number","value":"12345"}],"jurisdiction":"GB"}'`,
  }),
  api({
    id: "openapi",
    method: "GET",
    path: "/openapi.json",
    title: "OpenAPI document",
    description: "The OpenAPI 3.1 contract for every hosted endpoint, including the published output schemas.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "data",
    curl: `curl -s ${API}/openapi.json`,
  }),
  api({
    id: "schema",
    method: "GET",
    path: "/schema/:name",
    title: "Paid output schema",
    description:
      "The shape of a paid answer before payment: verdict, intel402 or gleif-entity. Use the schema URL named in a challenge.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "data",
    curl: `curl -s ${API}/schema/verdict`,
  }),
  api({
    id: "well-known-x402",
    method: "GET",
    path: "/.well-known/x402",
    title: "x402 discovery document",
    description: "Every paid resource plus the seller list, for an indexer that discovers endpoints by domain.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "data",
    curl: `curl -s ${API}/.well-known/x402`,
  }),
  api({
    id: "well-known-paystage",
    method: "GET",
    path: "/.well-known/paystage.json",
    title: "Agent manifest (API host)",
    description:
      "The machine manifest on the API host: tools, repository, machine surfaces and a pointer to the canonical apex copy.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "data",
    curl: `curl -s ${API}/.well-known/paystage.json`,
  }),
  api({
    id: "well-known-mcp",
    method: "GET",
    path: "/.well-known/mcp.json",
    title: "MCP server card",
    description: "The MCP server metadata document for clients that discover remote MCP servers from the well-known path.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "mcp",
    curl: `curl -s ${API}/.well-known/mcp.json`,
  }),
  api({
    id: "well-known-agent-registration",
    method: "GET",
    path: "/.well-known/agent-registration.json",
    title: "Agent registration document",
    description: "Operator identity, documentation and paid-resource links in the draft agent-registration shape.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "data",
    curl: `curl -s ${API}/.well-known/agent-registration.json`,
  }),
  api({
    id: "apex-directory",
    method: "GET",
    path: "/directory.json",
    host: "paystage.xyz",
    title: "Checked seller directory (JSON)",
    description:
      "The dated catalogue the /directory page renders: sellers, prices, methods, chains and verification dates. A listing means the host answered a payment challenge, not that anyone paid.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "directory",
    curl: `curl -s ${APEX}/directory.json`,
  }),
  api({
    id: "apex-directory-schema",
    method: "GET",
    path: "/directory.schema.json",
    host: "paystage.xyz",
    title: "Directory JSON Schema",
    description: "The JSON Schema for /directory.json.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "directory",
    curl: `curl -s ${APEX}/directory.schema.json`,
  }),
  api({
    id: "apex-openapi",
    method: "GET",
    path: "/openapi.json",
    host: "paystage.xyz",
    title: "OpenAPI on the apex",
    description: "The apex copy of the OpenAPI document; its servers block points paid operations at api.paystage.xyz.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "directory",
    curl: `curl -s ${APEX}/openapi.json`,
  }),
  api({
    id: "apex-cadence",
    method: "GET",
    path: "/v1/public/cadence.json",
    host: "paystage.xyz",
    title: "Release and check cadence",
    description: "Release history and the daily conformance check results. Read current for the last run and all_recent_passing for the window.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "directory",
    curl: `curl -s ${APEX}/v1/public/cadence.json`,
  }),
  api({
    id: "board-directory",
    method: "GET",
    path: "/directory.json",
    host: "402board.com",
    title: "402board seller directory (JSON)",
    description: "The same machine-readable seller directory served on the board's own host.",
    price: "Free",
    freeAllowance: "Free and unauthenticated",
    category: "directory",
    curl: `curl -s https://402board.com/directory.json`,
  }),
];

export const RESOURCE_CATEGORY_LABELS: Record<ResourceCategory, string> = {
  evaluate: "Evaluate",
  intel402: "intel402",
  gleif: "GLEIF",
  mcp: "MCP",
  data: "Public data",
  facilitator: "Facilitator",
  mandate: "Mandates & passes",
  directory: "Directory",
};

export function paidResourceCount(resources: DeveloperResource[] = DEVELOPER_RESOURCES): number {
  return resources.filter((resource) => resource.price !== "Free" && !resource.price.startsWith("Free ")).length;
}
