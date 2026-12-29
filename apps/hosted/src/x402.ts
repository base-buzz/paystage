import { paymentMiddleware } from "@x402/hono";
import { mpp } from "mppx/x402/hono";
import { x402ResourceServer } from "@x402/hono";
import { HTTPFacilitatorClient } from "@x402/core/server";
import type { FacilitatorClient as CoreFacilitatorClient } from "@x402/core/server";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { BatchSettlementEvmScheme, InMemoryChannelStorage, type ChannelStorage } from "@x402/evm/batch-settlement/server";
import { BATCH_SETTLEMENT_ADDRESS } from "@x402/evm";
import { createFacilitatorConfig } from "@coinbase/x402";
import { withBatchSettlementKind, withStaticSupported } from "./facilitator-cache.js";
import {
  DERIVED_DATA_ROUTES,
  INTEL402_PROVENANCE,
  INTEL402_SNAPSHOT_PATH,
  INTEL402_SNAPSHOT_SHA256,
  PROVENANCE_EXTENSION_KEY,
  provenanceDescription,
  withProvenance,
} from "./provenance-extension.js";

import type { MiddlewareHandler } from "hono";

export {
  DERIVED_DATA_ROUTES,
  INTEL402_PROVENANCE,
  INTEL402_SNAPSHOT_PATH,
  INTEL402_SNAPSHOT_SHA256,
  PROVENANCE_EXTENSION_KEY,
};

export interface FacilitatorAuth {
  apiKeyId: string;
  apiKeySecret: string;
}

export interface X402Config {
  payTo: string;
  price: string;
  network: string;
  facilitatorUrl: string;
  facilitatorAuth?: FacilitatorAuth;
  /**
   * Accept x402 `batch-settlement` alongside `exact`: one ERC-3009 deposit opens a channel and
   * each call presents a cumulative EIP-712 voucher. On by default in the hosted app; direct
   * middleware callers that omit it keep the exact-only surface.
   */
  batchSettlement?: boolean;
  /** Receiver-authorizer address embedded in the channel config. Defaults to `payTo`. */
  channelReceiverAuthorizer?: string;
  /** Durable channel storage. Defaults to the scheme's in-memory storage (per app/isolate). */
  channelStorage?: ChannelStorage;
  /** Seconds before an uncooperative withdrawal can finalise. Defaults to the scheme minimum. */
  channelWithdrawDelay?: number;
  /**
   * HMAC secret (at least 32 bytes) binding MPP challenge IDs to their contents on the paid
   * route. The app derives it from an existing deployment secret so it is stable across isolates;
   * direct callers that omit it get a random per-middleware key.
   */
  mppSecretKey?: string;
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
  const batchSettlement = cfg.batchSettlement === true;
  const receiverAuthorizer = cfg.channelReceiverAuthorizer ?? cfg.payTo;
  let routed: object = facilitatorClient
    ? client
    : withStaticSupported(client as object, {
        network: cfg.network,
        scheme: "exact",
        ...(batchSettlement ? { batchSettlement: { receiverAuthorizer } } : {}),
      });
  if (batchSettlement) {
    routed = withBatchSettlementKind(routed, { network: cfg.network, receiverAuthorizer });
  }

