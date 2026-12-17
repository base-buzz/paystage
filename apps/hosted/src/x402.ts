import { paymentMiddleware } from "@x402/hono";
import { x402ResourceServer } from "@x402/hono";
import { HTTPFacilitatorClient } from "@x402/core/server";
import type { FacilitatorClient as CoreFacilitatorClient } from "@x402/core/server";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { createFacilitatorConfig } from "@coinbase/x402";
import { withStaticSupported } from "./facilitator-cache.js";
import type { MiddlewareHandler } from "hono";

export interface FacilitatorAuth {
  apiKeyId: string;
  apiKeySecret: string;
}

export interface X402Config {
  payTo: string;
  price: string;
  network: string;
  /** When true the intel402 routes are not priced at all — the free preview (#intel402-free). */
  freeIntel402?: boolean;
  facilitatorUrl: string;
  facilitatorAuth?: FacilitatorAuth;
}

export interface FacilitatorClient {
  // Minimal shape used by x402ResourceServer; tests can inject a mock.
  [key: string]: unknown;
}

export const PROTECTED_ROUTES = [
  "POST /v1/evaluate_mcp_payment",
  "POST /v1/evaluate_outstanding_auths",
] as const;

/**
 * The x402 client types describe an interface with an index signature, which a class
 * instance does not structurally satisfy even though it implements the same methods.
 * One named alias beats scattering `as never` at each call site, and keeps the cast
 * local rather than at every usage.
 */
type ClientLike = FacilitatorClient & Record<string, unknown>;

export function buildResourceServer(
  cfg: X402Config,
  facilitatorClient?: FacilitatorClient,
): x402ResourceServer {
  let client: FacilitatorClient;
  if (facilitatorClient) {
    // Injected (tests).
    client = facilitatorClient;
  } else if (cfg.facilitatorAuth) {
    // Mainnet: Coinbase CDP facilitator with auth headers.
    const config = createFacilitatorConfig(
      cfg.facilitatorAuth.apiKeyId,
      cfg.facilitatorAuth.apiKeySecret,
    );
    client = new HTTPFacilitatorClient(config as never) as unknown as ClientLike;
  } else {
    // Testnet: x402.org facilitator (no auth).
    client = new HTTPFacilitatorClient({ url: cfg.facilitatorUrl } as never) as unknown as ClientLike;
  }

  // Cache the facilitator's supported-kinds answer at the edge, so a cold isolate
  // does not pay a network round trip on the request path. Injected clients (tests)
  // are left untouched.
  // Cache first (avoids the round trip on a warm colo). The deadline fallback is
  // built but OFF by default: a static supported-kind answer initialised the server
  // and then failed later in the request (500s instead of 503s) because the exact
  // scheme needs fields the facilitator normally supplies. Enable only once that
  // shape is known to be complete.
  // The supported-kinds answer comes from config, not from the facilitator. A burst of
  // cold isolates used to queue behind a discovery round trip and hit the 5s guard;
  // paying is unaffected because verify/settle still delegate to the real client.
  const routed = facilitatorClient
    ? client
    : withStaticSupported(client as object, { network: cfg.network, scheme: "exact" });

  const server = new x402ResourceServer(routed as never);
  server.register(cfg.network as `${string}:${string}`, new ExactEvmScheme());
  return server;
}

/**
 * The input schema an indexer needs to invoke this route.
 *
 * x402scan's spec is explicit: a route with no input schema is listed as non-invocable and skipped.
 * The schema is the request body we already accept, so it is derived from the same shape rather than
 * hand-written twice.
 */
const schemaBase = process.env.PAYSTAGE_PUBLIC_BASE ?? "https://api.paystage.xyz";

