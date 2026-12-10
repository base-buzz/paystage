import { Hono } from "hono";
import SELLER_DOCUMENT_JSON from "../generated/x402-sellers.generated.json";

/**
 * `/.well-known/x402` — the compatibility discovery document.
 *
 * x402scan's spec reads discovery in this order: OpenAPI, then this file, then falls back to probing a
 * single URL. This is the cheapest of the three and the only one that lists every paid route at once,
 * so an indexer does not have to guess our paths.
 *
 * `resources` is the whole point: a directory that finds one endpoint lists one endpoint. Ours are
 * listed here, and each still has to answer a real 402 to be indexed as payable — this file
 * advertises, it does not vouch.
 */
export const wellKnownRoutes = new Hono();

const BASE = "https://api.paystage.xyz";

const RESOURCES = [
  `${BASE}/v1/evaluate_mcp_payment`,
  `${BASE}/v1/evaluate_outstanding_auths`,
  `${BASE}/mcp`,
  // intel402 (#594): three separately priced intelligence routes. Documented here so an indexer
  // finds all of them from one file; each still has to answer a real 402 to be payable.
  `${BASE}/v1/intel402/seller`,
  `${BASE}/v1/intel402/category`,
  `${BASE}/v1/intel402/cost`,
];

/**
 * #956: the seller list is generated from two committed artefacts, never typed here.
 *
 * `scripts/gen-x402-sellers.mjs` joins `provider-resources.generated.json` (name, host, quoted price,
 * networks) with `market-chain-split-addresses.json` (chain, asset, payTo) and reads the published
 * per-transfer ceiling from `market-observatory.generated.json`. `scripts/check-x402-sellers.mjs`
 * re-derives it and fails on drift; the generated document keeps its own `schema` key out of the
 * top-level x402 document so existing consumers keep reading the same shape.
 */
const { schema: SELLERS_SCHEMA, ...SELLERS } = SELLER_DOCUMENT_JSON as unknown as {
  schema: string;
  generatedAt: string;
  cap: { usd: number };
  count: number;
  sellers: Array<{ name: string; host: string; priceUsd: number; chain: string; asset: string; capUsd: number }>;
  [key: string]: unknown;
};

wellKnownRoutes.get("/.well-known/x402", (c) => {
  // The ownership proof is the receiving address, so an indexer can tie the resource list to an
  // on-chain identity rather than to whoever typed the URL.
  const payTo = (c.env as { PAYSTAGE_PAY_TO?: string } | undefined)?.PAYSTAGE_PAY_TO ?? null;

  return c.json(
    {
      version: 1,
      resources: RESOURCES,
      ...(payTo ? { ownershipProofs: [payTo] } : {}),
      instructions:
        "Each resource answers an x402 v2 challenge in the Payment-Required header. " +
        `${BASE}/mcp is Streamable HTTP and exposes nine read-only tools.`,
      sellersSchema: SELLERS_SCHEMA,
      ...SELLERS,
    },
    200,
    { "cache-control": "public, max-age=3600", "access-control-allow-origin": "*" },
  );
});

/**
 * The three files an agent looks for and we did not serve (#585).
 *
 * Of the 25 largest x402 servers, 2 publish `/SKILL.md`, 2 publish `/v1/capabilities` and 1 publishes `/.well-known/agent-registration.json` — so
 * publishing all three is cheap differentiation, and each answers a different question:
 *
 *  - `/SKILL.md` — what this server is for, in the form an agent's skill loader reads;
 *  - `/v1/capabilities` — the machine list of what it can do, with prices, so a caller can plan without a 402 round-trip;
 *  - `/.well-known/agent-registration.json` — who the operator is, published for completeness with the draft schema. **It is not a discovery mechanism:** no
 *    client we could find fetches it and no directory crawls it (#611), so the honest description is standards-completeness, not "a registry will find you".
 *
 * All three are static and free: they advertise, they do not vouch. A route listed here still has to answer a real 402 to be payable.
 */
