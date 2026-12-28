import { Hono } from "hono";

/**
 * `GET /openapi.json` — x402scan's first-choice discovery path.
 *
 * Their spec reads OpenAPI before `/.well-known/x402`, and marks the well-known file a compatibility
 * fallback. Ours returned a valid document there and their register form still said "No discovery
 * document found", so this is the format they actually check: `x-payment-info` per paid operation,
 * a declared 402 response, and pricing in USD.
 *
 * It is also better for humans and agents than a bespoke file — an OpenAPI document can be loaded into
 * any client, and the request schema is the same one the route accepts.
 *
 * ## The document covers both surfaces
 *
 * **The paid surface** is eight operations, each carrying `x-payment-info` plus a declared 402:
 * `/v1/evaluate_mcp_payment`, `/v1/paid/evaluate_mcp_payment` (the always-challenging alias),
 * `/v1/evaluate_outstanding_auths`, `/v1/gleif/entity` (GET, 5¢), plus intel402's `/v1/intel402/seller`
 * (2¢), `/v1/intel402/category` (3¢), `/v1/intel402/cost` (1¢) and `/v1/intel402/wallet` (2¢). Those are the operations x402scan
 * indexes, and their detail is kept deliberately richer than the rest. The paid list is compared to
 * `/.well-known/x402` by `apps/hosted/tests/discovery-parity.test.ts`.
 *
 * **Everything else is a free, public route**: facilitator discovery and verification (`/supported`,
 * `/verify`, `/settle`), read-only records (`/runs/:id`, `/wallets/:address`, `/v1/mandate/:serial`,
 * `/v1/public/rollup`, `/v1/public/status`, `/v1/public/chain.json`, `/v1/deny-list`, the example receipt/key), the
 * bearer-token-gated mandate writes (`POST /v1/mandate`, `POST /v1/mandate/:serial/revoke`), the
 * telemetry collector (`/v1/guard-verdict`), the testnet faucet, the two MCP transports, `/health`, and
 * this document. None of them is payable and none declares `x-payment-info`; a caller that needs a
 * verdict either uses the free tier or one of the paid operations above.
 *
 * The path list is checked against the routes `apps/hosted/src/app.ts` actually serves by
 * `scripts/check-openapi-parity.mjs`, which reuses the same derivation as `check-route-docs.mjs`.
 */

export const openapiRoutes = new Hono();

const PRICE = "0.002";
const NETWORK = "eip155:8453";

const PAYMENT_BODY = {
  type: "object",
  required: ["payment_required", "policy"],
  properties: {
    payment_required: { type: "object", description: "The decoded x402 challenge being considered" },
    policy: { type: "object", description: "The spend policy to evaluate it against" },
    agent_id: { type: "string", description: "Optional agent identifier for per-agent budgets" },
    mandate: {
      type: "object",
      description:
        "Optional scoped, revocable authority (#473). Supply the signed envelope and any verified revocation statements; a revoked serial refuses the payment with `accept.mandate.revoked`.",
      properties: {
        mandate: { type: "object", description: "The signed mandate envelope" },
        history: { type: "array", description: "Settled payments inside the window, for the rolling total" },
        revocations: { type: "array", description: "Verified revocation statements naming the serial" },
      },
      required: ["mandate"],
    },
    vouchguard_pass: {
      type: "string",
      format: "uuid",
      description:
        "Optional VouchGuard pass id (#1079). The evaluator reads the issuer's `vouchguard_passes` row; a revoked pass refuses with `accept.vouchguard_pass.revoked` and a reason naming the revocation time.",
    },
  },
} as const;

/**
 * The error shape, as a schema — RFC 9457 plus the fields an agent needs to recover (#problem-details).
 *
 * Documented here rather than only implemented, because an agent reads this document before its first call: a 400 with
 * no declared schema is a 400 the client library will surface as an opaque string.
 */
const PROBLEM_SCHEMA = {
  type: "object",
  required: ["type", "title", "status", "detail", "error", "is_retriable"],
  properties: {
    type: { type: "string", format: "uri", description: "A URL naming this error class, e.g. https://paystage.xyz/errors/invalid_json" },
    title: { type: "string", description: "Short summary, safe to show a human" },
    status: { type: "integer", description: "The HTTP status, repeated in the body" },
    detail: { type: "string", description: "What went wrong, specific to this request" },
    error: { type: "string", description: "Stable machine name for the error class; safe to switch on" },
    is_retriable: {
      type: "boolean",
      description:
        "Whether retrying the SAME request could ever succeed. False for wrong input — fix the field named below instead of retrying.",
    },
    retry_after_seconds: {
      type: "integer",
      description: "Present only when is_retriable is true. Wait this long, then retry.",
    },
    field: { type: "string", description: "The request parameter that caused the failure, when there is one" },
    fix: { type: "string", description: "The change to make in the next call, in the imperative" },
    instance: { type: "string", description: "The request id, so a report can be matched to a log line" },
  },
  examples: [
    {
      type: "https://paystage.xyz/errors/missing_payment_required",
      title: "payment_required is required",
      status: 400,
      detail: "The body has no payment_required object, so there is no payment to judge.",
      error: "missing_payment_required",
      is_retriable: false,
      field: "payment_required",
      fix: "Pass the decoded x402 challenge: the object a server returned under `accepts` in its 402 response.",
    },
  ],
} as const;

const VERDICT_SCHEMA = {
  type: "object",
  properties: {
    decision: { type: "string", enum: ["pay", "review", "do_not_pay"] },
    reasons: { type: "array", items: { type: "string" } },
    acceptResults: { type: "array", items: { type: "object" } },
    summary: { type: "string" },
  },
} as const;

/** A response carrying `application/problem+json` and a description specific to the route. */
function problem(description: string) {
  return { description, content: { "application/problem+json": { schema: PROBLEM_SCHEMA } } };
}

/** A JSON response with a schema. */
function json(description: string, schema: unknown) {
  return { description, content: { "application/json": { schema } } };
}

/**
 * The facilitator's plain `{ error, detail }` refusal. This is not the Problem Details shape: `/verify`
 * and `/settle` speak x402 v2, whose facilitator errors are the protocol's own two fields.
 */
const FACILITATOR_ERROR_SCHEMA = {
  type: "object",
  required: ["error", "detail"],
  properties: {
    error: { type: "string", description: "Machine name, e.g. `invalid_json`, `invalid_request`, `facilitator_not_configured`." },
    detail: { type: "string", description: "One sentence naming what to change." },
  },
} as const;

/**
 * `SupportedResponse` from `@x402/core`: `{ kinds, extensions, signers }`. This shape is fixed by the
 * package and copied here rather than invented; a sibling field would stop it being the protocol's document.
 */
const SUPPORTED_SCHEMA = {
  type: "object",
  required: ["kinds", "extensions", "signers"],
  properties: {
    kinds: {
      type: "array",
      description: "The scheme/network pairs this deployment accepts when it settles.",
      items: {
        type: "object",
        required: ["x402Version", "scheme", "network"],
        properties: {
          x402Version: { type: "integer", enum: [2] },
          scheme: { type: "string", description: "e.g. `exact`" },
          network: { type: "string", description: "CAIP-2 network, e.g. `eip155:8453`" },
          extra: {
            type: "object",
            description:
              "The protocol's open extension slot. PayStage puts `asset` (USDC address) and `verifier` (who verifies, with which key) here; no sibling top-level field is added.",
          },
        },
      },
    },
    extensions: { type: "array", items: { type: "string" }, description: "Extension names this facilitator advertises." },
    signers: {
      type: "object",
      description: "Signer addresses keyed by network. `{}` until a settling key is loaded.",
      additionalProperties: { type: "array", items: { type: "string" } },
    },
  },
} as const;

/** The request body both facilitator writes accept: x402 v2's `VerifyRequest` / `SettleRequest`. */
const FACILITATOR_REQUEST_SCHEMA = {
  type: "object",
  required: ["paymentPayload", "paymentRequirements"],
  properties: {
    x402Version: { type: "integer", enum: [2], description: "Optional here, but must be 2 when present. v1 is refused." },
    paymentPayload: {
      type: "object",
      description: "The signed x402 payload, including `x402Version: 2`, `accepted` and `payload`.",
    },
    paymentRequirements: {
      type: "object",
      description: "The requirements the payment is being judged against.",
    },
  },
} as const;

const VERIFY_RESPONSE_SCHEMA = {
  type: "object",
  required: ["isValid"],
  properties: {
    isValid: { type: "boolean", description: "Whether the payment is valid. `false` is still HTTP 200 — a refused payment is not a malformed request." },
    invalidReason: { type: "string" },
    invalidMessage: { type: "string" },
    payer: { type: "string" },
    extensions: { type: "object" },
    extensionResponses: { type: "object" },
    extra: { type: "object" },
  },
} as const;

const SETTLE_RESPONSE_SCHEMA = {
  type: "object",
  required: ["success", "transaction", "network"],
  properties: {
    success: { type: "boolean", description: "Whether settlement succeeded. `false` is still HTTP 200." },
    errorReason: { type: "string" },
    errorMessage: { type: "string" },
    payer: { type: "string" },
    transaction: { type: "string", description: "The on-chain transaction hash." },
    network: { type: "string", description: "CAIP-2 network that settled, e.g. `eip155:8453`." },
    amount: { type: "string", description: "Settled amount in atomic token units, when it differs from the authorised maximum." },
    extensions: { type: "object" },
    extensionResponses: { type: "object" },
    extra: { type: "object" },
  },
} as const;

const HEALTH_SCHEMA = {
  type: "object",
  required: ["ok", "telemetry"],
  properties: {
    ok: { type: "boolean", enum: [true] },
    telemetry: {
      type: "object",
      required: ["drops", "url", "key", "configured"],
      description:
        "Whether the write side is wired up, and whether events are being dropped on the way through. Booleans only: a secret's presence is publishable, its value is not.",
      properties: {
        drops: {
          type: "object",
          required: ["count", "fields", "last"],
          description: "The fields dropped on the way through the telemetry pipe since this isolate started. `count` 0 and a non-empty `fields` would contradict; both come from the same buffer.",
          properties: {
            count: { type: "integer", description: "Number of dropped field writes." },
            fields: { type: "array", items: { type: "string" }, description: "Distinct column names that were dropped." },
            last: { type: ["string", "null"], description: "When the last drop happened, or null when none has." },
          },
        },
        url: { type: "boolean", description: "`SUPABASE_URL` is set." },
        key: { type: "boolean", description: "`SUPABASE_SERVICE_ROLE_KEY` is set." },
        configured: { type: "boolean", description: "Both are set, so a write can happen at all." },
      },
    },
  },
} as const;

const STATUS_SCHEMA = {
  type: "object",
  required: ["status", "flags", "incidents", "generated_at"],
  properties: {
    status: { type: "string", enum: ["ok", "degraded", "outage"] },
    flags: {
      type: "array",
      items: {
        type: "object",
        properties: {
          flag: { type: "string" },
          triggered: { type: "boolean" },
          count: { type: "integer" },
          last_seen: { type: "string", nullable: true },
        },
      },
    },
    incidents: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          opened_at: { type: "string", format: "date-time" },
          closed_at: { type: "string", format: "date-time", nullable: true },
          severity: { type: "string", enum: ["info", "warning", "critical"] },
          title: { type: "string" },
          summary: { type: "string" },
          status: { type: "string", enum: ["open", "monitoring", "resolved"] },
        },
      },
    },
    generated_at: { type: "string", format: "date-time" },
    note: { type: "string", description: "Present when telemetry is unconfigured, so an empty feed is not read as a healthy one." },
    paid_quota: {
      type: "object",
      description: "Present when telemetry is configured. The paid-path daily cap, published rather than discovered as a 429.",
      properties: { daily_limit: { type: "integer" }, per: { type: "string", enum: ["payer"] } },
    },
    free_tier: {
      type: "object",
      description: "Present when telemetry is configured. States the per-instance limitation rather than implying a global daily number.",
      properties: {
        daily_limit: { type: "integer" },
        enforcement: { type: "string", enum: ["per-instance"] },
        note: { type: "string" },
      },
    },
  },
} as const;

const CHAIN_SCHEMA = {
  type: "object",
  required: ["block", "gasGwei", "ok", "observedAt"],
  properties: {
    block: { type: "integer", nullable: true, description: "Latest Base mainnet block height, or null when no RPC answered." },
    gasGwei: { type: "number", nullable: true, description: "Gas price in gwei, or null when no RPC answered." },
    ok: { type: "boolean", description: "Whether the block number was observed. False is a reported RPC failure, never a chain stall." },
    observedAt: { type: "string", format: "date-time" },
    via: { type: ["string", "null"], description: "Host of the RPC that answered, when one did." },
    note: { type: "string", description: "Present only when `ok` is false: says the public RPC did not answer." },
  },
} as const;

const RUN_JSON_SCHEMA = {
  type: "object",
  required: ["schema", "bundle_id", "decision", "artefacts"],
  properties: {
    schema: { type: "string", enum: ["paystage.evidence-bundle.v1"] },
    bundle_id: { type: "string", pattern: "^[0-9a-f]{64}$" },
    decision: { type: "string", enum: ["pay", "review", "do_not_pay"] },
    created_at: { type: "string", format: "date-time" },
    artefacts: {
      type: "object",
      required: ["events.jsonl", "proof", "receipt", "summary.md"],
      properties: {
        "events.jsonl": { type: "string", description: "The NDJSON event rows, verbatim." },
        proof: { type: "object", description: "The proof object, as stored (JSON)." },
        receipt: { type: ["object", "null"], description: "The signed receipt, or null when this evaluation did not issue one." },
        "summary.md": { type: "string", description: "The human summary, as markdown." },
      },
    },
  },
} as const;

const WALLET_SCHEMA = {
  type: "object",
  required: ["schema", "address", "last_collected_at", "observation_count", "labels", "observations", "disagreements"],
  properties: {
    schema: { type: "string", enum: ["paystage.payee-categories.v1"] },
    address: {
      type: "string",
      description: "The address the observations are keyed by: lower-cased for EVM, case-preserved for Solana base58 and Stellar G… (#1734).",
    },
    last_collected_at: {
      type: ["string", "null"],
      format: "date-time",
      description: "Store-level newest observed_at across every stored payee observation, or null when no collection run has written rows yet.",
    },
    observation_count: { type: "integer", minimum: 0, description: "Number of stored observations returned for this address." },
    labels: { type: "array", items: { type: "object" }, description: "Categorised labels, each carrying its source and read date." },
    observations: { type: "array", items: { type: "object" }, description: "The stored observations behind the labels." },
    disagreements: { type: "array", items: { type: "object" }, description: "Fields two sources disagree about, with both values — never collapsed into one." },
  },
} as const;

const MANDATE_SERIAL_SCHEMA = {
  type: "string",
  pattern: "^(?:vch-[A-Za-z0-9]{3}|vch_[A-Za-z0-9_-]{22,64})$",
  description:
    "The short code a pass face renders (`vch-` plus exactly three alphanumerics), or the full serial (`vch_` plus 22–64 URL-safe characters). Anything else is a 400.",
};