function bazaarInfo(summary: string, bodySchema: Record<string, unknown>, outputSchema?: { name: string } & Record<string, unknown>) {
  return {
    /**
     * The extension's own schema says `{ info, schema }` — and we only ever sent `info`, so **every one of our paid routes has been declaring a malformed bazaar
     * extension**, which the middleware warns about on boot. Nobody noticed because a warning is not a failure; #612 is why it surfaced: the missing half is
     * exactly where the answer's shape belongs.
     */
    bazaar: {
      /**
       * The extension's spec requires **both** `info` and `schema`; we only ever sent `info`, so every paid route has been declaring a malformed bazaar extension
       * since the extension was added — warned on boot and never failed, which is why nobody saw it. `schema` describes the *request* the `info` advertises, and an
       * empty object is the truthful one for the query-string intel402 routes.
       */
      schema: { type: "object", properties: {} },
      info: {
        input: {
          type: "http",
          method: "POST",
          bodyType: "json",
          body: bodySchema,
        },
        /**
         * **The schema by reference (#612).** Inlined it pushed the challenge past the 2,048-byte header cap that #484/#494 exist to keep — 2,876 bytes measured — and
         * a header nobody can send is not a published schema. So the challenge carries a URL a buyer can fetch before paying, and `GET /v1/schema/:name` serves the
         * shape. The cap keeps its meaning and the buyer keeps the information.
         */
        output: outputSchema ? { type: "json", outputSchemaUrl: `${schemaBase}/schema/${outputSchema.name}` } : { type: "json" },
      },
    },
    /**
     * Idempotency, advertised so a buyer can actually use it.
     *
     * The dedup logic shipped on 2026-11-19 — `paymentIdentifier` in preflight, seven tests, LIMITS 6b — and no buyer could reach it, because a challenge that does not declare the
     * extension tells a client not to bother sending an id. A capability nobody is told about is not a capability.
     *
     * The declaration follows the x402 payment-identifier extension: the server advertises support here, the client sends a stable id with the payload, and a repeat of an id we have
     * already judged returns `review` rather than a second approval.
     */
    "payment-identifier": {
      required: false,
      description:
        "Send a stable id with a payment and retries of it are deduplicated: a second verdict for the same id inside ten minutes is review, not a second pay.",
      ttl_seconds: 600,
    },
    // Human-readable summary shown by explorers that render it.
    summary,
  };
}

/**
 * Compact descriptions are deliberate (#484): `PAYMENT-REQUIRED` must stay under 2,048
 * bytes (#494), and the verifier statement is worth more to a buyer than indexer prose that
 * repeats itself. Each field below still says what it is.
 */
const PAYMENT_BODY_SCHEMA = {
  type: "object",
  required: ["payment_required", "policy"],
  properties: {
    payment_required: { type: "object", description: "Decoded x402 challenge" },
    policy: { type: "object", description: "Spend policy" },
    agent_id: { type: "string", description: "Optional agent id" },
  },
};

/**
 * **The shape of the answer, published before payment (#612).**
 *
 * A buyer deciding whether to pay for a verdict currently cannot see what a verdict *is*: the challenge says `output: { type: "json" }`, which is a content type,
 * not a shape. `tools.halowerk.com/v1/screenshot` publishes a real `outputSchema` in its challenge (R32), and an agent that has to pay first to learn the schema is
 * buying blind — which is precisely the behaviour this product exists to stop.
 *
 * These two schemas are the shapes `evaluate` and the three `intel402` routes already return. They are written by hand because a generated JSON Schema of a
 * TypeScript union is unreadable in a challenge; the contract is that `evaluate.test.ts` asserts each published property is present in a real response, so the
 * schema cannot drift from the answer it describes.
 */
const VERDICT_OUTPUT_SCHEMA = {
  name: "verdict",
  type: "object",
  required: ["verdict", "reasons"],
  properties: {
    verdict: { type: "string", enum: ["trust", "review", "do_not_trust"] },
    reasons: { type: "array", items: { type: "string" } },
    reason_codes: { type: "array", items: { type: "string" } },
    steps: { type: "array", items: { type: "object" } },
    receipt: { type: "object" },
  },
};

const INTEL_OUTPUT_SCHEMA = {
  name: "intel402",
  type: "object",
  required: ["live"],
  properties: {
    payable: { type: "boolean" },
    live: { type: "boolean" },
    verified_by: { type: "string" },
    last_verified: { type: "string" },
    price_usd: { type: "object" },
    category: { type: "object" },
    notes: { type: "array", items: { type: "string" } },
  },
};

/**
 * The MBIE-derived record's public shape, published before payment. It is the normaliser's
 * contract: identity, dated status/dates, directors, filings, an insolvency event or null, freshness
 * and the licence object the CC-BY condition requires. A `risk` field is deliberately absent —
 * this record alone does not support one honestly.
 */