const CAPABILITIES = [
  {
    id: "evaluate_mcp_payment",
    method: "POST",
    path: "/v1/evaluate_mcp_payment",
    price_usdc: "0.002",
    answers: "Does this x402 challenge belong to a payee we trust, and may this agent afford it?",
  },
  {
    id: "evaluate_outstanding_auths",
    method: "POST",
    path: "/v1/evaluate_outstanding_auths",
    price_usdc: "0.002",
    answers: "Is there an outstanding ERC-20 / Permit2 / EIP-3009 authorisation that can still be drawn down?",
  },
  {
    id: "mcp",
    method: "POST",
    path: "/mcp",
    price_usdc: "0",
    answers: "The same checks as MCP tools, for an agent that speaks Streamable HTTP instead of REST.",
  },
];

const STATIC_HEADERS = { "cache-control": "public, max-age=3600", "access-control-allow-origin": "*" } as const;

wellKnownRoutes.get("/SKILL.md", (c) =>
  c.text(
    `# PayStage — payment safety for x402 agents

Before your agent signs a payment, ask whether the payee is one it should pay. This server answers that, and answers it with a verdict rather than a score.

## Use it

\`\`\`bash
curl -X POST ${BASE}/v1/evaluate_mcp_payment \\
  -H 'content-type: application/json' \\
  -d '{"x402Version":1,"accepts":[{"scheme":"exact","network":"eip155:8453","asset":"0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913","amount":"10000","payTo":"0x..."}]}'
\`\`\`

The call itself is paid over x402 at **0.002 USDC**. The verdict is one of \`pay\`, \`review\` or \`do_not_pay\`, with the reasons named. A refusal costs
nothing beyond the call.

## What it is not

It is not a seller directory, not a guarantee of delivery, and not advice. Coverage is published: sanctions lists, Circle USDC freezes and a known-drainer
list, plus your own caps and allowlists.

## Machine-readable

- \`${BASE}/v1/capabilities\` — what this server does and what each route costs
- \`${BASE}/.well-known/x402\` — every paid resource, for an indexer
- \`https://paystage.xyz/llms.txt\` — the one-file summary
- \`${BASE}/openapi.json\` — the contract
`,
    200,
    { ...STATIC_HEADERS, "content-type": "text/markdown; charset=utf-8" },
  ),
);