const MANDATE_SCHEMA = {
  type: "object",
  required: ["serial", "status", "scope", "principal", "verdict_for_seller", "as_of"],
  properties: {
    serial: { type: "string" },
    status: { type: "string", enum: ["active", "revoked", "expired", "unknown"], description: "Expiry is recomputed at read time; a revoked record stays revoked after expiry." },
    scope: {
      type: ["object", "null"],
      description: "The scope the principal signed, or null for an unknown serial.",
      properties: {
        per_payment: { type: "string", description: "Per-transaction cap in whole USDC, e.g. `2.00`." },
        window_amount: { type: "string", description: "Rolling-window ceiling in whole USDC, e.g. `20.00`." },
        window_seconds: { type: "integer", description: "Rolling-window length in seconds." },
        expires_at: { type: "string", format: "date-time" },
        allowed_networks: {
          type: "array",
          items: {
            type: "string",
            pattern: "^(eip155:\\d+|solana:\\*|solana:[1-9A-HJ-NP-Za-km-z]{32,44})$",
          },
          description:
            "The CAIP-2 ids the signed scope allows (#1037). Absent when the mandate names no network; the public answer carries no default.",
        },
      },
    },
    principal: {
      type: ["object", "null"],
      description: "Self-asserted display name and the fact that it is self-asserted; null for an unknown serial.",
      properties: {
        display: { type: "string" },
        assertion: { type: "string", enum: ["self"] },
      },
    },
    verdict_for_seller: { type: "string", enum: ["trust", "do_not_trust", "unknown"] },
    as_of: { type: "string", format: "date-time", description: "When this answer was computed, so a verifier can tell live from stale without headers." },
    charges: {
      type: "array",
      description:
        "Allowed and refused attempts recorded against the serial in its rolling window, one row per attempt. Present only when rows exist; a serial with none carries `charges_note: \"no charges recorded\"` instead of an empty array. Never carries a payer, an agent or a spend total — this is a capability read (#1031).",
      items: {
        type: "object",
        required: ["at", "amount", "request_id", "tx_hash", "outcome", "rule"],
        properties: {
          at: { type: "string", format: "date-time" },
          amount: { type: ["string", "null"], description: "Whole-USDC decimal string, or null when the event row carried no amount." },
          request_id: { type: ["string", "null"] },
          tx_hash: { type: ["string", "null"], description: "Settlement transaction hash for an allowed charge." },
          outcome: { type: "string", enum: ["allowed", "refused"] },
          rule: { type: ["string", "null"], description: "The rule that refused the attempt; null when allowed." },
        },
      },
    },
    charges_note: {
      type: "string",
      description:
        "Why `charges` is absent: `no charges recorded` when there are no rows, or the migration reason when `public.events.mandate_serial` has not been applied yet. Never a spend total.",
    },
  },
} as const;

const ROLLUP_SCHEMA = {
  type: "object",
  required: ["unit", "spend_minor", "spend_currency", "refusals", "mandates", "descendants", "as_of"],
  properties: {
    unit: { type: "string", description: "The validated org unit, e.g. `paystage/eng`." },
    spend_minor: { type: "integer", description: "Settled spend in micro-USDC. Read `spend_unavailable_reason` before treating 0 as measured." },
    spend_currency: { type: "string", enum: ["USDC"] },
    refusals: { type: "integer", description: "Stored `do_not_pay` rows. Read `refusals_unavailable_reason` before treating 0 as measured." },
    mandates: { type: "integer", description: "Mandates in this unit and its descendants." },
    descendants: {
      type: "array",
      description: "Per-unit totals, each mandate counted exactly once.",
      items: {
        type: "object",
        required: ["unit", "mandates", "spend_minor"],
        properties: {
          unit: { type: "string" },
          mandates: { type: "integer" },
          spend_minor: { type: "integer" },
        },
      },
    },
    as_of: { type: "string", format: "date-time" },
    spend_unavailable_reason: { type: "string", description: "Present when spend cannot be attributed; its presence is what stops the 0 being read as real." },
    refusals_unavailable_reason: { type: "string", description: "Present when refusals cannot be attributed." },
    spend_unpriced_settled: { type: "integer", description: "Settled rows in the subtree with no amount. Counted, never priced as zero." },
  },
} as const;

const COUNTERPARTY_SCHEMA = {
  type: "object",
  required: ["pay_to", "name", "name_known", "source", "reason"],
  properties: {
    pay_to: { type: ["string", "null"], description: "The payee address, lower-cased. Not a business name." },
    name: { type: ["string", "null"], description: "The registered business name, or null when it is not known. Never inferred." },
    name_known: { type: "boolean", description: "False means the statement could not name this counterparty; read `reason`, not `name`." },
    source: { type: ["string", "null"], description: "Where a known name came from." },
    reason: { type: ["string", "null"], description: "Why the name is unknown: no_verified_payee_record, multiple_service_names_share_payee, payer_not_recorded, or no_business_mapping_for_payer." },
  },
} as const;

const STATEMENT_PARTY_SCHEMA = {
  type: "object",
  required: ["party", "party_id", "party_name", "name_known", "calls", "total_cents", "first_ts", "last_ts"],
  properties: {
    party: { type: "string", enum: ["buyer", "seller"] },
    party_id: { type: "string", description: "The address, lower-cased, or the explicit not-recorded bucket." },
    party_name: { type: ["string", "null"], description: "A business name when the registry knows one; null otherwise." },
    name_known: { type: "boolean" },
    name_source: { type: ["string", "null"] },
    name_unknown_reason: { type: ["string", "null"] },
    calls: { type: "integer" },
    total_cents: { type: "integer", description: "This party's row total in whole cents." },
    first_ts: { type: "string", format: "date-time" },
    last_ts: { type: "string", format: "date-time" },
    first_transaction_id: { type: ["string", "null"] },
    last_transaction_id: { type: ["string", "null"] },
  },
} as const;

const STATEMENT_SCHEMA = {
  type: "object",
  required: ["schema", "period", "total_cents", "call_count", "rounding", "buyers", "sellers"],
  properties: {
    schema: { type: "string", enum: ["paystage.period-statement.v1"] },
    period: { type: "string", description: "The calendar month, YYYY-MM, UTC." },
    period_start: { type: "string", format: "date-time" },
    period_end: { type: "string", format: "date-time" },
    currency: { type: "string", enum: ["USDC"] },
    network: { type: "string", enum: ["eip155:8453"] },
    total_cents: { type: "integer", description: "The month's settled total in whole cents. Integer, never a float." },
    call_count: { type: "integer", description: "Settled calls in the month, including rows with no amount." },
    first_settlement: { type: ["object", "null"], properties: { ts: { type: "string" }, transaction_id: { type: ["string", "null"] } } },
    last_settlement: { type: ["object", "null"], properties: { ts: { type: "string" }, transaction_id: { type: ["string", "null"] } } },
    rounding: {
      type: "object",
      required: ["account", "residual_cents", "rows_cents_sum", "total_cents", "basis"],
      properties: {
        account: { type: "string", description: "The named account the residual posts to: rounding:period." },
        residual_cents: { type: "integer", description: "rows_cents_sum minus total_cents. Signed; not hidden in a party total." },
        rows_cents_sum: { type: "integer" },
        total_cents: { type: "integer" },
        basis: { type: "string", description: "Why the residual exists." },
      },
    },
    counterparty: { oneOf: [COUNTERPARTY_SCHEMA, { type: "null" }], description: "The single seller counterparty when the month has exactly one seller." },
    counterparties: { type: "array", items: COUNTERPARTY_SCHEMA },
    buyers: { type: "array", items: STATEMENT_PARTY_SCHEMA },
    sellers: { type: "array", items: STATEMENT_PARTY_SCHEMA },
    unpriced_settlements: { type: "integer", description: "Settled rows with no usable amount: counted as calls, never priced as zero." },
    settlement_methods: {
      type: "object",
      required: ["voucher", "per_call_tx"],
      description: "Calls settled by batch-settlement cumulative voucher vs exact per-call transaction.",
      properties: {
        voucher: { type: "integer" },
        per_call_tx: { type: "integer" },
      },
    },
    channels: {
      type: "array",
      description: "Batch-settlement channels named in the period: each channel is settled by a cumulative voucher, not a per-call transaction.",
      items: {
        type: "object",
        required: ["channel_id", "calls", "total_cents", "settlement", "statement"],
        properties: {
          channel_id: { type: "string" },
          calls: { type: "integer" },
          total_cents: { type: "integer" },
          settlement: { type: "string", enum: ["voucher"] },
          statement: { type: "string" },
        },
      },
    },
    settlement_note: { type: ["string", "null"], description: "Set when the period has batch-settlement rows; says voucher, not per-call tx." },
    as_of: { type: "string", format: "date-time" },
  },
} as const;

const GUARD_VERDICT_BODY = {
  type: "object",
  required: ["verdict"],
  properties: {
    verdict: { type: "string", enum: ["pay", "review", "do_not_pay"] },
    reasonCodes: { type: "array", maxItems: 20, items: { type: "string" }, description: "Reason codes from the local verdict. The first ten are stored." },
    payTo: { type: "string", maxLength: 128, description: "The payee the decision was about — a public address, not the caller." },
    at: { type: "string", maxLength: 40, description: "When the decision was made, as the caller recorded it." },
  },
} as const;

const FAUCET_BODY = {
  type: "object",
  required: ["address"],
  properties: { address: { type: "string", description: "0x-prefixed 20-byte Base Sepolia address." } },
} as const;

/** One hit from `POST /v1/screen`: every attribution field comes from the committed manifest. */
const SCREEN_MATCH_SCHEMA = {
  type: "object",
  required: [
    "list",
    "listLabel",
    "listVersion",
    "sourceUrl",
    "sourceSha256",
    "indexBuiltAt",
    "recordId",
    "name",
    "matchedOn",
    "matchedValue",
    "band",
    "score",
  ],
  properties: {
    list: { type: "string", description: "Manifest source id, e.g. `ofac-sdn`, `eu-consolidated`, `uk-sanctions-list`." },
    listLabel: { type: "string", description: "The list's published label, from the manifest." },
    listVersion: { type: "string", description: "`<source>@<source-date>+<sha256 prefix>`, from the manifest." },
    sourceUrl: { type: "string", format: "uri", description: "The URL the list was fetched from." },
    sourceSha256: { type: "string", pattern: "^[0-9a-f]{64}$", description: "SHA-256 of the list bytes that were read." },
    indexBuiltAt: { type: "string", format: "date-time", description: "When this index snapshot was built, from `manifest.builtAt`." },
    recordId: { type: "string", description: "The index record id, e.g. `eu-consolidated:7479`." },
    name: { type: "string", description: "The record's primary name, exactly as the list spelled it." },
    matchedOn: { type: "string", enum: ["name", "alias"], description: "Which field the query matched. Never absent on a hit." },
    matchedValue: { type: "string", description: "The `name` or alias string that matched, in the record's own spelling." },
    band: { type: "string", enum: ["exact", "fuzzy"], description: "`exact` is equality after normalisation; `fuzzy` is the labelled token-containment band." },
    score: { type: "number", minimum: 0, maximum: 1, description: "1 for exact; the Dice score for fuzzy." },
  },
} as const;

/** A screen answer is either attributed hits or a named set of versions that were checked. */
const SCREEN_RESPONSE_SCHEMA = {
  oneOf: [
    {
      type: "object",
      required: ["verdict", "matchBand", "matches", "matchCount", "truncated"],
      properties: {
        verdict: { type: "string", enum: ["match"] },
        matchBand: { type: "string", enum: ["exact", "fuzzy"] },
        matches: { type: "array", items: SCREEN_MATCH_SCHEMA },
        matchCount: { type: "integer", description: "Hits returned, at most 10." },
        truncated: { type: "boolean", description: "True when more hits were in this band than were returned." },
      },
    },
    {
      type: "object",
      required: ["verdict", "versionsChecked", "indexBuiltAt"],
      properties: {
        verdict: { type: "string", enum: ["no-match"] },
        versionsChecked: {
          type: "object",
          additionalProperties: { type: "string" },
          description: "Source id → list version for every source that was read. A clean answer names what was checked.",
        },
        indexBuiltAt: { type: "string", format: "date-time", description: "When this index snapshot was built, from `manifest.builtAt`." },
      },
    },
  ],
} as const;

/** One supplied identifier on `POST /v1/screen/entity`. */
const ENTITY_IDENTIFIER_SCHEMA = {
  type: "object",
  required: ["type", "value"],
  properties: {
    type: {
      type: "string",
      minLength: 1,
      maxLength: 40,
      description:
        "Identifier kind, e.g. `ofac-sdn-number`, `passport`, `registration-number`, `imo`, `lei`, `tax-id`. Free text; the committed index has no identifier field to compare it against.",
      example: "ofac-sdn-number",
    },
    value: { type: "string", minLength: 1, maxLength: 200, description: "The identifier value, trimmed.", example: "12345" },
  },
} as const;

/** One hit from `POST /v1/screen/entity`; every attribution field is read from the committed manifest. */
const ENTITY_HIT_SCHEMA = {
  type: "object",
  required: [
    "list",
    "listLabel",
    "source",
    "date",
    "listVersion",
    "sourceSha256",
    "indexBuiltAt",
    "recordId",
    "name",
    "matchedName",
    "matchedOn",
    "matchType",
    "matchBand",
    "confidence",
    "confidenceBasis",
    "matchedIdentifier",
    "identifiers",
    "kind",
  ],
  properties: {
    list: { type: "string", description: "Manifest source id (`ofac-sdn`, `eu-consolidated`, `uk-sanctions-list`)." },
    listLabel: { type: "string", description: "The list's published label, from the manifest." },
    source: { type: "string", format: "uri", description: "The URL the list was fetched from, from the manifest." },
    date: { type: "string", description: "The list's own sourceDate, from the manifest and the record." },
    listVersion: { type: "string", description: "`<source>@<source-date>+<sha256 prefix>`, from the record/manifest." },
    sourceSha256: { type: "string", pattern: "^[0-9a-f]{64}$", description: "SHA-256 of the list bytes that were read." },
    indexBuiltAt: { type: "string", format: "date-time", description: "When this index snapshot was built, from `manifest.builtAt`." },
    recordId: { type: "string", description: "The index record id, e.g. `ofac-sdn:12345` or `eu-consolidated:7479`." },
    name: { type: "string", description: "The record's primary name, exactly as the list spelled it." },
    matchedName: {
      type: ["string", "null"],
      description: "The `name` or alias string that matched, in the record's own spelling. `null` on an exact identifier match.",
    },
    matchedOn: { type: "string", enum: ["name", "alias", "identifier"], description: "Which field the match came from." },
    matchType: {
      type: "string",
      enum: ["exact", "name"],
      description: "`exact` is an exact identifier match; `name` is a name comparison, with its exactness carried by `matchBand` and `confidence`.",
    },
    matchBand: {
      type: ["string", "null"],
      enum: ["exact", "fuzzy", null],
      description: "For a name match: equality after normalisation (`exact`) or the conservative token-containment fallback (`fuzzy`). `null` for an identifier match.",
    },
    confidence: {
      type: "number",
      minimum: 0,
      maximum: 1,
      description:
        "Exact identifier 1.0; exact normalised primary name 1.0; exact normalised alias 0.85; fuzzy token-containment 0.4–0.5 (half the Dice similarity). This is match confidence, never a risk score.",
    },
    confidenceBasis: {
      type: "string",
      enum: ["exact_identifier", "exact_normalised_name", "exact_normalised_alias", "fuzzy_token_containment"],
    },
    matchedIdentifier: {
      type: ["object", "null"],
      required: ["type", "value"],
      properties: {
        type: { type: "string" },
        value: { type: "string" },
      },
      description: "The record identifier that matched; `null` on a name match.",
    },
    identifiers: {
      type: "array",
      items: ENTITY_IDENTIFIER_SCHEMA,
      description: "The record's own identifiers. Empty on the committed index, which carries none.",
    },
    kind: { type: "string", description: "Record kind: `individual`, `entity`, `vessel`, `aircraft` or `unknown`." },
  },
} as const;

const ENTITY_LIST_CHECKED_SCHEMA = {
  type: "object",
  required: ["label", "listVersion", "source", "date", "sha256", "records"],
  properties: {
    label: { type: "string" },
    listVersion: { type: "string" },
    source: { type: "string", format: "uri" },
    date: { type: "string" },
    sha256: { type: "string" },
    records: { type: "integer" },
  },
} as const;