const NZ_ENTITY_OUTPUT_SCHEMA = {
  name: "nz-entity",
  type: "object",
  required: ["identity", "freshness", "licence"],
  properties: {
    identity: { type: "object" },
    status: { type: ["object", "null"] },
    dates: { type: "object" },
    directors: { type: ["array", "null"], items: { type: "object" } },
    filings: { type: ["array", "null"], items: { type: "object" } },
    insolvencyEvent: { type: ["object", "null"] },
    freshness: { type: "object" },
    provenance: { type: "object" },
    licence: { type: "object" },
    notes: { type: "array", items: { type: "string" } },
    access: { type: "object" },
  },
};

/**
 * The GLEIF resolver's public shape, published before payment. It carries exactly the fields the
 * route promises — LEI, legal name, jurisdiction, registration status, ultimate parent — plus the
 * source object that names the licence, the read date and GLEIF's own fuzzy-match caveat. The
 * refusal shapes (`not_found`, `ambiguous`, `upstream_unavailable`) are documented in the OpenAPI
 * operation; none of them is charged.
 */
const GLEIF_ENTITY_OUTPUT_SCHEMA = {
  name: "gleif-entity",
  type: "object",
  required: ["lei", "legalName", "jurisdiction", "registrationStatus", "ultimateParent", "source", "fetchedAt"],
  properties: {
    lei: { type: "string" },
    legalName: { type: "string" },
    jurisdiction: { type: "string" },
    registrationStatus: { type: "string" },
    ultimateParent: { type: ["object", "null"] },
    ultimateParentStatus: { type: "string" },
    registration: { type: "object" },
    goldenCopyPublishDate: { type: ["string", "null"] },
    source: { type: "object" },
    fetchedAt: { type: "string" },
    cached: { type: "boolean" },
    match: { type: "object" },
    limits: { type: "array", items: { type: "string" } },
    access: { type: "object" },
  },
};

/**
 * A GET challenge. `bazaarInfo` above hardcodes `method: "POST"` because every earlier paid route
 * took a JSON body; this one takes `?id=` and must not advertise a body it does not accept.
 */
function bazaarGetInfo(
  summary: string,
  queryParams: Record<string, unknown>,
  outputSchema: { name: string } & Record<string, unknown>,
) {
  return {
    bazaar: {
      schema: { type: "object", properties: queryParams },
      info: {
        input: { type: "http", method: "GET", queryParams },
        output: { type: "json", outputSchemaUrl: `${schemaBase}/schema/${outputSchema.name}` },
      },
    },
    summary,
  };
}

const NZ_ENTITY_QUERY = {
  id: { type: "string", description: "13-digit NZBN, e.g. 9429036975273" },
};

const GLEIF_ENTITY_QUERY = {
  name: { type: "string", description: "Company legal name, e.g. Microsoft Corporation" },
};

/**
 * The intel402 routes take their input in the query string (`?host=`, `?c=`, `?calls=`), so the
 * body is empty. Declared as an object rather than omitted because the bazaar extension requires
 * an input descriptor, and an empty object is the true one.
 */
const QUERY_ONLY_BODY = {
  type: "object",
  properties: {},
  description: "No body; the input is in the query string (see the OpenAPI operation).",
};

/**
 * Who verifies the payment, by what key, under what terms, and where the result can be
 * re-checked (#484).
 *
 * A 402 can say who *will* verify, which a block explorer cannot: the chain says who
 * settled, afterwards. This is that statement, carried on every accepts[] entry because it
 * describes that entry's payment terms.
 *
 * **It lives in `extra`, not at the top level.** `PaymentRequirements.extra` is the
 * protocol's own extension slot (`Record<string, unknown>` in `@x402/core`), it is merged
 * through `buildPaymentRequirementsFromOptions` and `ExactEvmScheme`, and it survives
 * `structuredClone` on the response path. A sibling key such as `accepts[].verifier` is not
 * in the PaymentRequirements schema; clients that validate the document may drop or reject
 * it, and x402scan-style indexers only read the documented fields.
 *
 * **It states the limit in the challenge.** `covers` says *authority, not delivery or
 * quality*: the gate checks that the payer authorised this payee, asset and amount until a
 * deadline. It does not check whether what was bought was any good. A buyer must not infer
 * more, and a gate that implies more is lying.
 *
 * Values are absolute URLs that resolve on the live deployment:
 *  - `key` — the published receipt JWKS (rotation is additive; receipts name a `kid`);
 *  - `terms` — the human-readable statement on the docs page, same wording as this object;
 *  - `recheck` — the public evidence bundle for a past run, with `?format=receipt` for the
 *    signed receipt. `{id}` is the content-addressed bundle id (SHA-256 of the inputs).
 */