wellKnownRoutes.get("/v1/capabilities", (c) =>
  c.json(
    {
      server: "paystage",
      version: 1,
      description: "Pre-payment checks for x402 agents: payee safety plus the caller's own policy.",
      network: "eip155:8453",
      asset: { symbol: "USDC", address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", decimals: 6 },
      capabilities: CAPABILITIES,
      notes: [
        "Every paid route answers an x402 v2 challenge; prices are per call, in USDC, on Base mainnet.",
        "A verdict is pay | review | do_not_pay with named reasons. review means a human or a stricter policy must decide.",
        "This list is static; the contract is /openapi.json and the paid resources are /.well-known/x402.",
      ],
    },
    200,
    STATIC_HEADERS,
  ),
);

wellKnownRoutes.get("/.well-known/agent-registration.json", (c) =>
  c.json(
    {
      schema: "agent-registration/1",
      name: "PayStage",
      description: "Independent pre-payment checks for x402 agents — payee safety and the buyer's own policy.",
      url: BASE,
      documentation: `${BASE}/SKILL.md`,
      capabilities: `${BASE}/v1/capabilities`,
      paid_resources: `${BASE}/.well-known/x402`,
      operator: { role: "project team", contact: `${BASE}/v1/capabilities` },
      network: "eip155:8453",
      note: "A registry may list these endpoints; none of them is a claim about delivery, only about what the check answers.",
    },
    200,
    STATIC_HEADERS,
  ),
);

/**
 * **The output schemas, fetchable before payment (#612).**
 *
 * The challenge carries a URL rather than the document, because inlining pushed the `PAYMENT-REQUIRED` header to 2,876 bytes against a 2,048-byte cap. These are the
 * shapes the paid answers take, stated once here and referenced from every paid route's `output.outputSchemaUrl`, so a buyer can plan a call without buying one to
 * find out what it returns.
 */
const OUTPUT_SCHEMAS: Record<string, unknown> = {
  verdict: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "PayStage verdict",
    type: "object",
    required: ["verdict", "reasons"],
    properties: {
      verdict: { type: "string", enum: ["trust", "review", "do_not_trust"], description: "`review` means the checks could not settle it — not a soft yes." },
      reasons: { type: "array", items: { type: "string" }, description: "One sentence per rule that fired, in the order they ran." },
      reason_codes: { type: "array", items: { type: "string" }, description: "Machine-readable rule names alongside the prose." },
      steps: { type: "array", items: { type: "object" }, description: "Each check and its outcome." },
      receipt: { type: "object", description: "Signed receipt: what was checked, against which lists, at when." },
    },
  },
  intel402: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "intel402 seller/category/cost answer",
    type: "object",
    required: ["live"],
    properties: {
      payable: { type: "boolean", description: "A probed endpoint answered a valid x402 challenge on the verified date. Omitted when unmeasured." },
      payable_checked: { type: "object", description: "The field checked, its meaning, the date." },
      live: { type: "boolean" },
      verified_by: { type: "string" },
      last_verified: { type: "string" },
      price_usd: { type: "object" },
      category: { type: "object" },
      notes: { type: "array", items: { type: "string" }, description: "Comparisons and named unknowns — never blanks." },
    },
  },
  "gleif-entity": {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "GLEIF legal-entity resolution",
    type: "object",
    required: ["lei", "legalName", "jurisdiction", "registrationStatus", "ultimateParent", "source", "fetchedAt"],
    properties: {
      query: { type: "string", description: "The name as sent, echoed." },
      lei: { type: "string", description: "20-character Legal Entity Identifier exactly as GLEIF publishes it." },
      legalName: { type: "string", description: "GLEIF's legal name for the record, not the query." },
      jurisdiction: { type: "string", description: "ISO 3166-1/3166-2 jurisdiction code GLEIF reports for the entity." },
      registrationStatus: { type: "string", description: "GLEIF registration status, e.g. ISSUED, LAPSED, RETIRED." },
      ultimateParent: {
        type: ["object", "null"],
        description: "GLEIF's reported ultimate parent, or null when none is published. Never inferred.",
      },
      ultimateParentStatus: {
        type: "string",
        enum: ["resolved", "reporting_exception", "none_reported", "not_published"],
        description: "Why ultimateParent is null when it is: a GLEIF reporting exception is not 'no parent'.",
      },
      registration: { type: "object", description: "GLEIF's dated registration fields, as published." },
      goldenCopyPublishDate: { type: ["string", "null"], description: "GLEIF's Golden Copy publish date, not this call's date." },
      source: { type: "object", description: "Licence (CC0 1.0), licence sentence, rate-limit sentence and read dates, with URLs." },
      fetchedAt: { type: "string", description: "When this host read the record; a cached answer can be up to 24h old." },
      cached: { type: "boolean" },
      match: { type: "object", description: "How the record was matched: exact normalised legal name, never a fuzzy score." },
      limits: { type: "array", items: { type: "string" }, description: "What this answer does not claim." },
      access: { type: "object", description: "Price paid, network, and the free-tier state when the call was free." },
    },
  },
};

wellKnownRoutes.get("/schema/:name", (c) => {
  const name = c.req.param("name").replace(/\.json$/, "");
  const schema = OUTPUT_SCHEMAS[name];
  if (!schema) return c.json({ error: "unknown_schema", available: Object.keys(OUTPUT_SCHEMAS) }, 404);
  return c.json(schema, 200, STATIC_HEADERS);
});