const ENTITY_LIST_NOT_CHECKED_SCHEMA = {
  type: "object",
  required: ["id", "label", "status", "source", "dateRead", "reason"],
  properties: {
    id: { type: "string" },
    label: { type: "string" },
    status: { type: "string", description: "`not-included` for a known, deliberate omission such as UN; `not-in-index` for a missing required list." },
    source: { type: ["string", "null"], format: "uri", description: "The list URL that would be needed." },
    dateRead: { type: ["string", "null"] },
    licence: { type: ["string", "null"] },
    licenceUrl: { type: ["string", "null"], format: "uri" },
    reason: { type: "string" },
    observed: { type: ["object", "null"], description: "Evidence read when the omission was checked, e.g. the UN list's dateGenerated, records and sha256." },
  },
} as const;

const ENTITY_RESPONSE_SCHEMA = {
  type: "object",
  required: [
    "query",
    "sanctions_hit",
    "identifier_matches",
    "identifier_matching",
    "name_matches",
    "active_dockets",
    "offshore_links",
    "offshore_notes",
    "provenance_urls",
    "caveats",
  ],
  properties: {
    query: {
      type: "object",
      required: ["name", "identifiers", "jurisdiction", "include"],
      properties: {
        name: { type: "string" },
        identifiers: { type: "array", items: ENTITY_IDENTIFIER_SCHEMA },
        jurisdiction: { type: ["string", "null"] },
        include: { type: "array", items: { type: "string", enum: ["sanctions", "dockets", "offshore"] } },
      },
    },
    sanctions_hit: {
      type: "object",
      required: [
        "requested",
        "checked",
        "hit",
        "count",
        "returned",
        "truncated",
        "nameMatchBand",
        "identifier_match_count",
        "name_match_count",
        "hits",
        "listsChecked",
        "listsNotChecked",
        "builtAt",
        "index",
      ],
      properties: {
        requested: { type: "boolean" },
        checked: { type: "boolean", description: "False when `include` omitted sanctions; a false `hit` is then never a clean result." },
        hit: { type: ["boolean", "null"], description: "True when at least one hit was found; null when sanctions were not requested." },
        count: { type: ["integer", "null"], description: "Total matching hit entries before the 10-hit cap; null when sanctions were not requested." },
        returned: { type: "integer", description: "`hits.length`, at most 10." },
        truncated: { type: "boolean" },
        nameMatchBand: { type: ["string", "null"], enum: ["exact", "fuzzy", null] },
        identifier_match_count: { type: "integer", description: "Total exact identifier matches before the cap." },
        name_match_count: { type: "integer", description: "Total name matches in the selected band before the cap." },
        hits: { type: "array", items: ENTITY_HIT_SCHEMA },
        listsChecked: {
          type: "object",
          additionalProperties: ENTITY_LIST_CHECKED_SCHEMA,
          description: "Source id → the manifest label, listVersion, URL, date, hash and record count that were read.",
        },
        listsNotChecked: {
          type: "array",
          items: ENTITY_LIST_NOT_CHECKED_SCHEMA,
          description: "Required lists absent from the index, with the URL/licence that would be needed. UN is listed here today.",
        },
        builtAt: { type: ["string", "null"], format: "date-time", description: "`manifest.builtAt`; null when sanctions were not requested." },
        index: {
          type: ["object", "null"],
          required: ["path", "sha256", "records"],
          properties: {
            path: { type: "string" },
            sha256: { type: "string" },
            records: { type: "integer" },
          },
        },
        note: { type: "string", description: "Present when sanctions were not requested." },
      },
    },
    identifier_matches: {
      type: "array",
      items: ENTITY_HIT_SCHEMA,
      description: "Exact identifier matches, separate from name matches. Empty on the committed index because its records carry no identifiers.",
    },
    identifier_matching: {
      type: "object",
      required: ["available", "checked", "supplied", "recordsWithIdentifiers", "indexFields", "checkedAgainst", "note"],
      properties: {
        available: { type: "boolean", description: "True only when at least one indexed record carries an `identifiers` array." },
        checked: { type: "boolean" },
        supplied: { type: "array", items: ENTITY_IDENTIFIER_SCHEMA },
        recordsWithIdentifiers: { type: "integer" },
        indexFields: { type: "array", items: { type: "string" }, description: "The record fields the committed index actually carries." },
        checkedAgainst: { type: ["string", "null"] },
        note: { type: "string" },
      },
    },
    name_matches: {
      type: "array",
      items: ENTITY_HIT_SCHEMA,
      description: "Name matches with a per-hit confidence, separate from identifier matches. No numeric risk score is emitted anywhere.",
    },
    active_dockets: {
      type: "object",
      required: ["requested", "count", "status", "source", "sourceName", "sourceUrl", "licence", "licenceUrl", "date", "dateRead", "query", "note"],
      properties: {
        requested: { type: "boolean" },
        count: { type: ["integer", "null"], description: "Null today: no CC0-licensed docket index is loaded. Never read null as zero." },
        status: { type: "string", enum: ["gap", "not-requested"] },
        source: { type: "string", format: "uri", description: "The docket source URL; `sourceUrl` is the same value kept for symmetry with the other provenance fields." },
        sourceName: { type: "string", description: "The docket source's name." },
        sourceUrl: { type: "string", format: "uri" },
        licence: { type: "string" },
        licenceUrl: { type: "string", format: "uri" },
        date: { type: "string", description: "The source dataset's added/read date." },
        dateRead: { type: "string" },
        query: {
          type: "object",
          required: ["text", "identifiers", "jurisdiction", "match", "executed"],
          properties: {
            text: { type: "string" },
            identifiers: { type: "array", items: ENTITY_IDENTIFIER_SCHEMA },
            jurisdiction: { type: ["string", "null"] },
            match: { type: "string" },
            executed: { type: "boolean", description: "False: no docket query was run, so no count exists." },
          },
        },
        note: { type: "string" },
        alternatives: {
          type: "array",
          items: {
            type: "object",
            required: ["source", "sourceUrl", "licence", "dateRead", "note"],
            properties: {
              source: { type: "string" },
              sourceUrl: { type: "string", format: "uri" },
              licence: { type: ["string", "null"] },
              dateRead: { type: "string" },
              note: { type: "string" },
            },
          },
        },
      },
    },
    offshore_links: {
      type: "array",
      items: {
        type: "object",
        required: ["registry", "url", "source", "date"],
        properties: {
          registry: { type: "string" },
          url: { type: "string", format: "uri", description: "A registry search URL, not a result." },
          source: { type: "string", format: "uri", description: "The registry source page behind the link." },
          date: { type: "string", description: "Date the registry source page was read." },
          note: { type: "string" },
        },
      },
    },
    offshore_notes: { type: "array", items: { type: "string" } },
    provenance_urls: {
      type: "array",
      items: {
        type: "object",
        required: ["fields", "source", "url", "date", "dateRead"],
        properties: {
          fields: { type: "array", items: { type: "string" } },
          source: { type: "string" },
          sourceId: { type: "string" },
          url: { type: "string", format: "uri" },
          date: { type: "string" },
          dateRead: { type: "string" },
          licence: { type: ["string", "null"] },
          licenceUrl: { type: ["string", "null"] },
          listVersion: { type: ["string", "null"] },
          sha256: { type: ["string", "null"] },
          records: { type: "integer" },
          status: { type: "string" },
          note: { type: "string" },
        },
      },
      description: "Every data field's source URLs with the source date and the date it was read. The query and caveats are not sourced fields.",
    },
    caveats: { type: "array", items: { type: "string" }, description: "Plain-language limits: a name match is not an identification; a hit is not wrongdoing; no risk score; docket gap; UN gap." },
  },
} as const;

interface PaidOperationOptions {
  /** Atomic/USD price for `x-payment-info`; defaults to the evaluation price. */
  price?: string;
  /** `post` (default) or `get`, for the lookup routes whose input is the query string. */
  method?: "post" | "get";
  /** The intel402 routes take their input in the query string, so their body is optional. */
  bodyRequired?: boolean;
  /** Query parameters, for the routes whose input is not a body. */
  parameters?: unknown[];
  /** Overrides the generic 400 wording when the input is a query string rather than a body. */
  badRequest?: string;
  /** Overrides the generic 503 wording when the upstream is a data source rather than the facilitator. */
  unavailable?: string;
  ok?: { description: string; schema: unknown };
}

function paidOperation(
  summary: string,
  description: string,
  bodySchema: unknown,
  options: PaidOperationOptions = {},
) {
  const method = options.method ?? "post";
  return {
    [method]: {
      summary,
      description,
      operationId: summary.toLowerCase().replace(/[^a-z0-9]+/g, "_"),
      ...(method === "post"
        ? {
            requestBody: {
              required: options.bodyRequired ?? true,
              content: { "application/json": { schema: bodySchema } },
            },
          }
        : {}),
      ...(options.parameters ? { parameters: options.parameters } : {}),
      responses: {
        "400": {
          description:
            options.badRequest ??
            "The body or the policy was rejected. The cause is named in `field`; `is_retriable` is false because the same body will fail the same way.",
          content: { "application/problem+json": { schema: PROBLEM_SCHEMA } },
        },
        "429": {
          description: "Daily quota for this caller is spent. `retry_after_seconds` says when it resets.",
          content: { "application/problem+json": { schema: PROBLEM_SCHEMA } },
        },
        "503": {
          description:
            options.unavailable ??
            "The payment facilitator did not answer in time. Retriable after `retry_after_seconds`.",
          content: { "application/problem+json": { schema: PROBLEM_SCHEMA } },
        },
        "200": {
          description: options.ok?.description ?? "A verdict. Free-tier calls answer this without payment.",
          content: { "application/json": { schema: options.ok?.schema ?? VERDICT_SCHEMA } },
        },
        "402": {
          description:
            "Payment required. The challenge travels in the Payment-Required header; the free tier " +
            "answers 200 first for callers without a payment signature.",
          headers: {
            "Payment-Required": {
              description: "base64-encoded x402 v2 PaymentRequired object",
              schema: { type: "string" },
            },
          },
        },
      },
      // The field x402scan and @agentcash/discovery read to decide this operation is payable, at what price, and by
      // which protocol. `protocols` is the canonical structured shape (an array of protocol objects); a bare
      // string array was parsed by neither, so every paid route was reported as `L2_PRICE_MISSING_ON_PAID` and
      // `L2_PROTOCOLS_MISSING_ON_PAID` despite both fields being present.
      "x-payment-info": {
        protocols: [{ x402: {} }],
        network: NETWORK,
        price: { mode: "fixed", currency: "USD", amount: options.price ?? PRICE },
      },
    },
  };
}

const INTEL402_PRICE_PAID = {
  type: "object",
  required: ["amount_atomic", "network", "asset"],
  properties: {
    amount_atomic: { type: "string", description: "Atomic USDC (6 decimals): 20000 = $0.02 on the seller route." },
    network: { type: "string", description: "CAIP-2 network the payment settled on." },
    asset: { type: "string", description: "Settlement asset symbol, USDC." },
  },
} as const;

const INTEL402_RECEIPT = {
  type: "object",
  required: ["tx", "settled_at"],
  properties: {
    tx: { type: "string", description: "Settlement transaction hash, the same value PAYMENT-RESPONSE carried." },
    settled_at: { type: "string", format: "date-time", description: "When this host recorded the settlement." },
    network: { type: "string" },
    payer: { type: "string", description: "Payer address when the facilitator echoed one." },
  },
} as const;

const INTEL402_SELLER_BODY = {
  type: "object",
  required: ["host", "question", "answer", "price_paid", "receipt"],
  properties: {
    host: { type: "string" },
    question: { type: "string", description: "Echoed: `what is this seller`." },
    answer: {
      type: "object",
      required: ["live", "verified_by", "last_verified", "price_usd", "category", "notes"],
      properties: {
        live: { type: "boolean", description: "Whether the checked-sellers probe got a challenge. Not a request-time check." },
        verified_by: { type: "string", description: "The source of the verification, e.g. `checked-sellers-probe`." },
        last_verified: { type: "string", description: "The date that verification ran." },
        price_usd: {
          type: "object",
          required: ["min", "unit"],
          properties: { min: { type: "number" }, unit: { type: "string", enum: ["per call"] } },
        },
        settlement_7d: {
          type: "object",
          description: "Absent when x402scan has no attribution for the payout address. When present only `income_usd` is a figure this snapshot holds.",
          properties: { income_usd: { type: "number", description: "x402scan's recipient-level valueUsd, captured on the date named in notes." } },
        },
        category: {
          type: "object",
          required: ["slug", "sellers", "countPopulation", "captureDate", "price_p50_usd"],
          properties: {
            slug: { type: "string" },
            sellers: { type: "integer", description: "Distinct host listings in this category; never a distinct-payee count. Population and date are the two fields beside it." },
            countPopulation: { type: "string", description: "Which population `sellers` counts (#962)." },
            captureDate: { type: "string", description: "The checked-sellers snapshot date the count was captured on (#962)." },
            price_p50_usd: { type: "number" },
          },
        },
        notes: { type: "array", items: { type: "string" }, description: "Comparisons with a number and unknown fields named; never adjectives." },
      },
    },
    price_paid: INTEL402_PRICE_PAID,
    receipt: INTEL402_RECEIPT,
  },
} as const;

const INTEL402_CATEGORY_BODY = {
  type: "object",
  required: ["category", "question", "answer", "price_paid", "receipt"],
  properties: {
    category: { type: "string" },
    question: { type: "string", description: "Echoed: `what does this category cost`." },
    answer: {
      type: "object",
      required: ["sellers", "countPopulation", "captureDate", "price_p50_usd", "price_p90_usd", "top_sellers", "notes"],
      properties: {
        sellers: { type: "integer", description: "Distinct host listings in this category; never a distinct-payee count." },
        countPopulation: { type: "string", description: "Which population `sellers` counts (#962)." },
        captureDate: { type: "string", description: "The checked-sellers snapshot date the count was captured on (#962)." },
        price_p50_usd: { type: "number" },
        price_p90_usd: { type: "number" },
        top_sellers: {
          type: "array",
          maxItems: 3,
          items: {
            type: "object",
            required: ["host", "price_usd", "routes", "attributed_payments", "attributed_value_usd", "captured_on"],
            properties: {
              host: { type: "string" },
              price_usd: { type: "number" },
              routes: { type: "integer" },
              attributed_payments: { type: "integer" },
              attributed_value_usd: { type: "number" },
              captured_on: { type: "string" },
            },
          },
        },
        notes: { type: "array", items: { type: "string" } },
      },
    },
    price_paid: INTEL402_PRICE_PAID,
    receipt: INTEL402_RECEIPT,
  },
} as const;

const INTEL402_QUOTE_BODY = {
  type: "object",
  required: ["question", "request", "quote", "notes"],
  properties: {
    question: { type: "string", description: "Echoed: `what does this request cost`." },
    request: {
      type: "object",
      required: ["host", "resource", "method", "category"],
      properties: {
        host: { type: "string" },
        resource: { type: "string", description: "The advertised URL the snapshot priced, echoed back so the quote names its request." },
        method: { type: "string" },
        category: { type: "string" },
      },
    },
    quote: {
      type: "object",
      required: ["amount_usd", "amount_atomic", "asset", "network", "unit", "verified_on", "snapshot_generated_at"],
      properties: {
        amount_usd: { type: "number", description: "The snapshot row's advertised USD price for this request. Free to read; no payment was taken." },
        amount_atomic: { type: "string", description: "The same amount in atomic USDC (6 decimals), ready for a 402 challenge." },
        asset: { type: "string" },
        network: { type: "string", description: "CAIP-2 network the seller's challenge names." },
        unit: { type: "string" },
        chain: { type: "string" },
        chains: { type: "array", items: { type: "string" } },
        verified_on: { type: "string", description: "When the checked-sellers probe last verified this resource." },
        verified_by: { type: "string" },
        snapshot_generated_at: { type: "string" },
        snapshot_verified_on: { type: "string" },
        pay_to: { type: "string" },
        challenge_bytes: { type: "integer" },
      },
    },
    notes: { type: "array", items: { type: "string" } },
  },
} as const;