export const VERIFIER_STATEMENT = {
  who: "PayStage",
  key: "https://api.paystage.xyz/.well-known/paystage-receipt-key.json",
  terms: "https://paystage.xyz/docs#verify",
  recheck: "https://api.paystage.xyz/runs/{id}?format=receipt",
  covers:
    "authority, not delivery or quality: it checks the payment was authorised, not that what was bought was any good",
} as const;

/**
 * One payment option with the verifier attached. All paid routes share the shape; a route with its
 * own price (the intel402 routes, 2¢ / 3¢ / 1¢) passes `price`, so the challenge says 20000 atomic
 * USDC rather than the default 2,000. The shape is deliberately identical: a client that already
 * parses one Payment-Required header parses these without a second code path.
 */
function paymentOption(cfg: X402Config, price: string = cfg.price, paymentFlow?: "upfront") {
  return {
    scheme: "exact",
    price,
    network: cfg.network,
    payTo: cfg.payTo,
    extra: {
      verifier: VERIFIER_STATEMENT,
      /**
       * x402 v2's default `authorization` flow is verify -> resource -> settle. That lets a
       * replayed or concurrent signature execute a side-effectful handler before the second
       * settlement is refused on chain (#1525). Side-effectful routes opt into the protocol's
       * `upfront` flow, which settles before the handler runs; a used signature is then
       * rejected by the facilitator before the resource can execute a second time.
       */
      ...(paymentFlow === "upfront" ? { paymentFlow: "upfront" } : {}),
    },
  };
}

/**
 * Paid routes whose handler writes state or has an external effect. They settle before the
 * handler runs (`extra.paymentFlow = "upfront"`), so a replay cannot repeat the effect even
 * when it reaches another isolate that does not share the #978 in-memory replay store.
 *
 * `POST /v1/paid/evaluate_mcp_payment` forwards to the canonical evaluation and writes the same
 * evidence bundle; `POST /v1/intel402/seller` records a paid-demand row.
 */
export const SIDE_EFFECTFUL_PAID_ROUTES = [
  "POST /v1/paid/evaluate_mcp_payment",
  "POST /v1/evaluate_mcp_payment",
  "POST /v1/intel402/seller",
] as const;

/**
 * The paid-only alias (#150).
 *
 * Bazaar indexes an endpoint after it answers a *paid* call, and its crawler arrives with a fresh IP — which our free tier
 * greets with 200. The alias is the same handler with no free path, so an unlabelled caller always gets a 402 and the crawler
 * sees an x402 route. The free tier stays exactly as it is: it is the product, not the bug.
 */
export const PAID_ALIAS = "/v1/paid/evaluate_mcp_payment";

