import { Hono } from "hono";
import { X402_BASE, buildX402Discovery } from "../x402-discovery.js";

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
 *
 * #957: the document is assembled by `x402-discovery.ts`, the same builder the apex route calls. The
 * apex used to keep a hand-written three-resource copy; one builder is what makes "two hosts, one
 * document" true rather than documented.
 */
export const wellKnownRoutes = new Hono();

const BASE = X402_BASE;

wellKnownRoutes.get("/.well-known/x402", (c) => {
  // The ownership proof is the receiving address, so an indexer can tie the resource list to an
  // on-chain identity rather than to whoever typed the URL.
  const payTo = (c.env as { PAYSTAGE_PAY_TO?: string } | undefined)?.PAYSTAGE_PAY_TO ?? null;

  return c.json(buildX402Discovery({ payTo }), 200, {
    "cache-control": "public, max-age=3600",
    "access-control-allow-origin": "*",
  });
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
    required: ["notes"],
    properties: {
      payable: { type: "boolean", description: "A probed endpoint answered a valid x402 challenge on the verified date. Omitted when unmeasured." },
      payable_checked: { type: "object", description: "The field checked, its meaning, the date." },
      live: { type: "boolean", description: "Present only when the checked-sellers probe called this host; a census/atlas-only host omits it." },
      probed: { type: "boolean", description: "Whether the checked-sellers probe called this host; false means in the census, not probed." },
      liveness: { type: "string", description: "Either the probed sentence or `in the census, not probed`." },
      in_census: { type: "boolean" },
      snapshot_date: { type: "string" },
      verified_by: { type: "string" },
      last_verified: { type: "string" },
      price_usd: { type: "object" },
      price_band: { type: "object", description: "Advertised per-call price distribution from the tools atlas." },
      route_count: { type: "integer", description: "Published route total from the tools atlas, when the host is in it." },
      route_count_as_of: { type: "string" },
      top_routes: { type: "array", items: { type: "object" }, description: "Sample of the host's routes, highest advertised price first." },
      settlement_7d: { type: "object" },
      census: { type: "object" },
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