const INTEL402_COST_BODY = {
  type: "object",
  required: ["host", "calls", "question", "answer", "price_paid", "receipt"],
  properties: {
    host: { type: "string" },
    calls: { type: "integer" },
    question: { type: "string", description: "Echoed with the call count: `what will 100 calls cost`." },
    answer: {
      type: "object",
      required: ["total_usd", "per_call_usd", "category_median_usd", "difference_pct", "notes"],
      properties: {
        total_usd: { type: "number" },
        per_call_usd: { type: "number" },
        category_median_usd: { type: "number" },
        difference_pct: { type: "number", description: "Negative when the seller is cheaper than the category median." },
        notes: { type: "array", items: { type: "string" } },
      },
    },
    price_paid: INTEL402_PRICE_PAID,
    receipt: INTEL402_RECEIPT,
  },
} as const;

const INTEL402_WALLET_BODY = {
  type: "object",
  required: ["schema", "address", "question", "blockNumber", "chain", "snapshot", "answer", "price_paid", "receipt"],
  properties: {
    schema: { type: "string", description: "`paystage.wallet-observation.v1`." },
    address: { type: "string", description: "Lowercase EVM address the observations belong to." },
    question: { type: "string", description: "Echoed: `what was observed about this wallet`." },
    blockNumber: { type: "integer", description: "Base block height the stored observation snapshot is pinned to." },
    chain: { type: "string" },
    snapshot: {
      type: "object",
      required: ["observed_at", "date", "blockNumber", "source"],
      properties: {
        observed_at: { type: "string", description: "Newest observation read time in the pinned snapshot." },
        date: { type: "string", description: "Snapshot calendar date, YYYY-MM-DD." },
        blockNumber: { type: "integer" },
        source: { type: "string" },
      },
    },
    answer: {
      type: "object",
      required: ["labels", "observations", "disagreements", "unknown", "notes"],
      properties: {
        labels: { type: "array", items: { type: "object" }, description: "Categorised labels, each carrying its source and read date." },
        observations: { type: "array", items: { type: "object" }, description: "Per-source observations with provenance." },
        disagreements: { type: "array", items: { type: "object" }, description: "Fields two sources disagree about; both sides kept." },
        unknown: { type: "array", items: { type: "object" }, description: "Expected sources with no row at the pinned height; never a false." },
        notes: { type: "array", items: { type: "string" } },
      },
    },
    price_paid: INTEL402_PRICE_PAID,
    receipt: INTEL402_RECEIPT,
  },
} as const;

const INTEL402_ASK_BODY = {
  type: "object",
  required: ["question", "found", "answer", "model", "facts", "citations", "dates", "key", "snapshot"],
  properties: {
    question: { type: "string", description: "The natural-language question, echoed." },
    found: { type: "boolean", description: "True when the named host is in the committed measured snapshot." },
    host: { type: "string", description: "The normalised seller host the question named." },
    intents: { type: "array", items: { type: "string" }, description: "Which measured facets were answered (price, liveness, payee, networks, endpoints, demand, category, challenge, overview)." },
    answer: { type: "string", description: "Plain-language answer built only from the snapshot fields named in facts and citations. Never invents a seller or price." },
    model: {
      type: "object",
      required: ["id", "kind", "runtime_llm", "note"],
      properties: {
        id: { type: "string" },
        kind: { type: "string", enum: ["deterministic-grounded-retrieval"] },
        runtime_llm: { type: "boolean", description: "False: no third-party model is called at request time." },
        note: { type: "string" },
      },
    },
    facts: {
      type: "array",
      description: "Measured values only, each with the field, value, date and source it came from.",
      items: {
        type: "object",
        required: ["field", "value", "date", "source"],
        properties: {
          field: { type: "string" },
          value: {},
          unit: { type: "string" },
          date: { type: "string" },
          source: { type: "string" },
        },
      },
    },
    citations: {
      type: "array",
      description: "The snapshot and row citations behind the answer; always starts with the snapshot citation.",
      items: {
        type: "object",
        required: ["type", "ref", "date"],
        properties: {
          type: { type: "string", enum: ["snapshot", "host_row", "census_row", "probe_row", "atlas_row", "resource_row"] },
          ref: { type: "string", description: "e.g. intel402-seller-snapshot/v2, hosts[\"api.exa.ai\"], rows[0]." },
          date: { type: "string" },
          source: { type: "string" },
          fields: { type: "array", items: { type: "string" } },
        },
      },
    },
    dates: {
      type: "object",
      description: "The one date (as_of: the date the data is true for, ISO-8601 date in UTC, YYYY-MM-DD) plus the snapshot, census, atlas and probe dates behind every figure. generated times are metadata, never as_of.",
      properties: {
        as_of: {
          type: "string",
          pattern: "^\\d{4}-\\d{2}-\\d{2}$",
          description:
            "The date the data is true for (the snapshot's verifiedOn), as an ISO-8601 date in UTC (YYYY-MM-DD). The one date to ask for and publish; a datetime is accepted on input and truncated to its UTC date. #2022/R855: of 66 as-of hosts, 58 carry a usable date, 32 a datetime and 20 a date-only YYYY-MM-DD value.",
        },
        snapshot: { type: "string" },
        snapshot_generated_at: { type: "string", description: "Metadata: when the snapshot was generated. Never a substitute for as_of." },
        census: { type: "string" },
        atlas: { type: "string" },
        probe: { type: "string" },
      },
    },
    key: {
      type: "object",
      required: ["required", "free", "usage_scope"],
      properties: {
        required: { type: "boolean" },
        free: { type: "boolean" },
        key_prefix: { type: "string" },
        usage_scope: { type: "string", enum: ["per_key"] },
        note: { type: "string" },
      },
    },
    snapshot: { type: "object", description: "Snapshot metadata, identical in shape to the paid intel402 routes." },
    notes: { type: "array", items: { type: "string" } },
  },
} as const;

const GLEIF_ENTITY_BODY = {
  type: "object",
  required: ["lei", "legalName", "jurisdiction", "registrationStatus", "ultimateParent", "source", "fetchedAt"],
  properties: {
    query: { type: "string", description: "The name as sent, echoed." },
    lei: { type: "string", description: "20-character Legal Entity Identifier exactly as GLEIF publishes it." },
    legalName: { type: "string", description: "GLEIF's legal name for the record, not the query." },
    jurisdiction: { type: "string", description: "ISO 3166-1/3166-2 jurisdiction code GLEIF reports." },
    registrationStatus: { type: "string", description: "GLEIF registration status, e.g. ISSUED, LAPSED, RETIRED." },
    ultimateParent: {
      type: ["object", "null"],
      description: "GLEIF's reported ultimate parent, or null when none is published. Never inferred.",
    },
    ultimateParentStatus: {
      type: "string",
      enum: ["resolved", "reporting_exception", "none_reported", "not_published"],
    },
    registration: { type: "object", description: "GLEIF's dated registration fields, as published." },
    goldenCopyPublishDate: { type: ["string", "null"] },
    source: { type: "object", description: "Licence (CC0 1.0), licence/rate-limit sentences, URLs and read dates." },
    fetchedAt: { type: "string", description: "When this host read the record; cached answers can be up to 24h old." },
    cached: { type: "boolean" },
    match: { type: "object", description: "Exact normalised legal-name match; never a fuzzy score." },
    limits: { type: "array", items: { type: "string" } },
    access: { type: "object", description: "Price paid, network, free-tier state." },
  },
} as const;

const PROPERTY_UNDERWRITE_BODY = {
  type: "object",
  required: ["ok", "properties", "trajectory", "asOf"],
  properties: {
    ok: { type: "boolean" },
    query: { type: "object", description: "Normalised address, parcel and owner keys the query resolved to." },
    properties: {
      type: "array",
      items: { type: "object" },
      description: "Joined normalised records across OH/NY/Cook/EBRP, strongest match band first, each with provenance.",
    },
    searched: { type: "object", description: "Per-source counts of records searched." },
    truncated: { type: "boolean" },
    trajectory: { type: "object", description: "Assessment points by year with deltas, gaps, CAGR and provenance." },
    distress: { type: ["object", "null"], description: "NYC 311 distress index with counts, categories, window and provenance." },
    litigation: { type: ["object", "null"], description: "Owner litigation flags with case name, number, court, role and provenance." },
    refusals: { type: "array", items: { type: "object" } },
    caveats: { type: "array", items: { type: "string" } },
    asOf: { type: "string" },
    snapshot: { type: "string" },
    access: { type: "object", description: "Price paid, network, free-tier state." },
  },
} as const;