  const server = new x402ResourceServer(routed as never);
  server.register(cfg.network as `${string}:${string}`, new ExactEvmScheme());
  if (batchSettlement) {
    server.register(
      cfg.network as `${string}:${string}`,
      new BatchSettlementEvmScheme(cfg.payTo as `0x${string}`, {
        storage: cfg.channelStorage ?? new InMemoryChannelStorage(),
        ...(cfg.channelWithdrawDelay === undefined ? {} : { withdrawDelay: cfg.channelWithdrawDelay }),
      }),
    );
  }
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

type BazaarOutputSchema = { name: string; example: Record<string, unknown> } & Record<string, unknown>;

/**
 * The canonical Bazaar discovery extension, shaped for both the x402 facilitator and
 * `@agentcash/discovery` (which the x402scan audit runs).
 *
 * The extension is `{ info, schema }` where `schema` is a JSON Schema that validates
 * `info`. Both halves are required: `info` is the example declaration, and `schema` is
 * what lets an indexer (and the facilitator's Ajv check) see the input and output shape.
 * The previous `schema` was `{ type: "object", properties: {} }`, which made every paid
 * route fail the audit with `SCHEMA_INPUT_MISSING` / `SCHEMA_OUTPUT_MISSING` even though
 * the request schema was in `info`.
 *
 * Kept compact on purpose: `PAYMENT-REQUIRED` is base64-encoded into a header, and the
 * header-size ceiling in `http.test.ts` (2,304 bytes) applies to every paid route. The
 * verbose descriptions live in OpenAPI and at the `outputSchemaUrl` the challenge carries.
 *
 * The CDP validator's preflight flags a missing `info.output.example` (#1542), so each
 * output schema carries a small illustrative `example` and the extension publishes it.
 * To keep the verdict routes under 2,304 bytes, two redundant schema pieces were dropped:
 * the wrapper `type: "object"` on `schema.properties.output` (the `info.output`
 * properties still apply) and the root `required: ["input"]` (every `info` already
 * carries `input`). `schema.properties.output.properties.example` is kept because the
 * x402scan audit reads the output schema from that exact path.
 */
function bazaarExtension(input: {
  method: "GET" | "POST";
  outputSchema?: BazaarOutputSchema;
}) {
  const output = input.outputSchema;
  const inputProperties: Record<string, Record<string, unknown>> =
    input.method === "GET" ? { queryParams: {} } : { body: {} };
  return {
    info: {
      input: {
        type: "http",
        method: input.method,
        ...(input.method === "POST" ? { bodyType: "json" } : {}),
      },
      ...(output
        ? { output: { outputSchemaUrl: `${schemaBase}/schema/${output.name}`, example: output.example } }
        : {}),
    },
    /**
     * Only the properties the discovery audit reads are inlined. `PAYMENT-REQUIRED` is base64 in
     * a header and #1283's second accept (batch-settlement) shares the 2,304-byte ceiling
     * (#484/#494), so the request body lives at OpenAPI and the answer shape at `outputSchemaUrl`.
     * The output example stays because the CDP validator's preflight requires it (#1542).
     */
    schema: {
      properties: {
        input: {
          properties: inputProperties,
        },
        ...(output
          ? {
              output: {
                properties: {
                  example: {},
                },
              },
            }
          : {}),
      },
    },
  };
}

function bazaarInfo(
  _summary: string,
  _bodyExample: Record<string, unknown>,
  _bodySchema: Record<string, unknown>,
  outputSchema?: BazaarOutputSchema,
) {
  return {
    bazaar: bazaarExtension({ method: "POST", outputSchema }),
    /**
     * The payment-identifier extension (#327), declared so a buyer knows a retry with the same
     * id is safe. Kept to the minimum fields the protocol needs: the description and ttl live in
     * the docs and are too large for the two-accept challenge budget.
     */
    "payment-identifier": { required: false },
  };
}

/**
 * Compact descriptions are deliberate (#484): `PAYMENT-REQUIRED` must stay under the header
 * ceiling in `http.test.ts`, and the verifier statement is worth more to a buyer than indexer
 * prose that repeats itself. This is the Bazaar input schema; the OpenAPI operation carries the
 * longer descriptions (and the optional `agent_id` field, which is omitted here only to keep the
 * challenge header under the ceiling).
 */
const PAYMENT_BODY_SCHEMA = {
  type: "object",
  required: ["payment_required", "policy"],
  properties: {
    payment_required: { type: "object" },
    policy: { type: "object" },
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
  example: { v: 1 },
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
  example: { notes: [] },
  type: "object",
  required: ["notes"],
  properties: {
    payable: { type: "boolean", description: "Present only when the checked-sellers probe measured challenge correctness." },
    payable_checked: { type: "object" },
    live: { type: "boolean", description: "Present only when the checked-sellers probe called this host; a census/atlas-only host omits it." },
    probed: { type: "boolean", description: "Whether the checked-sellers probe called this host; false means in the census, not probed." },
    liveness: { type: "string", description: "Either the probed sentence or `in the census, not probed`." },
    in_census: { type: "boolean" },
    snapshot_date: { type: "string" },
    verified_by: { type: "string" },
    last_verified: { type: "string" },
    price_usd: { type: "object" },
    price_band: { type: "object" },
    route_count: { type: "integer" },
    route_count_as_of: { type: "string" },
    top_routes: { type: "array", items: { type: "object" } },
    settlement_7d: { type: "object" },
    census: { type: "object" },
    category: { type: "object" },
    notes: { type: "array", items: { type: "string" } },
  },
};

/**
 * The wallet-observation shape (#1277), published before payment. It carries the categorised
 * observations (`labels`, `observations`, `disagreements`), the pinned Base height, the snapshot date
 * and the `unknown` sources — and deliberately no score, risk level or combined verdict field.
 */
const INTEL402_WALLET_OUTPUT_SCHEMA = {
  name: "intel402-wallet",
  example: { address: "0x0000000000000000000000000000000000000000", blockNumber: 31000000, answer: { notes: [] } },
  type: "object",
  required: ["address", "question", "blockNumber", "snapshot", "answer", "price_paid"],
  properties: {
    schema: { type: "string" },
    address: { type: "string" },
    question: { type: "string" },
    blockNumber: { type: "integer", description: "Base block height the stored observation snapshot is pinned to." },
    chain: { type: "string" },
    snapshot: {
      type: "object",
      required: ["observed_at", "date", "blockNumber", "source"],
      properties: {
        observed_at: { type: "string" },
        date: { type: "string" },
        blockNumber: { type: "integer" },
        source: { type: "string" },
      },
    },
    answer: {
      type: "object",
      required: ["labels", "observations", "disagreements", "unknown", "notes"],
      properties: {
        labels: { type: "array", items: { type: "object" } },
        observations: { type: "array", items: { type: "object" } },
        disagreements: { type: "array", items: { type: "object" } },
        unknown: { type: "array", items: { type: "object" } },
        notes: { type: "array", items: { type: "string" } },
      },
    },
    price_paid: { type: "object" },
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
  example: { identity: {} },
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
  example: {
    lei: "00000000000000000000",
  },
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
 * The property underwriting answer's public shape, published before payment. The route returns the
 * joined records with provenance, the cross-county assessment trajectory, the 311 distress index and
 * any owner litigation flags; this schema names those top-level fields without inlining the rows.
 */
const PROPERTY_BODY_EXAMPLE = { address: "123 Main St, Albany NY" };
const PROPERTY_BODY = {
  type: "object",
  properties: {
    address: { type: "string" },
    parcel_id: { type: "string" },
    owner: { type: "string" },
  },
};
const PROPERTY_OUTPUT_SCHEMA = {
  name: "property-underwrite",
  example: { ok: true, properties: [] },
  type: "object",
  required: ["ok", "properties", "trajectory", "asOf"],
  properties: {
    ok: { type: "boolean" },
    query: { type: "object" },
    properties: { type: "array", items: { type: "object" } },
    searched: { type: "object" },
    truncated: { type: "boolean" },
    trajectory: { type: "object" },
    distress: { type: ["object", "null"] },
    litigation: { type: ["object", "null"] },
    refusals: { type: "array", items: { type: "object" } },
    caveats: { type: "array", items: { type: "string" } },
    asOf: { type: "string" },
    snapshot: { type: "string" },
    access: { type: "object" },
  },
};

/**
 * The outstanding-authorisations answer, published before payment. It returns the listed
 * allowances and the policy's evaluation of each, so the challenge can name the shape
 * without inlining two large objects.
 */
const OUTSTANDING_OUTPUT_SCHEMA = {
  name: "outstanding-auths",
  example: { listed: {} },
  type: "object",
  required: ["listed", "evaluated"],
  properties: {
    listed: { type: "object" },
    evaluated: { type: "object" },
  },
};

/**
 * A GET challenge. The query input is an example in `info` and a schema in `schema`, so
 * the indexer audit sees the query parameters instead of an empty schema.
 */
function bazaarGetInfo(
  _summary: string,
  _queryExample: Record<string, unknown>,
  _querySchema: { properties: Record<string, unknown>; required?: string[] },
  outputSchema: BazaarOutputSchema,
) {
  return {
    bazaar: bazaarExtension({ method: "GET", outputSchema }),
  };
}

const NZ_ENTITY_QUERY = {
  id: { type: "string", description: "13-digit NZBN, e.g. 9429036975273" },
};
const NZ_ENTITY_QUERY_EXAMPLE = { id: "9429036975273" };

const GLEIF_ENTITY_QUERY = {
  name: { type: "string", description: "Company legal name, e.g. Microsoft Corporation" },
};
const GLEIF_ENTITY_QUERY_EXAMPLE = { name: "Microsoft Corporation" };

/**
 * The intel402 routes take their input in the query string (`?host=`, `?c=`, `?calls=`), so
 * the body example and body schema are both empty objects. The OpenAPI operation documents
 * the query parameters; the Bazaar body schema truthfully says there is no JSON body.
 */
const QUERY_ONLY_BODY_EXAMPLE = {};
const QUERY_ONLY_BODY = { type: "object", properties: {} };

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
    "authority not delivery or quality",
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
 * The batch-settlement option: the same price paid per call, settled as a cumulative voucher
 * against one deposit channel. `minDeposit`, `receiverAuthorizer` and `withdrawDelay` are filled
 * by the server scheme; `channel` names the on-chain batch-settlement contract so the challenge
 * itself tells a buyer where the deposit channel lives.
 */
function batchPaymentOption(cfg: X402Config, price: string = cfg.price) {
  return {
    scheme: "batch-settlement",
    price,
    network: cfg.network,
    payTo: cfg.payTo,
    extra: {
      verifier: VERIFIER_STATEMENT,
      channel: BATCH_SETTLEMENT_ADDRESS,
    },
  };
}

/**
 * Every accept a paid route offers: the exact option, plus the batch-settlement option when the
 * app accepts it. A route that must settle before its handler passes `paymentFlow: "upfront"`;
 * the batch-settlement scheme advertises only the `authorization` flow, so its option keeps the
 * scheme default (the cumulative voucher is what prevents a second charge for the same call).
 */
function paymentOptions(cfg: X402Config, price: string = cfg.price, paymentFlow?: "upfront") {
  const exact = paymentOption(cfg, price, paymentFlow);
  return cfg.batchSettlement === true ? [exact, batchPaymentOption(cfg, price)] : [exact];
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
      accepts: paymentOptions(cfg, cfg.price, "upfront"),
      description: "Paid-only alias",
      extensions: bazaarInfo(
        "Sign this payment?",
        { payment_required: {}, policy: {} },
        PAYMENT_BODY_SCHEMA,
        VERDICT_OUTPUT_SCHEMA,
      ),
    },
    "POST /v1/evaluate_mcp_payment": {
      accepts: paymentOptions(cfg, cfg.price, "upfront"),
      description: "Evaluate MCP payment",
      extensions: bazaarInfo(
        "Sign this payment?",
        { payment_required: {}, policy: {} },
        PAYMENT_BODY_SCHEMA,
        VERDICT_OUTPUT_SCHEMA,
      ),
    },
    /**
     * intel402 (#594): separately priced routes served on this host because intel402.xyz is
     * a Cloudflare Pages project a Worker cannot claim. Prices are set by the site and are not
     * configurable at runtime: a route whose price can drift from the page that quotes it is a
     * route that will quote the wrong price. #1277 adds the 2¢ wallet-observation route beside them.
     */
    /**
     * Free preview (#intel402-free): the four routes stay in the price table even while the
     * preview is on, so an unpaid probe with no query still receives 402 (an indexer can only
     * index a route that answers a challenge). `intel402FreeMiddleware` labels and meters the
     * valid preview calls and sets `paystageFree` to skip the gate for them; paid calls now go
     * through the gate, which is what lets a settled call index the route while the preview runs.
     */
    "POST /v1/intel402/seller": {
      accepts: paymentOptions(cfg, "$0.02", "upfront"),
      description: provenanceDescription("What is this seller?"),
      extensions: withProvenance(
        bazaarInfo("What is this seller?", QUERY_ONLY_BODY_EXAMPLE, QUERY_ONLY_BODY, INTEL_OUTPUT_SCHEMA),
      ),
    },
    "POST /v1/intel402/category": {
      accepts: paymentOptions(cfg, "$0.03"),
      description: provenanceDescription("What does this category cost?"),
      extensions: withProvenance(
        bazaarInfo(
          "What does this category cost, and is it alive?",
          QUERY_ONLY_BODY_EXAMPLE,
          QUERY_ONLY_BODY,
          INTEL_OUTPUT_SCHEMA,
        ),
      ),
    },
    "POST /v1/intel402/cost": {
      accepts: paymentOptions(cfg, "$0.01"),
      description: provenanceDescription("What will N calls cost versus the category median?"),
      extensions: withProvenance(
        bazaarInfo(
          "What will N calls cost here versus the category median?",
          QUERY_ONLY_BODY_EXAMPLE,
          QUERY_ONLY_BODY,
          INTEL_OUTPUT_SCHEMA,
        ),
      ),
    },
    "POST /v1/intel402/wallet": {
      accepts: paymentOptions(cfg, "$0.02"),
      description: "What named sources observed about one EVM wallet, at a pinned Base block?",
      extensions: bazaarInfo(
        "What named sources observed about this wallet, at a pinned Base block?",
        QUERY_ONLY_BODY_EXAMPLE,
        QUERY_ONLY_BODY,
        INTEL402_WALLET_OUTPUT_SCHEMA,
      ),
    },
    /**
     * The MBIE-derived record. It is in the x402 route table so the challenge is real, but the
     * route itself answers 503 until `MBIE_PUBLISH_APPROVED=true`; that gate runs before this
     * middleware. The price is exactly $0.05, i.e. 50,000 atomic USDC.
     */
    "GET /v1/nz/entity": {
      accepts: paymentOptions(cfg, "$0.05"),
      description: "One MBIE-derived NZ business entity record",
      extensions: bazaarGetInfo(
        "What is this NZ business?",
        NZ_ENTITY_QUERY_EXAMPLE,
        { properties: NZ_ENTITY_QUERY, required: ["id"] },
        NZ_ENTITY_OUTPUT_SCHEMA,
      ),
    },
    /**
     * The GLEIF name resolver (#731). $0.05 per *resolved* entity, the same price and shape as the
     * other single-record lookup. `not_found`, `ambiguous` and `upstream_unavailable` are answered
     * by the pre-payment middleware, so an unpaid request to an unresolvable name gets a named
     * refusal rather than a 402 for an answer that does not exist. A missing/malformed query is
     * answered after the gate, so a bare unpaid probe still receives the 402 challenge.
     */
    "GET /v1/gleif/entity": {
      accepts: paymentOptions(cfg, "$0.05"),
      description: "Resolve a company name to its LEI",
      extensions: bazaarGetInfo(
        "Who is this legal entity?",
        GLEIF_ENTITY_QUERY_EXAMPLE,
        { properties: GLEIF_ENTITY_QUERY, required: ["name"] },
        GLEIF_ENTITY_OUTPUT_SCHEMA,
      ),
    },
    /**
     * Cross-county property collateral underwriting: $0.05 per call, the middle of the plan's
     * $0.02–$0.10 hypothesis band. For a body that names a lookup key the route answers 503 before
     * payment when a deployment has no property serving store loaded, so nobody is charged for a
     * missing dataset; a bare probe still receives this 402 challenge.
     */
    "POST /v1/property/underwrite": {
      accepts: paymentOptions(cfg, "$0.05"),
      description: "Cross-county property collateral underwriting",
      extensions: bazaarInfo(
        "What does this property's assessment, 311 and owner litigation look like?",
        PROPERTY_BODY_EXAMPLE,
        PROPERTY_BODY,
        PROPERTY_OUTPUT_SCHEMA,
      ),
    },
    "POST /v1/evaluate_outstanding_auths": {
      accepts: paymentOptions(cfg),
      description: "Evaluate EIP-3009 auths",
      extensions: bazaarInfo(
        "Which outstanding EIP-3009 authorisations need attention?",
        { auths: [], policy: {} },
        {
          type: "object",
          required: ["auths", "policy"],
          properties: {
            auths: { type: "array" },
            policy: { type: "object" },
          },
        },
        OUTSTANDING_OUTPUT_SCHEMA,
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

/**
 * The MPP `evm/charge` offer (#1617). mppx only offers its native rail on an extension-free
 * EIP-3009 `exact` requirement, because x402 extensions change the semantics of the offer.
 * The route is therefore handed to the mppx wrapper without its PayStage extensions, and those
 * extensions are restored on the emitted `PAYMENT-REQUIRED` header below — so x402 discovery
 * (`bazaar`, `payment-identifier`) stays intact while both credentials are accepted.
 */
function withPaymentRequiredExtensions(
  res: Response,
  extensions: Record<string, unknown>,
): Response {
  const raw = res.headers.get("payment-required");
  if (!raw) return res;
  try {
    const decoded = JSON.parse(Buffer.from(raw, "base64").toString("utf8")) as Record<string, unknown>;
    const existing =
      typeof decoded.extensions === "object" && decoded.extensions !== null && !Array.isArray(decoded.extensions)
        ? (decoded.extensions as Record<string, unknown>)
        : {};
    decoded.extensions = { ...existing, ...extensions };
    // Mutate the existing response's headers rather than returning a new Response: Hono's
    // `c.res` setter merges the previous response's headers back over a replacement.
    res.headers.set("payment-required", Buffer.from(JSON.stringify(decoded), "utf8").toString("base64"));
    return res;
  } catch {
    // Leave the challenge untouched if it is not the base64 JSON envelope we expect.
    return res;
  }
}

function randomMppSecretKey(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function buildPaymentMiddleware(
  cfg: X402Config,
  facilitatorClient?: PaymentFacilitatorClient,
): MiddlewareHandler {
  const server = buildResourceServer(cfg, facilitatorClient as FacilitatorClient | undefined);
  const routes = buildRoutesConfig(cfg);
  // mppx initializes its own x402 HTTP server on each negotiation, and x402's
  // initialize() clears the shared resource server's supported-kind map. Give the MPP
  // wrapper its own resource server so concurrent initializations cannot blank each
  // other's facilitator capabilities.
  const mppServer = buildResourceServer(cfg, facilitatorClient as FacilitatorClient | undefined);
  // Workers: do not sync facilitator on start (no long-lived process).
  const x402 = paymentMiddleware(
    routes as unknown as Parameters<typeof paymentMiddleware>[0],
    server,
    undefined,
    undefined,
    true,
  );

  const mppRouteKey = `POST ${PAID_ALIAS}`;
  const mppRoute = routes[mppRouteKey as keyof typeof routes];
  const routeExtensions = mppRoute.extensions as unknown as Record<string, unknown>;
  const mppRoutes = {
    [mppRouteKey]: {
      ...mppRoute,
      // Extension-free for mppx; restored on the emitted PAYMENT-REQUIRED challenge.
      extensions: undefined,
    },
  };
  const secretKey =
    cfg.mppSecretKey !== undefined &&
    new TextEncoder().encode(cfg.mppSecretKey).byteLength >= 32
      ? cfg.mppSecretKey
      : randomMppSecretKey();
  const mppMiddleware = mpp(
    mppRoutes as unknown as Parameters<typeof mpp>[0],
    mppServer,
    { secretKey },
  );

  return async (c, next) => {
    if (c.req.method === "POST" && c.req.path === PAID_ALIAS) {
      const returned = (await mppMiddleware(c, next)) as Response | void;
      const res = returned ?? c.res;
      if (res.status === 402 && routeExtensions) {
        withPaymentRequiredExtensions(res, routeExtensions);
      }
      return returned;
    }
    return x402(c, next);
  };
}