export function buildRoutesConfig(cfg: X402Config) {
  return {
    [`POST ${PAID_ALIAS}`]: {
      accepts: [paymentOption(cfg, cfg.price, "upfront")],
      description: "Paid-only alias",
      mimeType: "application/json",
      extensions: bazaarInfo("Sign this payment?", PAYMENT_BODY_SCHEMA, VERDICT_OUTPUT_SCHEMA),
    },
    "POST /v1/evaluate_mcp_payment": {
      accepts: [paymentOption(cfg, cfg.price, "upfront")],
      description: "Evaluate an MCP payment",
      mimeType: "application/json",
      extensions: bazaarInfo("Sign this payment?", PAYMENT_BODY_SCHEMA, VERDICT_OUTPUT_SCHEMA),
    },
    /**
     * intel402 (#594): three separately priced routes served on this host because intel402.xyz is
     * a Cloudflare Pages project a Worker cannot claim. Prices are set by the site and are not
     * configurable at runtime: a route whose price can drift from the page that quotes it is a
     * route that will quote the wrong price.
     */
    /**
     * Free preview (#intel402-free, 2026-12-03): with the switch on, the three routes are **not in the price table at all**, so the payment middleware
     * never issues a 402 and the handler answers normally. That is deliberately not "charge zero": a zero-priced route still writes a receipt a client
     * would have to reason about, and the free path is meant to be the plain answer.
     */
    ...(cfg.freeIntel402 ? {} : {
    "POST /v1/intel402/seller": {
      accepts: [paymentOption(cfg, "$0.02", "upfront")],
      description: "What is this seller?",
      mimeType: "application/json",
      extensions: bazaarInfo("What is this seller?", QUERY_ONLY_BODY, INTEL_OUTPUT_SCHEMA),
    },
    "POST /v1/intel402/category": {
      accepts: [paymentOption(cfg, "$0.03")],
      description: "What does this category cost?",
      mimeType: "application/json",
      extensions: bazaarInfo("What does this category cost, and is it alive?", QUERY_ONLY_BODY, INTEL_OUTPUT_SCHEMA),
    },
    "POST /v1/intel402/cost": {
      accepts: [paymentOption(cfg, "$0.01")],
      description: "What will N calls cost versus the category median?",
      mimeType: "application/json",
      extensions: bazaarInfo("What will N calls cost here versus the category median?", QUERY_ONLY_BODY, INTEL_OUTPUT_SCHEMA),
    },
    }),
    /**
     * The MBIE-derived record. It is in the x402 route table so the challenge is real, but the
     * route itself answers 503 until `MBIE_PUBLISH_APPROVED=true`; that gate runs before this
     * middleware. The price is exactly $0.05, i.e. 50,000 atomic USDC.
     */
    "GET /v1/nz/entity": {
      accepts: [paymentOption(cfg, "$0.05")],
      description: "One MBIE-derived NZ business entity record",
      mimeType: "application/json",
      extensions: bazaarGetInfo("What is this NZ business?", NZ_ENTITY_QUERY, NZ_ENTITY_OUTPUT_SCHEMA),
    },
    /**
     * The GLEIF name resolver (#731). $0.05 per *resolved* entity, the same price and shape as the
     * other single-record lookup. `not_found`, `ambiguous` and `upstream_unavailable` are answered
     * by the pre-payment middleware, so an unpaid request to an unresolvable name gets a named
     * refusal rather than a 402 for an answer that does not exist.
     */
    "GET /v1/gleif/entity": {
      accepts: [paymentOption(cfg, "$0.05")],
      description: "Resolve a company name to its LEI, jurisdiction and ultimate parent",
      mimeType: "application/json",
      extensions: bazaarGetInfo(
        "Who is this legal entity?",
        GLEIF_ENTITY_QUERY,
        GLEIF_ENTITY_OUTPUT_SCHEMA,
      ),
    },
    "POST /v1/evaluate_outstanding_auths": {
      accepts: [paymentOption(cfg)],
      description: "Evaluate EIP-3009 auths",
      mimeType: "application/json",
      extensions: bazaarInfo(
        "Which outstanding EIP-3009 authorisations need attention?",
        {
          type: "object",
          required: ["auths", "policy"],
          properties: {
            auths: { type: "array", description: "Outstanding authorisations to evaluate" },
            policy: { type: "object", description: "The spend policy to evaluate them against" },
          },
        },
      ),
    },
  };
}

/**
 * The resource server only needs `verify`/`settle`/`getSupported`. The local index-signature
 * type exists for the cast into `x402ResourceServer`; a class instance that implements the
 * package's own `FacilitatorClient` is equally valid input, so accept both rather than
 * forcing every caller to cast.
 */
export type PaymentFacilitatorClient = FacilitatorClient | CoreFacilitatorClient;

export function buildPaymentMiddleware(
  cfg: X402Config,
  facilitatorClient?: PaymentFacilitatorClient,
): MiddlewareHandler {
  const server = buildResourceServer(cfg, facilitatorClient as FacilitatorClient | undefined);
  const routes = buildRoutesConfig(cfg);
  // Workers: do not sync facilitator on start (no long-lived process).
  return paymentMiddleware(
    routes as unknown as Parameters<typeof paymentMiddleware>[0],
    server,
    undefined,
    undefined,
    true,
  );
}