export const OPENAPI_DOCUMENT = {
  openapi: "3.1.0",
  info: {
    title: "PayStage",
    version: "2026.11.14",
    description:
      "Read-only preflight for x402 payments. Returns pay / review / do_not_pay before anything is " +
      "signed, with the rule that fired. Never signs and never holds a key.",
    contact: { url: "https://paystage.xyz", email: "basebuzz69@gmail.com" },
  },
  servers: [{ url: "https://api.paystage.xyz" }],
  paths: {
    /**
     * The three agent-facing files (#585). They are free and static, and they are documented because `check-openapi-parity` is right: a route an
     * agent cannot find in the document is a route that does not exist for it.
     */
    "/SKILL.md": {
      get: {
        operationId: "skillMarkdown",
        summary: "What this server is for, as markdown",
        description: "A single-file skill description: what the checks answer, how to call them, what they are not.",
        responses: { "200": { description: "text/markdown", content: { "text/markdown": { schema: { type: "string" } } } } },
      },
    },
    "/llms.txt": {
      get: {
        operationId: "llmsTxt",
        summary: "Plain-text map of this host for agents",
        description:
          "The prose entry point for an agent reading this host: the read order (402 challenge first, because it is the only " +
          "universal discovery surface), links to /.well-known/x402, /openapi.json and /sitemap.xml, and the paid resources. " +
          "Do NOT treat it as a price list for anything other than this host's published routes; the machine contract is /openapi.json.",
        responses: { "200": { description: "text/plain", content: { "text/plain": { schema: { type: "string" } } } } },
      },
    },
    "/v1/capabilities": {
      get: {
        operationId: "capabilities",
        summary: "Machine list of capabilities and prices",
        description: "Each capability with its method, path, per-call USDC price and the question it answers.",
        responses: {
          "200": {
            description: "Capability list",
            content: { "application/json": { schema: { type: "object", additionalProperties: true } } },
          },
        },
      },
    },
    /**
     * The output schemas (#612): what a paid answer looks like, fetchable before paying. Referenced from every paid route's `output.outputSchemaUrl` in the
     * challenge, so an agent can plan a call without buying one to discover its shape.
     */
    "/schema/{name}": {
      get: {
        operationId: "outputSchema",
        summary: "The shape of a paid answer, before you pay for one",
        description: "`verdict` (the evaluate routes), `outstanding-auths` (the outstanding-authorisations route), `intel402` (the seller, category and cost routes), `intel402-wallet` (the wallet-observation route) or `gleif-entity` (the GLEIF name resolver). Each paid challenge names its schema by URL.",
        parameters: [
          {
            name: "name",
            in: "path",
            required: true,
            schema: { type: "string", enum: ["verdict", "outstanding-auths", "intel402", "intel402-wallet", "gleif-entity"] },
          },
        ],
        responses: {
          "200": { description: "A JSON Schema for the paid body", content: { "application/json": { schema: { type: "object", additionalProperties: true } } } },
          "404": { description: "Unknown schema name; the body lists the available ones" },
        },
      },
    },
    // `/.well-known/*` is deliberately excluded from the agent route list (check-route-docs INTERNAL) and covered by its own tests.
    /**
     * The paid-only alias (#150). It is documented as its own operation because its purpose is different — an indexer or
     * crawler probing it must see a challenge, and a caller that needs the free tier should use the canonical path.
     */
    "/v1/paid/evaluate_mcp_payment": paidOperation(
      "Paid-only alias of evaluate_mcp_payment",
      "Identical evaluation to /v1/evaluate_mcp_payment, at a path that always answers 402 to an unpaid caller. " +
        "Use it if you are a directory or crawler that discovers x402 endpoints by requiring a challenge: the canonical " +
        "path may answer 200 from the free tier, and an indexer that only indexes challenging endpoints would skip it. " +
        "Do NOT use it to avoid the free tier — the free tier exists so an agent can get a verdict without paying, and " +
        "the canonical path is the one documented for agents. " +
        "The request body is the same as the canonical operation: payment_required is the decoded x402 v2 challenge with " +
        "amount in ATOMIC units as a decimal string (12500000 = 12.5 USDC at 6 decimals), and policy is your policy document. " +
        "Responses are JSON: decision is pay | review | do_not_pay, reasons[] carries one sentence per rule, and a receipt " +
        "field is present when the deployment signs receipts.",
      PAYMENT_BODY,
    ),
    "/v1/evaluate_mcp_payment": paidOperation(
      "Evaluate one x402 payment against a spend policy",
      "Use this immediately before signing any x402 payment: it returns pay, review or do_not_pay with the rule that " +
        "fired. Do NOT use it to inspect outstanding allowances (use /v1/evaluate_outstanding_auths) or to verify a " +
        "receipt (use verify_receipt in the MCP package). It never signs, never moves funds and has no side effects, so " +
        "a refusal costs nothing. " +
        "payment_required is the decoded x402 v2 challenge — the object the seller returned under `accepts`, with " +
        "amount in ATOMIC units as a decimal string (12500000 = 12.5 USDC at 6 decimals). " +
        "policy is a version 1 policy document; validate it first with validate_policy, because an invalid policy makes " +
        "every evaluation refuse with a 400 and that looks like an outage. " +
        "Order matters when the policy has per-agent budgets: pass agent_id, or the per-agent rules are unreachable.",
      PAYMENT_BODY,
    ),
    "/v1/evaluate_outstanding_auths": paidOperation(
      "Judge outstanding ERC-20 / Permit2 / EIP-3009 authorisations",
      "Use this when an agent already holds approvals and you need to know which are dangerous before the next payment " +
        "— unlimited allowances, expired authorisations, spenders that are not on the allow-list. Do NOT use it to " +
        "revoke anything: it reports, and revocation is a transaction the caller sends. " +
        "auths is the array returned by list_outstanding_auths; passing a hand-built array works but must match that " +
        "shape (spender, amount as an atomic decimal string, expiry as a unix timestamp in seconds). " +
        "Call list_outstanding_auths first when the caller does not already hold that array.",
      {
        type: "object",
        required: ["auths", "policy"],
        properties: {
          auths: { type: "array", items: { type: "object" }, description: "Authorisations to evaluate" },
          policy: { type: "object" },
        },
      },
    ),

    /* ------------------------------------------------------------------------------------------------------------
     * GLEIF (#731): a name → LEI, jurisdiction and ultimate-parent lookup. CC0, keyless upstream, cached and
     * deadline-bounded; a name that does not resolve to exactly one entity is answered before payment, so the
     * 402 here only ever describes an answer that exists.
     * --------------------------------------------------------------------------------------------------------- */
    "/v1/gleif/entity": paidOperation(
      "Resolve a company name to its legal entity record",
      "One GLEIF Global LEI Index record for a company legal name: the LEI, the legal name as GLEIF publishes it, " +
        "the jurisdiction, the registration status, the ultimate parent (or a named reason there is none) and the " +
        "Golden Copy publish date. Use it when an agent is about to pay a legal entity and needs to know which entity " +
        "it is dealing with. Do not use it as proof the entity exists, is solvent, or is the entity you meant — it is a name-to-LEI lookup, not a credit or ownership check. " +
        "Every field is a JSON string exactly as GLEIF publishes it (dates ISO-8601, jurisdiction as an ISO-3166 code where GLEIF supplies one); nothing is numeric and no field is an atomic amount. " +
        "A name that does not resolve to exactly one entity answers 404 not_found or 409 ambiguous with candidates, " +
        "before payment and at no charge; 503 upstream_unavailable is retriable and invents no LEI. An unpaid probe " +
        "with no `name` still receives the 402 challenge (the query parameter carries an example); a missing or " +
        "malformed name on a paid request answers 400 and is not settled.",
      { type: "object", properties: {} },
      {
        method: "get",
        price: "0.05",
        badRequest: "`name` is missing or shorter than two characters. `field` names it and `is_retriable` is false.",
        unavailable: "GLEIF did not answer inside the deadline. Retriable after `retry_after_seconds`; no LEI was invented and nothing was charged.",
        parameters: [
          {
            name: "name",
            in: "query",
            required: true,
            schema: { type: "string", example: "Microsoft Corporation" },
            description: "Company legal name, e.g. Microsoft Corporation. Exact legal-form suffix improves the match.",
          },
        ],
        ok: { description: "The resolved entity with its ultimate parent and CC0 source attribution.", schema: GLEIF_ENTITY_BODY },
      },
    ),

    /* ------------------------------------------------------------------------------------------------------------
     * Property underwriting (#2056): cross-county collateral underwriting across Ohio parcels, NY assessment
     * rolls, Cook assessor values, EBRP tax roll and NYC 311. $0.05 per call. A deployment with no property
     * serving store loaded answers 503 before payment; a configured deployment serves the answer below.
     * --------------------------------------------------------------------------------------------------------- */
    "/v1/property/underwrite": paidOperation(
      "Cross-county property collateral underwriting",
      "One property query (address, parcel/APN/PIN, owner name, or a combination) against the normalised OH/NY/Cook/EBRP " +
        "records this deployment serves, answered with the joined records and the band each matched on (parcel, address, " +
        "owner), the assessment trajectory across every year any county reports, the NYC 311 distress index for the " +
        "queried address, and owner litigation flags from the federal docket set — each with source, record id and " +
        "snapshot provenance. Do NOT use it as an appraisal, a credit decision, or proof that a name match is the " +
        "same person: a 311 request is a report, a docket party is not a finding and a name match is not identity; " +
        "every caveat travels in the response. Dollar figures (assessed, market, deltas) are whole-dollar JSON " +
        "numbers, not atomic units or strings; snapshot and asOf are ISO-8601 date/time strings; the x402 price is " +
        "50000 atomic USDC ($0.05). A deployment with no property store loaded answers 503 " +
        "property_store_not_configured before payment and charges nothing. Free tier: 25 calls/day per caller.",
      {
        type: "object",
        properties: {
          address: { type: "string", example: "123 Main St, Albany NY" },
          parcel_id: { type: "string", description: "Parcel id / APN / PIN (parcelId, apn and pin are accepted aliases)." },
          owner: { type: "string", description: "Owner name as written." },
        },
      },
      {
        price: "0.05",
        badRequest: "The body is not JSON or names none of address, parcel_id or owner; `field` names it and nothing was charged.",
        unavailable: "No property serving store is loaded on this deployment (503 property_store_not_configured) or the payment facilitator timed out. Nothing was charged.",
        ok: { description: "The cross-county property answer with provenance, caveats and access terms.", schema: PROPERTY_UNDERWRITE_BODY },
      },
    ),

    /* ------------------------------------------------------------------------------------------------------------
     * intel402 (#594): three separately priced intelligence routes, served here because intel402.xyz is a
     * Cloudflare Pages project a Worker cannot claim. The site quotes these prices; a change here must change
     * the page too, which `check-intel402-site.mjs` enforces from the other side.
     * --------------------------------------------------------------------------------------------------------- */
    "/v1/intel402/seller": paidOperation(
      "What is this seller",
      "One x402 seller as measured in the checked-sellers snapshot: liveness and when it was verified, its lowest " +
        "advertised price, its category and that category's median, and x402scan's attributed income when it has one. " +
        "Use it before paying an origin the agent has not paid before. Do not use it to judge whether the seller's output is " +
        "correct, and a field the snapshot cannot support is absent with a note, never null. " +
        "Input is the query string: ?host=<seller host>. " +
        "The 200 body carries price_paid and a receipt, so the answer states what it cost and proves it was paid for.",
      { type: "object", properties: {} },
      {
        price: "0.02",
        bodyRequired: false,
        parameters: [{ name: "host", in: "query", required: true, schema: { type: "string" }, description: "Seller host, with or without a scheme." }],
        ok: { description: "The seller certificate, with price_paid and the settlement receipt.", schema: INTEL402_SELLER_BODY },
      },
    ),
    "/v1/intel402/category": paidOperation(
      "What does this category cost",
      "A category's seller count and its price distribution (p50 and p90 of each seller's lowest advertised price), " +
        "plus the three sellers x402scan attributes the most payments to, captured and dated. Use it to judge whether " +
        "a price is normal. Do not use it as a market-wide price index, or to compare categories against each other. The seller count is of this snapshot, " +
        "not of the whole market, and `share_answering` is absent " +
        "with a note because the snapshot only lists sellers that answered a challenge. " +
        "Input is the query string: ?c=<category slug>; an unknown slug answers 404 with the available list.",
      { type: "object", properties: {} },
      {
        price: "0.03",
        bodyRequired: false,
        parameters: [{ name: "c", in: "query", required: true, schema: { type: "string" }, description: "Category slug, e.g. `data` or `search`." }],
        ok: { description: "The category price distribution and top sellers, with price_paid and the receipt.", schema: INTEL402_CATEGORY_BODY },
      },
    ),
    "/v1/intel402/cost": {
      /**
       * The free half of the same path (#772): a pre-purchase quote for one named request.
       * It is a GET so it is not in the x402 price table — the buyer sees the price before
       * signing, which is the point, and no receipt is issued because nothing was paid.
       */
      get: {
        summary: "What does this request cost",
        description:
          "A free pre-purchase quote for one exact request: the snapshot's advertised price for the resource named by " +
          "`host` and `resource`, echoed back as `request` so the quote cannot be mistaken for a market statement. " +
          "Use it before signing an x402 payment to know what that call costs. Do NOT use it as a settlement receipt, " +
          "a liveness check, or a market-wide price: it is a dated snapshot row, it excludes the buyer's gas and any " +
          "upstream surcharge, and a resource the snapshot did not verify answers 404 rather than a nearby price. " +
          "Input is the query string: ?host=<seller host>&resource=<path or advertised URL>&method=<optional HTTP method>.",
        operationId: "get_intel402_quote",
        parameters: [
          { name: "host", in: "query", required: true, schema: { type: "string" }, description: "Seller host, with or without a scheme." },
          { name: "resource", in: "query", required: true, schema: { type: "string" }, description: "The request path (`/fetch`) or its advertised URL." },
          { name: "method", in: "query", required: false, schema: { type: "string" }, description: "HTTP method; defaults to the one the snapshot priced." },
        ],
        responses: {
          "200": json("The quote for one request, naming the request it priced. No price_paid and no receipt: nothing was charged.", INTEL402_QUOTE_BODY),
          "400": problem("`host` or `resource` is missing or invalid, or the resource URL names a different host."),
          "404": problem("The snapshot has no priced row for this request; `available_methods` lists the ones it did price."),
        },
      },
      ...paidOperation(
        "What will N calls cost",
        "Arithmetic from the seller's advertised price: total for N calls, per-call price, the category median and the " +
          "percentage difference. Use it to compare an actual quote against the category. Do not use it as a quote, or to decide whether to pay: it excludes " +
          "the buyer's gas and any upstream surcharge; the body's notes say so. " +
          "Input is the query string: ?host=<seller host>&calls=<1..1000000>; calls defaults to 100.",
        { type: "object", properties: {} },
        {
          price: "0.01",
          bodyRequired: false,
          parameters: [
            { name: "host", in: "query", required: true, schema: { type: "string" }, description: "Seller host, with or without a scheme." },
            { name: "calls", in: "query", required: false, schema: { type: "integer", minimum: 1, maximum: 1000000, default: 100 }, description: "How many calls to price." },
          ],
          ok: { description: "The cost comparison, with price_paid and the settlement receipt.", schema: INTEL402_COST_BODY },
        },
      ),
    },

    "/v1/intel402/wallet": paidOperation(
      "What was observed about this wallet",
      "The stored payee-category observations for one EVM address at a pinned Base block height: labels, " +
        "observations with per-source provenance, disagreements kept in full, and the expected sources with " +
        "no row at that height reported as unknown (never as false). Use it before paying an unknown wallet. " +
        "Do not use it as a trust score or a KYC check: the answer has no score, no risk level and no combined " +
        "verdict, and every value is absent with a note rather than null. Input is the query string: " +
        "?address=<0x-prefixed 40-hex EVM address>. An address with no stored observations, or a store without " +
        "a pinned height, answers 404/503 before settlement; the 200 body carries price_paid and a receipt.",
      { type: "object", properties: {} },
      {
        price: "0.02",
        bodyRequired: false,
        parameters: [{ name: "address", in: "query", required: true, schema: { type: "string" }, description: "EVM address, 0x-prefixed 40 hex characters." }],
        ok: { description: "Categorised observations pinned to a Base block height, with price_paid and the settlement receipt.", schema: INTEL402_WALLET_BODY },
      },
    ),

    "/v1/intel402/ask": {
      post: {
        summary: "Ask about an x402 seller or endpoint",
        description:
          "A free, keyed natural-language answer about one x402 seller or endpoint from the committed measured snapshot: " +
          "advertised price, resource rows, 402 challenge metadata, payee, probe/liveness dates, networks (including Stellar) " +
          "and MPP-labelled routes. Send `Authorization: Bearer psk_…` — the free key is the gateway and usage is recorded per key; " +
          "there is no x402 charge and no runtime model call. The answer states the snapshot/row citations and their dates, " +
          "refuses an unknown host (404 seller_not_in_snapshot), and never invents a seller or price. POST a JSON body with a question string field, e.g. What does api.exa.ai charge?.",
        operationId: "ask_intel402",
        security: [{ developerKey: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["question"],
                properties: {
                  question: { type: "string", maxLength: 1000, description: "Natural-language question naming one seller host (and optionally a resource path)." },
                },
              },
            },
          },
        },
        responses: {
          "200": {
            description: "A grounded answer with facts, citations, dates, and the key/usage block.",
            content: { "application/json": { schema: INTEL402_ASK_BODY } },
          },
          "400": problem("The body is not JSON, the question is missing/too long, no seller host was named, or more than one host was named. Nothing is invented."),
          "401": problem("A free API key is required: send `Authorization: Bearer psk_…`. Malformed, unknown or revoked keys also answer 401."),
          "404": problem("The named host is not in the measured snapshot (seller_not_in_snapshot); no price or seller is invented."),
        },
      },
    },

    /* ------------------------------------------------------------------------------------------------------------
     * Free public reads, facilitator surface, writes and transports. None is payable.
     * --------------------------------------------------------------------------------------------------------- */

    /**
     * #806: the sanctions screen. Free and policy-free for now; #807 adds the tier and price, so no
     * `x-payment-info` is declared here and this operation must not be read as a quoted price.
     */
    "/v1/screen": {
      post: {
        summary: "Screen a name against the sanctions index",
        description:
          "Use this immediately before paying or onboarding a counterparty: it returns `match` with every hit's list, " +
          "list version, source URL, source SHA-256, index build timestamp and record id, or `no-match` with the list " +
          "versions that were actually checked. Do NOT read a 503 as clean: a missing or unreadable index answers " +
          "`503 screen_index_unavailable` and says no verdict was made, because 'we could not screen' is not 'no match'. " +
          "Matching normalises case, punctuation, diacritics and whitespace and compares both the primary name and every " +
          "alias; `matchedOn` and `matchedValue` say which field matched, and `band` labels an exact hit separately from " +
          "the conservative fuzzy band. Every attribution field is read from `docs/state/sanctions/manifest.json`; nothing " +
          "is typed in the route. This is a name screen against three public lists, not a determination that a person or " +
          "entity is sanctioned, and it is not legal advice.",
        operationId: "post_screen",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["name"],
                properties: {
                  name: {
                    type: "string",
                    minLength: 1,
                    maxLength: 200,
                    description: "The name to screen. Trimmed; must contain at least one letter or digit.",
                  },
                },
              },
            },
          },
        },
        responses: {
          "200": json(
            "A verdict: attributed hits (`match`) or the list versions checked (`no-match`). Neither takes a payment.",
            SCREEN_RESPONSE_SCHEMA,
          ),
          "400": problem(
            "`name` is missing, empty, not a string, longer than 200 characters, or has no letters or digits. The field is " +
              "named and `is_retriable` is false.",
          ),
          "503": problem(
            "The committed sanctions index or manifest is missing, unreadable or inconsistent, or a source is a declared " +
              "gap. No verdict was given and this must not be read as `no-match`; retry after `retry_after_seconds`.",
          ),
        },
      },
    },
    /**
     * #2054: the entity screen. Free like `/v1/screen`; no `x-payment-info` is declared, so it is
     * not a quoted price. It separates exact identifier matches from name matches, never emits a
     * numeric risk score, and declares its docket and UN gaps instead of fabricating them.
     */
    "/v1/screen/entity": {
      post: {
        summary: "Screen an entity for sanctions hits, docket status and offshore-registry links",
        description:
          "Use this when you need an entity's sanctions hits, docket status and offshore-registry links with provenance, " +
          "not just a name screen. It separates exact identifier matches (`identifier_matches`) from name matches with a " +
          "confidence (`name_matches`), and never emits a numeric risk score. Do NOT use it as an identification or a legal " +
          "conclusion: a name match is not an identification and a sanctions-list hit is not a finding of wrongdoing. Do NOT " +
          "read `active_dockets.count: null` as zero: no CC0-licensed docket index is loaded, so the count is a declared gap " +
          "with its source URL and read date. UN is not in the committed index and is listed in `sanctions_hit.listsNotChecked`; " +
          "a clean result here is not a clean UN result. Free for now, no payment. `provenance_urls` gives the source URL " +
          "and dates for every data field, and `listsChecked` names the list versions actually read.",
        operationId: "post_screen_entity",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["name"],
                properties: {
                  name: {
                    type: "string",
                    minLength: 1,
                    maxLength: 200,
                    description: "The entity name to screen. Trimmed; must contain at least one letter or digit.",
                    example: "Acme Holdings Ltd",
                  },
                  identifiers: {
                    type: "array",
                    maxItems: 25,
                    items: ENTITY_IDENTIFIER_SCHEMA,
                    description:
                      "Exact identifiers the caller already holds (e.g. OFAC SDN number, passport, registration number, IMO, LEI). The committed index carries no identifier field, so these are echoed and reported as not compared rather than guessed.",
                  },
                  jurisdiction: {
                    type: "string",
                    maxLength: 64,
                    description: "Optional jurisdiction code or name (e.g. `GB`, `NZ`, `Panama`) used to pick registry search links.",
                    example: "GB",
                  },
                  include: {
                    type: "array",
                    items: { type: "string", enum: ["sanctions", "dockets", "offshore"] },
                    uniqueItems: true,
                    maxItems: 3,
                    description: "Which sections to run. Default: all three. Omitting a section makes its fields null/empty with a note, never a clean result.",
                  },
                },
              },
            },
          },
        },
        responses: {
          "200": json(
            "The separated matches, section results and provenance. Free; no payment is taken and no risk score is emitted.",
            ENTITY_RESPONSE_SCHEMA,
          ),
          "400": problem(
            "The body is not JSON, `name` is missing/empty/invalid, or `identifiers`/`jurisdiction`/`include` has the wrong " +
              "shape or an unknown include value. The offending field is named and `is_retriable` is false.",
          ),
          "503": problem(
            "The committed sanctions index or manifest is missing, unreadable, inconsistent, or lacks a required OFAC/EU/UK " +
              "list. No verdict was given; this must not be read as clean. Retry after `retry_after_seconds`.",
          ),
        },
      },
    },
    "/health": {
      get: {
        summary: "Liveness and telemetry-pipe health",
        description:
          "Use this to check that the Worker answers and whether the event pipe is configured and dropping writes. " +
          "Do NOT use it as a readiness check for the paid path: `/health` answers 200 even when the facilitator is " +
          "unreachable, and the operational flags for that are on `/v1/public/status`. The body is booleans and a drop " +
          "counter — no secret values are ever included.",
        operationId: "get_health",
        responses: {
          "200": json("The service is up. `telemetry.configured` false means events cannot be written at all.", HEALTH_SCHEMA),
        },
      },
    },
    "/v1/public/status": {
      get: {
        summary: "Operational status: flags, incidents and published limits",
        description:
          "Use this to find out whether the service is degraded before blaming your own request. Do NOT use it to " +
          "evaluate a payment; it has no verdict. `status` is derived from the issue flags: a failed-settlement, " +
          "facilitator-error or block-rate flag is an outage, any other triggered flag is degraded. With telemetry " +
          "unconfigured it still answers 200 with an empty feed and `note: telemetry_unconfigured`, so an empty list " +
          "must not be read as a healthy one.",
        operationId: "get_public_status",
        responses: {
          "200": json("The current status document. Always 200; absence of telemetry is a `note`, not an error.", STATUS_SCHEMA),
        },
      },
    },
    "/v1/deny-list": {
      get: {
        summary: "The public deny list as JSON with per-entry provenance",
        description:
          "Use this to check an address or sync a payment guard against the same deny lists the /lists page shows. " +
          "Do NOT use it as a compliance product or as proof that an unlisted address is safe: it is exact-address " +
          "matching against public lists, each entry carries its source and dates, and absence is not clearance. " +
          "Free and no key; the stated limit is 120 requests per 60 seconds per IP per Worker instance, echoed in the " +
          "RateLimit headers and the body's rateLimit object. `entries` holds one row per address per list (234 list " +
          "memberships today, 230 unique addresses): {address, list, source, retrievedAt, lastChangedAt}, where `list` " +
          "is one of ofac, drainers, nonReceivable, circleBlacklist and a null date means the page records no such date.",
        operationId: "get_deny_list",
        responses: {
          "200": json("The deny list: entries with per-entry provenance, generatedAt and the stated rateLimit.", {
            type: "object",
            required: ["entries", "generatedAt", "rateLimit"],
            properties: {
              entries: {
                type: "array",
                items: {
                  type: "object",
                  required: ["address", "list", "source", "retrievedAt", "lastChangedAt"],
                  properties: {
                    address: { type: "string", pattern: "^0x[0-9a-f]{40}$" },
                    list: { type: "string", enum: ["ofac", "drainers", "nonReceivable", "circleBlacklist"] },
                    source: { type: ["string", "null"], description: "Publisher URL or source citation; null only if the list has no source." },
                    retrievedAt: { type: ["string", "null"], description: "ISO date or timestamp this repository retrieved/read the entry." },
                    lastChangedAt: { type: ["string", "null"], description: "Upstream change or on-chain event timestamp; null when not recorded (drainers, sinks)." },
                  },
                },
              },
              generatedAt: { type: "string", description: "Date the list manifest was generated, shared with the /lists page." },
              rateLimit: {
                type: "object",
                properties: {
                  limit: { type: "integer" },
                  windowSeconds: { type: "integer" },
                  scope: { type: "string" },
                  note: { type: "string" },
                },
              },
            },
          }),
          "429": json("Rate limit exceeded for this IP on this Worker instance; Retry-After is set.", {
            type: "object",
            properties: {
              error: { type: "string", const: "rate_limited" },
              detail: { type: "string" },
              limit: { type: "integer" },
              windowSeconds: { type: "integer" },
              retryAfterSeconds: { type: "integer" },
              scope: { type: "string" },
            },
          }),
        },
      },
    },
    "/v1/public/chain.json": {
      get: {
        summary: "Latest Base mainnet block and gas price",
        description:
          "Use this to display live chain facts from PayStage's origin instead of calling a public RPC from the browser. " +
          "Do NOT use it as a settlement proof: it is an observation of Base, not of any payment. The route tries several " +
          "no-key RPCs and answers 200 in every case; when none answers, `ok` is false, `block`/`gasGwei` are null and " +
          "`note` says the RPC did not answer rather than implying a chain stall. Cached for three seconds.",
        operationId: "get_public_chain",
        responses: {
          "200": json("The chain snapshot, fresh or explicitly marked unavailable.", CHAIN_SCHEMA),
        },
      },
    },
    "/v1/public/example-receipt.json": {
      get: {
        summary: "One real signed receipt, as an example",
        description:
          "Use this to check a receipt verifier offline before trusting a live bundle. Do NOT use it as a record of any " +
          "particular payment: it is a fixed committed example, served with the public key at " +
          "`/v1/public/example-key.json`. The body is a signed PayStage receipt; its exact shape is the receipt format " +
          "the evaluation operations return in their `receipt` field, not a separate schema.",
        operationId: "get_example_receipt",
        responses: {
          "200": {
            description: "The example signed receipt, served inline as `application/json` with an inline content-disposition.",
            content: { "application/json": { schema: { type: "object" } } },
          },
        },
      },
    },
    "/v1/public/example-key.json": {
      get: {
        summary: "The public key that signed the example receipt",
        description:
          "Use this with `/v1/public/example-receipt.json` to verify the example offline. Do NOT use it as the live key " +
          "set: the deployed receipt keys are listed by the receipt-key document, and this is the committed example's " +
          "key. The body is a JWK-shaped public key; there is no private material here.",
        operationId: "get_example_key",
        responses: {
          "200": {
            description: "The example public key, served inline as `application/json`.",
            content: { "application/json": { schema: { type: "object" } } },
          },
        },
      },
    },
    "/supported": {
      get: {
        summary: "x402 facilitator discovery document",
        description:
          "Use this to discover which scheme/network pairs this host settles for and which signer address it uses. " +
          "Do NOT use it to verify a payment; that is `POST /verify`. The body is exactly `SupportedResponse` from " +
          "`@x402/core` — `{ kinds, extensions, signers }` — and nothing is added at the top level. It answers 200 in " +
          "every deployment mode; the `x-paystage-facilitator` header says which one (`self`, `self-unconfigured`, " +
          "`cdp`). Only in `self` mode do `/verify` and `/settle` actually settle.",
        operationId: "get_supported",
        responses: {
          "200": {
            description: "The protocol's SupportedResponse. `signers` is `{}` until a settling key is loaded; that is not an error.",
            headers: {
              "x-paystage-facilitator": {
                description: "Which mode produced this document.",
                schema: { type: "string", enum: ["self", "self-unconfigured", "cdp"] },
              },
            },
            content: { "application/json": { schema: SUPPORTED_SCHEMA } },
          },
        },
      },
    },
    "/verify": {
      post: {
        summary: "Verify an x402 v2 payment without settling it",
        description:
          "Use this to ask the facilitator whether a signed payment would be accepted. Do NOT use it to move funds; " +
          "`POST /settle` is the write. The body is x402 v2's `VerifyRequest` (`{ x402Version?, paymentPayload, " +
          "paymentRequirements }`) and the response is its `VerifyResponse`. A payment that is well-formed but invalid " +
          "answers **200** with `isValid: false` — a 4xx means the request itself was malformed, not that the payment " +
          "was refused. Answers 503 when this deployment has no local facilitator loaded.",
        operationId: "post_verify",
        requestBody: { required: true, content: { "application/json": { schema: FACILITATOR_REQUEST_SCHEMA } } },
        responses: {
          "200": json("The verification result. `isValid: false` is a refused payment, not a failed request.", VERIFY_RESPONSE_SCHEMA),
          "400": json("The JSON or the x402 v2 fields were malformed. Fix the body; retrying it unchanged will fail the same way.", FACILITATOR_ERROR_SCHEMA),
          "503": json("No local facilitator is configured on this deployment (`FACILITATOR_MODE` is not `self`, or no gas key is loaded).", FACILITATOR_ERROR_SCHEMA),
        },
      },
    },
    "/settle": {
      post: {
        summary: "Settle an x402 v2 payment on chain",
        description:
          "Use this to submit a payment the seller has accepted. Do NOT use it to test a payment: settlement moves funds, " +
          "and `/verify` answers the same validity question without a transaction. The body is x402 v2's `SettleRequest` " +
          "and the response is its `SettleResponse`; a rejected settlement answers **200** with `success: false`. Answers " +
          "503 when no local facilitator is loaded, before any funds can move.",
        operationId: "post_settle",
        requestBody: { required: true, content: { "application/json": { schema: FACILITATOR_REQUEST_SCHEMA } } },
        responses: {
          "200": json("The settlement result. `success: false` is a refused settlement, not a failed request.", SETTLE_RESPONSE_SCHEMA),
          "400": json("The JSON or the x402 v2 fields were malformed. Nothing was submitted.", FACILITATOR_ERROR_SCHEMA),
          "503": json("No local facilitator is configured on this deployment, so nothing was submitted.", FACILITATOR_ERROR_SCHEMA),
        },
      },
    },
    "/openapi.json": {
      get: {
        summary: "This document",
        description:
          "Use this to load the API contract into a client or discovery indexer. Do NOT use it to discover x402 pricing " +
          "only: the eight paid operations carry `x-payment-info`, and the rest of this document is free public surface. " +
          "The response is the OpenAPI 3.1 object itself, cached for an hour.",
        operationId: "get_openapi",
        responses: {
          "200": {
            description: "The OpenAPI 3.1 document, served as `application/json` with CORS open to any origin.",
            content: { "application/json": { schema: { type: "object" } } },
          },
        },
      },
    },

    "/runs/:id": {
      get: {
        summary: "Read one stored evidence bundle",
        description:
          "Use this to audit a past decision from its content-addressed id (the `bundle_id` an evaluation returned). " +
          "Do NOT use it to make a new decision: it is a read of storage and never evaluates. The id is the SHA-256 of " +
          "the canonical inputs — 64 lowercase hex characters — and an unknown id answers 404, not an empty 200. With no " +
          "`format`, the response is one markdown document containing events.jsonl, proof, receipt and summary.md; " +
          "`?format=json` returns all four as structured JSON, and the other formats return the single artefact with its " +
          "own content type. Storage that is missing or throwing answers 503, never an empty bundle.",
        operationId: "get_run",
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            description: "The bundle id: 64 lowercase hex characters (SHA-256 of the canonical inputs).",
            schema: { type: "string", pattern: "^[0-9a-f]{64}$" },
          },
          {
            name: "format",
            in: "query",
            required: false,
            description:
              "Omit for the combined markdown document. `json` returns the structured bundle, `events` NDJSON, `proof` and `receipt` JSON, `summary` markdown.",
            schema: {
              type: "string",
              enum: ["markdown", "json", "events", "proof", "summary", "receipt"],
              default: "markdown",
            },
          },
        ],
        responses: {
          "200": {
            description:
              "The requested artefact. `format` selects the media type: no format is one markdown document containing all " +
              "four artefacts, `json` is the structured bundle below, `events` is NDJSON, `proof` and `receipt` are the " +
              "single stored JSON object, and `summary` is markdown.",
            content: {
              "text/markdown": { schema: { type: "string", description: "The combined bundle, or the summary when `format=summary`." } },
              "application/json": {
                schema: {
                  anyOf: [
                    RUN_JSON_SCHEMA,
                    { type: "object", description: "The single stored `proof` or `receipt` object when that format is requested." },
                  ],
                },
              },
              "application/x-ndjson": { schema: { type: "string", description: "The stored events, one JSON object per line." } },
            },
          },
          "400": problem("`format` is not one of the supported values. The value is repeated in the problem's `field`/`detail`."),
          "404": problem("The id is not a bundle id, no bundle exists with it, or `format=receipt` was asked for a bundle whose evaluation issued no receipt."),
          "503": problem("Storage is not configured, did not answer, or returned a corrupt artefact. This is an outage, not an absent bundle."),
        },
      },
    },
    "/wallets/:address": {
      get: {
        summary: "What sources observed about one payee",
        description:
          "Use this to read the stored observations about a payment address: labels, the source and read date behind " +
          "each one, and fields two sources disagree about. Three address families are served: Base-EVM `0x…` " +
          "(lower-cased), Solana base58 and Stellar `G…` (both case-preserved) — the non-EVM rows come from " +
          "`solana-rpc` / `stellar-horizon` sources and the EVM rows from `base-rpc …`. `last_collected_at` is the " +
          "store-wide newest observed_at (null before any collection run has written rows) and `observation_count` is " +
          "the count for this address. Do NOT use it as a trust score: there is no score, no trust level and no " +
          "aggregated verdict, because the observations cannot support one. An address with no rows answers 200 with " +
          "empty arrays — that is a real answer; missing or failed storage answers 503, never an empty 200.",
        operationId: "get_wallet",
        parameters: [
          {
            name: "address",
            in: "path",
            required: true,
            description:
              "An EVM 0x address (40 hex, case-insensitive), a Solana base58 public key (32–44 chars), or a Stellar " +
              "G… public key (56 chars). Only the EVM form is normalised; base58 and base32 are case-sensitive.",
            schema: { type: "string", pattern: "^(0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44}|G[A-Z2-7]{55})$" },
          },
        ],
        responses: {
          "200": json("The observations and their categories. Empty arrays mean nothing was observed, not that the address is clean.", WALLET_SCHEMA),
          "400": problem("`address` is not an EVM, Solana or Stellar address shape."),
          "503": problem("Payee storage is not configured, did not answer, or returned a corrupt row. The 503 distinguishes 'could not look' from 'looked and found nothing'."),
        },
      },
    },
    "/v1/mandate/:serial": {
      get: {
        summary: "Read the live record behind a Vouch pass",
        description:
          "Use this when scanning a pass or checking whether an authority still exists: it returns the status, the scope " +
          "the principal signed, the self-asserted principal and the verdict a seller should take. Do NOT use it to mint " +
          "or revoke a mandate; those are the bearer-gated POST operations. An unknown serial answers **200** with " +
          "`status: \"unknown\"` — not 404, because 'unknown' is an answer a scanner can act on. Expiry is recomputed at " +
          "read time and revocation outranks it. It also carries the pass's per-attempt charge rows for its rolling window " +
          "(amount, request id, tx hash, allowed/refused and the refusing rule) from the existing event rows; a serial with none " +
          "says `no charges recorded` rather than an empty array or `$0 spent`, and no payer, agent or total is returned. Never cached.",
        operationId: "get_mandate",
        parameters: [
          {
            name: "serial",
            in: "path",
            required: true,
            description: "The pass serial.",
            schema: MANDATE_SERIAL_SCHEMA,
          },
        ],
        responses: {
          "200": json("The mandate record, or an all-unknown record for a serial this deployment does not know.", MANDATE_SCHEMA),
          "400": problem("`serial` does not match either accepted serial form. Strict on purpose: a loose segment turns this into a directory probe."),
          "503": problem("The mandate store was configured but the read failed. Failed closed rather than reported as `unknown`, because 'could not check' is not 'no such mandate'."),
        },
      },
    },
    "/v1/public/rollup": {
      get: {
        summary: "A unit's mandate totals including every descendant",
        description:
          "Use this to read one tenant-scoped org unit and its subtree in a single answer. Do NOT use it to audit an " +
          "individual payment: `spend_minor` is only attributable when the event rows carry a mandate serial, and " +
          "without that join the route returns 0 **with** `spend_unavailable_reason` naming the gap. Mandate counts and " +
          "the descendant list are always real; a zero without its reason is the failure this contract exists to prevent. " +
          "Matching is by whole path segment, so `paystage/eng` never includes `paystage/engineering`.",
        operationId: "get_public_rollup",
        parameters: [
          {
            name: "unit",
            in: "query",
            required: true,
            description: "The org unit path to roll up, e.g. `paystage/eng`. Its first segment is the tenant.",
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": json("The unit's totals and descendants. Check for the `*_unavailable_reason` fields before reading a zero as measured.", ROLLUP_SCHEMA),
          "400": problem("`unit` is missing or is not a valid org unit path."),
          "503": problem("No roll-up store is configured, or the read failed. Never answered with zeros, because that would look like a total."),
        },
      },
    },
    "/statement": {
      get: {
        summary: "One month of settled payments in integer cents",
        description:
          "Use this to read a calendar month of settled payments: the cents total, the call count, the first and last " +
          "settlement, and per-buyer and per-seller breakdowns. `format=csv&party=buyer|seller` returns a downloadable " +
          "CSV rendered from the same body, with a footer naming the rounding residual and its account. Do NOT read a " +
          "party row total as the month total without the residual: sub-cent amounts are rounded per row and once at " +
          "the aggregate, so `rows_cents_sum = total_cents + residual_cents` and the residual posts to `rounding:period`. " +
          "A counterparty is a business name from the verified payee registry or an explicit `name_known: false` with a " +
          "reason — never a name derived from an address.",
        operationId: "get_statement",
        parameters: [
          {
            name: "period",
            in: "query",
            required: true,
            description: "The calendar month to total, YYYY-MM, in UTC.",
            schema: { type: "string", pattern: "^\\d{4}-(0[1-9]|1[0-2])$" },
          },
          {
            name: "format",
            in: "query",
            required: false,
            description: "Omit or `json` for the statement body; `csv` for a party download.",
            schema: { type: "string", enum: ["json", "csv"] },
          },
          {
            name: "party",
            in: "query",
            required: false,
            description: "Required when `format=csv`: which party's rows to download.",
            schema: { type: "string", enum: ["buyer", "seller"] },
          },
        ],
        responses: {
          "200": {
            description: "The period statement, or a CSV when `format=csv`. The CSV footer carries the residual and its account.",
            content: {
              "application/json": { schema: STATEMENT_SCHEMA },
              "text/csv": { schema: { type: "string" } },
            },
          },
          "400": problem("`period` is missing or is not YYYY-MM, or `format`/`party` is not a supported combination."),
          "503": problem("The settlement store is not configured or did not answer. No zero statement is substituted for a failed read."),
        },
      },
    },
    "/v1/guard-verdict": {
      post: {
        summary: "Record an opt-in x402-guard verdict",
        description:
          "Use this when `guardFetch({ telemetryUrl })` opted in and you want refusals recorded even after the response " +
          "is gone. Do NOT use it to make a decision: it records a verdict your client already made and returns no " +
          "verdict. The body is deliberately narrow — `verdict`, up to 20 `reasonCodes`, the payee and a timestamp; no " +
          "wallet address, signature or request body is accepted. Answers 202 because the write is fire-and-forget.",
        operationId: "post_guard_verdict",
        requestBody: { required: true, content: { "application/json": { schema: GUARD_VERDICT_BODY } } },
        responses: {
          "202": json("Accepted for recording. The write may outlive the response; a storage failure is not reported here.", {
            type: "object",
            required: ["ok"],
            properties: { ok: { type: "boolean", enum: [true] } },
          }),
          "400": json("The JSON could not be parsed, or the body failed validation (`error` is `invalid_json` or `invalid_verdict`, with `detail` on the field).", {
            type: "object",
            properties: { error: { type: "string" }, detail: { type: "string" } },
          }),
        },
      },
    },
    "/v1/mandate": {
      post: {
        summary: "Mint a mandate record from a signed envelope",
        description:
          "Use this as the write half of a Vouch authority, with a service token. Do NOT use it as a paid evaluation: " +
          "it is gated by a bearer token, not x402, and never evaluates a payment. The body is " +
          "`{ envelope, revocations?, org_unit? }`; the signed envelope is verified before anything is written, the serial " +
          "comes from the envelope (never a body-level `serial`), and an existing row is never overwritten — a revoked " +
          "serial stays revoked. Success is 201 with the serial and where to verify it, not a second copy of the authority.",
        operationId: "post_mandate",
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["envelope"],
                properties: {
                  envelope: { type: "object", description: "The signed mandate envelope. Its `serial` is the record's identity." },
                  revocations: { type: "array", items: { type: "object" }, description: "Signed revocation statements the caller has seen." },
                  org_unit: { type: "string", description: "Optional allocation label in the tenant's own tree, e.g. `paystage/eng`." },
                },
              },
            },
          },
        },
        responses: {
          "201": json("Minted. The serial and its verification URL; the envelope is not echoed.", {
            type: "object",
            required: ["serial", "verification_url"],
            properties: {
              serial: { type: "string" },
              verification_url: { type: "string", format: "uri" },
            },
          }),
          "400": problem("The JSON, envelope, revocations, org unit or signature was rejected. The problem's `error` names which."),
          "401": problem("The bearer token is missing or wrong. The check happens before the body is parsed, so an unauthenticated caller learns nothing about envelope validation."),
          "409": problem("The serial already exists (an already-minted or revoked mandate). A serial is never overwritten; a revoked one keeps its revocation."),
          "503": problem("This deployment cannot mint (no store, token, tenant or verification keys), or the store read/write failed. Nothing was written."),
        },
      },
    },
    "/v1/mandate/:serial/revoke": {
      post: {
        summary: "Revoke a mandate with a signed statement",
        description:
          "Use this to end an authority, with the same bearer token and the same signed statement a seller would verify. " +
          "Do NOT use it to mint or read a mandate. The body is the revocation statement itself, not a wrapper; the path " +
          "must name the same serial as the statement, and a mismatch is a 400 rather than a silent no-op. The call is " +
          "idempotent: a second revoke answers 409 with the first `revoked_at` and writes nothing.",
        operationId: "post_mandate_revoke",
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: "serial",
            in: "path",
            required: true,
            description: "The mandate serial being revoked. Must match the statement's `serial`.",
            schema: MANDATE_SERIAL_SCHEMA,
          },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["v", "serial", "revoked_at", "kid", "signature"],
                description: "A signed revocation statement. `reason` is optional.",
                properties: {
                  v: { type: "integer", enum: [1], description: "Statement version. Only version 1 is understood." },
                  serial: { type: "string", description: "Must equal the path serial." },
                  kid: { type: "string", description: "The key id that signed the statement." },
                  signature: { type: "string", description: "The statement's ES256 signature." },
                  revoked_at: { type: "string", format: "date-time", description: "When the principal revoked; must parse as ISO 8601, and the first value stands on repeat calls." },
                  reason: { type: "string", description: "Optional human reason." },
                },
              },
            },
          },
        },
        responses: {
          "200": json("Revoked. The stored record's status is now `revoked` and every check answers `do_not_trust`.", {
            type: "object",
            required: ["serial", "revoked_at", "status"],
            properties: {
              serial: { type: "string" },
              revoked_at: { type: "string" },
              status: { type: "string", enum: ["revoked"] },
            },
          }),
          "400": problem("The JSON, statement, serial or signature was rejected, or the statement names a different serial than the path."),
          "403": problem("The bearer token is missing or wrong. Checked before the body, so nothing about the statement leaks."),
          "404": problem("No mandate exists with this serial. A revocation cannot create one."),
          "409": problem("Already revoked. The body repeats the first `revoked_at`; treat it as success and do not retry the write."),
          "503": problem("This deployment cannot revoke (no store, token or verification keys), or the store read/write failed."),
        },
      },
    },
    "/v1/mandate/request": {
      post: {
        summary: "Ask a person to approve a standing mandate with one tap",
        description:
          "Use this when an agent wants to buy from one seller repeatedly and needs a standing permission instead of asking " +
          "for every purchase. Do NOT use it to move money, hold a balance, or mint a mandate yourself: it creates a pending " +
          "request and an approval_url for a person to approve; no mandate exists until POST /v1/mandate/request/:id/approve " +
          "is called. Body fields counterparty (host, URL or 0x payee), amount (positive whole-USDC decimal string with at most " +
          "6 decimals, e.g. \"0.02\") and purpose (one sentence) are required; cap defaults to 100 × amount and period_seconds " +
          "defaults to 86400. The response carries the seller board row (verified payee and deny-list state) the approval card " +
          "will show. The id in approval_url is a 128-bit capability; never log or publish it.",
        operationId: "post_mandate_request",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["counterparty", "amount", "purpose"],
                properties: {
                  counterparty: { type: "string", description: "Seller host (e.g. api.vendor.example), its URL, or its 0x payee address.", example: "api.nansen.ai" },
                  amount: { type: "string", description: "Price of one purchase in whole USDC, decimal string with at most 6 decimals.", example: "0.02" },
                  purpose: { type: "string", description: "One sentence describing what the agent is buying.", example: "Company registry lookup for the Q4 supplier review" },
                  cap: { type: "string", description: "Rolling-window ceiling in whole USDC; defaults to 100 × amount.", example: "1.99" },
                  period_seconds: { type: "integer", description: "Length of the rolling period and mandate lifetime in seconds; default 86400.", example: 86400 },
                  agent: { type: "string", description: "Self-asserted name of the agent receiving authority; defaults to `agent`." },
                  principal: { type: "string", description: "Self-asserted name of the person granting authority; defaults to `the person who approved`." },
                  payee: { type: "string", description: "Optional 0x payee address when the host is not in the verified-payee registry.", example: "0x2222222222222222222222222222222222222222" },
                },
              },
            },
          },
        },
        responses: {
          "201": json("Pending request created. The card can read cap, period and the seller board row; approval_url is the one-tap link.", {
            type: "object",
            required: ["id", "status", "approval_url", "amount", "cap", "period_seconds", "seller"],
            properties: {
              id: { type: "string", pattern: "^mreq_[A-Za-z0-9_-]{22,64}$" },
              status: { type: "string", enum: ["pending"] },
              approval_url: { type: "string", format: "uri" },
              cap: { type: "string" },
              period_seconds: { type: "integer" },
              seller: { type: "object", description: "Verified-payee and deny-list row shown on the approval card." },
            },
          }),
          "400": problem("The JSON or one of counterparty, amount, purpose, cap, period_seconds, agent, principal or payee failed validation. The problem's `field` names the one to fix."),
          "503": problem("This deployment has no request store or approval store configured, or the store did not answer. No request was created."),
        },
      },
    },
    "/v1/mandate/request/:id": {
      get: {
        summary: "Read one standing-approval request and its seller board row",
        description:
          "Use this to render the approval card or for an agent to poll until its request is approved and read the mandate " +
          "serial. Do NOT use it to approve or revoke; those are POST operations. The id is the 128-bit capability from " +
          "approval_url, so the route is public and never cached. `status` is pending, approved, revoked, expired or denied; " +
          "the seller row carries verified_payee and deny_list state with the time they were checked.",
        operationId: "get_mandate_request",
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            description: "The request id from approval_url (mreq_ followed by 22-64 URL-safe characters).",
            schema: { type: "string", pattern: "^mreq_[A-Za-z0-9_-]{22,64}$", example: "mreq_aaaaaaaaaaaaaaaaaaaaaaaa" },
          },
        ],
        responses: {
          "200": json("The approval card's data, including status, cap, period, seller board row and (once approved) the mandate serial.", {
            type: "object",
            required: ["id", "status", "status_message", "amount", "cap", "period_seconds", "seller", "mandate"],
            properties: {
              id: { type: "string" },
              status: { type: "string", enum: ["pending", "approved", "revoked", "expired", "denied"] },
              status_message: { type: "string" },
              amount: { type: "string" },
              cap: { type: "string" },
              period_seconds: { type: "integer" },
              approve_available: { type: "boolean" },
              revoke_available: { type: "boolean" },
              seller: { type: "object" },
              mandate: { type: ["object", "null"] },
            },
          }),
          "400": problem("The id is not a request id."),
          "404": problem("No request is stored with that id."),
          "503": problem("The approval request store is not configured or did not answer."),
        },
      },
    },
    "/v1/mandate/request/:id/approve": {
      post: {
        summary: "Approve a standing request in one tap and sign its mandate",
        description:
          "Use this when the person taps approve on the card. Do NOT use it to change the cap or period after the request " +
          "was created: the stored request's amount, cap, period_seconds and one allowed payee are what get signed. It is " +
          "idempotent for an already-approved request (the same serial comes back, no second mandate is minted); a " +
          "deny-listed counterparty is refused with 409 and no mandate is written. The response is the approval view with " +
          "`status: approved` and `mandate.serial`.",
        operationId: "post_mandate_request_approve",
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            description: "The request id from approval_url.",
            schema: { type: "string", pattern: "^mreq_[A-Za-z0-9_-]{22,64}$" },
          },
        ],
        responses: {
          "200": json("Approved (or already approved). The mandate serial and its visible cap and period.", {
            type: "object",
            required: ["id", "status", "cap", "period_seconds", "mandate"],
            properties: {
              status: { type: "string", enum: ["approved", "expired"] },
              cap: { type: "string" },
              period_seconds: { type: "integer" },
              mandate: { type: "object", required: ["serial"], properties: { serial: { type: "string" } } },
            },
          }),
          "400": problem("The id is not a request id."),
          "404": problem("No request is stored with that id."),
          "409": problem("The request is expired, revoked, denied, or names a deny-listed counterparty; no mandate was issued."),
          "503": problem("Approval is not configured (store, tenant, signing key or verification keys), or signing/storing failed."),
        },
      },
    },
    "/v1/mandate/request/:id/revoke": {
      post: {
        summary: "Revoke the mandate an approval issued, effective immediately",
        description:
          "Use this when the person who approved a request changes their mind. Do NOT use it to revoke before approval or " +
          "to delete the record: it signs a statement over the stored mandate and flips it to revoked, which outranks " +
          "expiry on the public read and the next spend. It is idempotent: a second call returns 200 with `already_revoked: " +
          "true` and the first timestamp. The response's status_message says the mandate can no longer pay.",
        operationId: "post_mandate_request_revoke",
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            description: "The request id from approval_url.",
            schema: { type: "string", pattern: "^mreq_[A-Za-z0-9_-]{22,64}$" },
          },
        ],
        responses: {
          "200": json("Revoked (or already revoked). The signed revocation is in force on the mandate record.", {
            type: "object",
            required: ["id", "status", "status_message", "mandate"],
            properties: {
              status: { type: "string", enum: ["revoked"] },
              status_message: { type: "string" },
              already_revoked: { type: "boolean" },
              mandate: { type: "object", properties: { serial: { type: "string" }, revoked_at: { type: "string" } } },
            },
          }),
          "400": problem("The id is not a request id."),
          "404": problem("No request or stored mandate exists for that id."),
          "409": problem("The request has not been approved, so there is no mandate to revoke."),
          "503": problem("Revocation is not configured, the signing key failed, or the store did not answer."),
        },
      },
    },
    "/v1/mandate/:serial/spend": {
      post: {
        summary: "Settle one identical purchase against a mandate's rolling cap",
        description:
          "Use this for the agent's next purchase under an approved mandate: no person is prompted, and the stored spend " +
          "ledger is checked against the same per-payment, payee, expiry, revocation and rolling-window rules a seller " +
          "would apply. Do NOT use it to move funds or to create authority: it records one settled purchase row and " +
          "answers 200 with `settled: true`, or 403 with the `rule` that fired (per-payment, payee, expiry, window or " +
          "revoked). `amount` is a whole-USDC decimal string; `payee` may be omitted when the mandate allows one payee. " +
          "The purchase that would exceed window_amount is refused and not recorded.",
        operationId: "post_mandate_spend",
        parameters: [
          {
            name: "serial",
            in: "path",
            required: true,
            description: "The mandate serial from the approved request.",
            schema: MANDATE_SERIAL_SCHEMA,
          },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["amount"],
                properties: {
                  amount: { type: "string", description: "Purchase amount in whole USDC, decimal string up to 6 decimals.", example: "0.02" },
                  payee: { type: "string", description: "Optional seller 0x address; required only when the mandate does not allow exactly one payee.", example: "0x93053f1e7a5efeda532fe69cbbe43cbec3a0f13f" },
                },
              },
            },
          },
        },
        responses: {
          "200": json("Settled and recorded under the mandate. Remaining window headroom is stated.", {
            type: "object",
            required: ["ok", "settled", "serial", "amount", "window_spent", "window_remaining"],
            properties: {
              ok: { type: "boolean", enum: [true] },
              settled: { type: "boolean", enum: [true] },
              serial: { type: "string" },
              amount: { type: "string" },
              window_spent: { type: "string" },
              window_remaining: { type: "string" },
            },
          }),
          "400": problem("The serial or body is malformed, or the amount is not a positive USDC decimal string."),
          "403": problem("The mandate refused the purchase. The body carries `rule` (per-payment, payee, expiry, window or revoked) and `reason`."),
          "404": problem("No mandate is stored with that serial."),
          "503": problem("The mandate store or spend ledger is not configured or did not answer. Nothing was settled."),
        },
      },
    },
    "/v1/passes/register": {
      post: {
        summary: "Register an Apple Wallet device for a pass",
        description:
          "Wallet calls this after a pass is installed. Body is `{ deviceLibraryIdentifier, passTypeIdentifier, " +
          "serialNumber, pushToken }`. Authenticated with the pass's own token as `Authorization: ApplePass <token>`. " +
          "Returns 201 for a new registration and 200 for a re-registration, because Wallet branches on the difference.",
        operationId: "post_pass_register",
        responses: {
          "200": { description: "This device was already registered; the push token and updated tag were refreshed." },
          "201": { description: "A new registration was stored." },
          "400": problem("The body is not JSON or a required field is missing/empty."),
          "401": problem("The ApplePass token is missing or was minted for another pass serial."),
          "503": problem("This deployment has no registration store or no pass auth secret."),
        },
      },
      delete: {
        summary: "Unregister an Apple Wallet device from a pass",
        description:
          "Pass `deviceLibraryIdentifier`, `passTypeIdentifier` and `serialNumber` as query parameters (a JSON body is " +
          "accepted too). Idempotent: 200 whether a row was deleted or was already absent.",
        operationId: "delete_pass_register",
        responses: {
          "200": { description: "The registration is gone (or never existed)." },
          "400": problem("A required identity field is missing."),
          "401": problem("The ApplePass token is missing or was minted for another pass serial."),
          "503": problem("This deployment has no registration store or no pass auth secret."),
        },
      },
    },
    "/v1/passes": {
      post: {
        summary: "Mint a pass from a signed mandate and email it to the holder",
        description:
          "An issuer business authenticates with `Authorization: Bearer <issuer key>`, sends a signed mandate envelope " +
          "and `holder.email`, and receives the signed `.pkpass` (base64) with the serial. The mandate's ES256 signature, " +
          "expiry and any revocation statements are verified before anything is stored; a bad envelope is a 400 and " +
          "stores nothing. Delivery is by email through the deployment's mail relay; a delivery failure deletes the " +
          "artifact and answers 502. A revoked issuer key answers 401 on the next mint, with no deploy. The issuer key " +
          "is identity, not payment: it names the business allowed to mint, and it holds no balance and moves no money.",
        operationId: "post_pass_create",
        security: [{ issuerKey: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["envelope", "holder"],
                properties: {
                  envelope: { type: "object", description: "The signed mandate (the same envelope POST /v1/mandate verifies)." },
                  holder: {
                    type: "object",
                    required: ["email"],
                    properties: {
                      email: { type: "string", format: "email" },
                      name: { type: "string", description: "Optional greeting only; the pass face reads the mandate." },
                    },
                  },
                  revocations: { type: "array", items: { type: "object" }, description: "Signed revocation statements the caller has seen." },
                },
              },
            },
          },
        },
        responses: {
          "201": json("The serial, the signed `.pkpass` as base64, and the delivery status.", {
            type: "object",
            required: ["serial", "pass_type_identifier", "pass", "delivery"],
            properties: {
              serial: { type: "string" },
              pass_type_identifier: { type: "string" },
              pass: {
                type: "object",
                properties: {
                  filename: { type: "string" },
                  content_type: { type: "string" },
                  bytes_base64: { type: "string" },
                },
              },
              delivery: { type: "object", properties: { channel: { type: "string" }, status: { type: "string" } } },
              key: {
                type: "object",
                properties: {
                  issuer_key_id: { type: "string" },
                  identity: { type: "boolean" },
                  payment: { type: "boolean" },
                  identity_not_payment: { type: "string" },
                },
              },
            },
          }),
          "400": problem("The JSON, holder address or signed envelope was refused. Nothing was stored and no mail was sent."),
          "401": problem("The issuer key is missing, unknown or revoked. Checked before the body."),
          "403": problem("The issuer key is bound to a different principal than the mandate names."),
          "409": problem("A pass already exists for this serial. A serial is minted once."),
          "502": problem("The pass was signed but could not be emailed, so it was deleted and is not served."),
          "503": problem("This deployment cannot mint (no issuer/artifact store, certificate, mail relay or verification keys)."),
        },
      },
      get: {
        summary: "List the pass serials that changed for a device",
        description:
          "Returns `{ lastUpdated, serialNumbers }` for the named device and pass type, optionally only those newer " +
          "than `passesUpdatedSince`. 204 means nothing changed. The per-pass token must match one of the device's " +
          "registrations; with no registration there is nothing to authenticate against and the answer is 401.",
        operationId: "get_pass_list",
        parameters: [
          { name: "deviceLibraryIdentifier", in: "query", required: true, schema: { type: "string" } },
          { name: "passTypeIdentifier", in: "query", required: true, schema: { type: "string" } },
          { name: "passesUpdatedSince", in: "query", required: false, schema: { type: "string" } },
        ],
        responses: {
          "200": json("The serials changed since the tag, plus the current tag.", {
            type: "object",
            required: ["lastUpdated", "serialNumbers"],
            properties: {
              lastUpdated: { type: "string" },
              serialNumbers: { type: "array", items: { type: "string" } },
            },
          }),
          "204": { description: "No registered pass has changed since `passesUpdatedSince`." },
          "400": problem("`deviceLibraryIdentifier` or `passTypeIdentifier` is missing."),
          "401": problem("The ApplePass token matches none of this device's registrations."),
          "503": problem("This deployment has no registration store or no pass auth secret."),
        },
      },
    },
    "/v1/passes/{passTypeId}/{serial}": {
      get: {
        summary: "Fetch the signed pass for a serial",
        description:
          "Returns the `.pkpass` bytes with `Last-Modified`. If the request's `If-Modified-Since` is at or after that " +
          "tag, returns 204 with the header and no body — Apple's code for 'the pass has not changed'. 404 means this " +
          "deployment has no signed pass for the serial, not that the serial is unknown to the mandate record.",
        operationId: "get_pass",
        parameters: [
          { name: "passTypeId", in: "path", required: true, schema: { type: "string" } },
          { name: "serial", in: "path", required: true, schema: { type: "string" } },
          { name: "If-Modified-Since", in: "header", required: false, schema: { type: "string" } },
        ],
        responses: {
          "200": { description: "The signed `.pkpass` bytes.", content: { "application/vnd.apple.pkpass": { schema: { type: "string", format: "binary" } } } },
          "204": { description: "The pass has not changed since `If-Modified-Since`; `Last-Modified` is still returned." },
          "401": problem("The ApplePass token is missing or was minted for another pass serial."),
          "404": problem("No signed pass is stored for this serial in this deployment."),
          "503": problem("This deployment has no registration store or no pass auth secret."),
        },
      },
    },
    "/faucet": {
      get: {
        summary: "Describe the testnet faucet",
        description:
          "Use this to learn the drip amount, the per-address window and the request body without spending a call. Do NOT " +
          "use it to request funds; `POST /faucet` does that. This route takes no payment and is mounted before the payment " +
          "middleware so a caller with no testnet funds can still discover it.",
        operationId: "get_faucet",
        responses: {
          "200": json("The faucet's drip size, window, method and request body.", {
            type: "object",
            properties: {
              drip: {
                type: "object",
                properties: { amountUsdc: { type: "string" }, perAddressPerHours: { type: "integer" } },
              },
              method: { type: "string", enum: ["POST"] },
              body: { type: "object", properties: { address: { type: "string" } } },
              network: { type: "string" },
              note: { type: "string" },
            },
          }),
        },
      },
      post: {
        summary: "Request testnet USDC for a Base Sepolia address",
        description:
          "Use this once per address to fund a testnet-only trial; it is free and unauthenticated. Do NOT use it with a " +
          "mainnet address or expect more than one drip per 24 hours. The body is `{ address }`; success returns the " +
          "transaction hash and an explorer link. A failed send answers 502 and records nothing, so the address can retry " +
          "the same day. The response note distinguishes 'confirmed' from 'submitted, confirmation pending'.",
        operationId: "post_faucet",
        requestBody: { required: true, content: { "application/json": { schema: FAUCET_BODY } } },
        responses: {
          "200": json("The drip was submitted, with its transaction hash, explorer link and confirmation note.", {
            type: "object",
            properties: {
              address: { type: "string" },
              amountUsdc: { type: "string" },
              txHash: { type: "string" },
              explorer: { type: "string", format: "uri" },
              cap: { type: "object" },
              note: { type: "string" },
            },
          }),
          "400": json("The body is not JSON, or `address` is not a 0x-prefixed 20-byte hex address.", {
            type: "object",
            properties: {
              error: { type: "string" },
              expects: { type: "object", properties: { address: { type: "string" } } },
            },
          }),
          "429": problem("This address was already funded inside the 24-hour window. The body names the reset time and hours remaining; a retry before then cannot succeed."),
          "502": json("The faucet could not send right now. Nothing was recorded, so this address can try again.", {
            type: "object",
            properties: { error: { type: "string" }, detail: { type: "string" } },
          }),
          "503": json("The faucet has no funded key on this deployment.", {
            type: "object",
            properties: { error: { type: "string" } },
          }),
        },
      },
    },
    "/mcp": {
      get: {
        summary: "Open the MCP streamable-HTTP event stream",
        description:
          "Use this transport to connect an MCP client that reads server notifications over SSE. Do NOT use it to send " +
          "a tool call: POST a JSON-RPC message to the same path. The MCP session is identified by the transport's own " +
          "headers; this surface exposes all ten tools, including the testnet faucet writer and trade preflight.",
        operationId: "mcp_stream",
        responses: {
          "200": { description: "The text/event-stream connection carrying MCP messages. The transport's response codes apply; this route delegates to the MCP handler." },
          "400": { description: "The request was not a valid MCP stream request." },
        },
      },
      post: {
        summary: "Send a JSON-RPC message to the MCP server (all ten tools)",
        description:
          "Use this as the remote MCP endpoint for tool discovery and calls. Do NOT use `/mcp` when you need the curated, " +
          "read-only payment surface — that is `/mcp/chatgpt`. The body is an MCP JSON-RPC message; a protocol error is a " +
          "JSON-RPC error inside a 200 response, not an HTTP error. Tools include payment evaluation, decoding, receipt " +
          "verification, the outstanding-auth tools and a testnet faucet writer.",
        operationId: "mcp_post",
        responses: {
          "200": { description: "A JSON-RPC response (success or protocol-level error) or an SSE stream. This route hands the request to the MCP transport; its status semantics apply." },
          "202": { description: "A notification was accepted; notifications have no response body." },
          "400": { description: "The request was not valid JSON-RPC or a valid MCP message." },
        },
      },
      delete: {
        summary: "End an MCP session",
        description:
          "Use this to terminate a streamable-HTTP MCP session cleanly, per the MCP transport. Do NOT use it to delete " +
          "any stored payment record: MCP sessions are transport state, and this route deletes nothing else.",
        operationId: "mcp_delete",
        responses: {
          "200": { description: "The session was terminated, or there was nothing to terminate." },
          "400": { description: "The request did not name a valid MCP session." },
        },
      },
    },
    "/mcp/chatgpt": {
      get: {
        summary: "Open the curated MCP event stream (read-only payment tools)",
        description:
          "Use this with a ChatGPT-facing MCP client that reads SSE. Do NOT use it to reach the writer tools: this surface " +
          "is filtered to the read-only payment tools (gate, decode, verify). It shares the per-instance free allowance, " +
          "and past the cap the transport answers 429 with a body that names the cap instead of a bare 402/429.",
        operationId: "mcp_chatgpt_stream",
        responses: {
          "200": { description: "The text/event-stream connection carrying curated MCP messages." },
          "400": { description: "The request was not a valid MCP stream request." },
          "429": { description: "The free allowance for this Worker instance is spent. The body names the cap, the reset and the paid path." },
        },
      },
      post: {
        summary: "Send a JSON-RPC message to the curated MCP server (read-only tools)",
        description:
          "Use this as the ChatGPT-facing MCP endpoint: the same handlers as `/mcp`, filtered to the read-only payment " +
          "tools. Do NOT use it for the faucet writer or trade preflight; those stay on `/mcp`. The free allowance is " +
          "per Worker instance, and past it the response is a JSON-RPC error in a 429 whose message names the cap, the " +
          "reset and the paid path — because a ChatGPT client cannot pay in-chat and a bare 402 reads as an outage.",
        operationId: "mcp_chatgpt_post",
        responses: {
          "200": { description: "A JSON-RPC response (success or protocol-level error) or an SSE stream." },
          "202": { description: "A notification was accepted; notifications have no response body." },
          "400": { description: "The request was not valid JSON-RPC or a valid MCP message." },
          "429": { description: "The free allowance for this Worker instance is spent. The body names the cap, the reset and the paid path." },
        },
      },
      delete: {
        summary: "End a curated MCP session",
        description: "Use this to terminate a streamable-HTTP MCP session on the curated surface. It deletes transport state only.",
        operationId: "mcp_chatgpt_delete",
        responses: {
          "200": { description: "The session was terminated, or there was nothing to terminate." },
          "400": { description: "The request did not name a valid MCP session." },
          "429": { description: "The free allowance for this Worker instance is spent. The body names the cap, the reset and the paid path." },
        },
      },
    },
  },
  components: {
    securitySchemes: {
      bearerAuth: {
        type: "http",
        scheme: "bearer",
        description: "The deployment's mandate service token. Not an x402 payment and not a user account.",
      },
      issuerKey: {
        type: "http",
        scheme: "bearer",
        description: "A business issuer key (`vg_issuer_…`) for POST /v1/passes. Only its SHA-256 is stored; bin/pass-issuer-key.mjs issues and revokes it. Identity, not payment.",
      },
      developerKey: {
        type: "http",
        scheme: "bearer",
        description: "A free PayStage API key (`psk_…`) for POST /v1/intel402/ask. Required; the key is the gateway and usage is recorded per key. Not an x402 payment.",
      },
    },
  },
  // No auth on the evaluation surface: an agent cannot fill in a signup form, which is why the free tier exists.
  // The two mandate writes declare `bearerAuth` on their own operations.
  security: [],
};

openapiRoutes.get("/openapi.json", (c) =>
  c.json(OPENAPI_DOCUMENT, 200, {
    "cache-control": "public, max-age=3600",
    "access-control-allow-origin": "*",
  }),
);
