/**
 * OpenAPI 3 specification for the RecordSeal API Worker.
 *
 * Served as `GET /openapi.json`. It documents every route the Worker currently serves
 * plus the two planned routes the contract reserves (`/v1/keys/me` and `/v1/catalog`),
 * which are marked `x-recordseal-status: planned` until their rows land.
 */

import { ENTITY_TYPES } from "./schema.js";
import { QUERY_COST, TRIAL_CREDITS } from "./keys.js";
import { JWKS_PATH } from "./signing.js";

export const OPENAPI_PATH = "/openapi.json";

const errorResponse = (description) => ({
  description,
  content: {
    "application/json": {
      schema: { $ref: "#/components/schemas/Error" },
    },
  },
});

const bearer = [{ bearerAuth: [] }];

export function buildOpenApi() {
  return {
    openapi: "3.0.3",
    info: {
      title: "RecordSeal API",
      version: "0.1.0",
      description:
        "RecordSeal API Worker: self-service trial keys (50 credits, no card), entity queries with a signed provenance receipt, credit balances and Stripe top-up. No data source is ingested yet, so answers carry an empty source set and `conclusion` is always null. Routes marked `x-recordseal-status: planned` are in the contract but not yet served.",
      contact: { name: "RecordSeal Limited", email: "dave@recordseal.app", url: "https://recordseal.app/" },
    },
    servers: [{ url: "https://api.recordseal.app", description: "Production API origin" }],
    tags: [
      { name: "Service", description: "Liveness, discovery and public keys" },
      { name: "Keys", description: "Trial API key issuance and key status" },
      { name: "Credits", description: "Per-key credit balance, ledger and top-up" },
      { name: "Query", description: "Entity queries with signed provenance receipts" },
      { name: "Catalogue", description: "Public source catalogue (planned)" },
    ],
    paths: {
      "/health": {
        get: {
          tags: ["Service"],
          operationId: "getHealth",
          summary: "Liveness and configuration booleans",
          description:
            "Reports service version, the locked contract summary, receipt signing configuration (never a secret value), storage and Stripe configuration booleans, and the not-yet-implemented surface.",
          responses: {
            200: {
              description: "Service is up",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["ok", "service", "version", "contract", "receipt", "storage", "not_implemented"],
                    properties: {
                      ok: { type: "boolean" },
                      service: { type: "string", example: "recordseal-api" },
                      version: { type: "string", example: "0.1.0" },
                      contract: { type: "object" },
                      receipt: { type: "object" },
                      storage: { type: "object" },
                      stripe: { type: "object" },
                      not_implemented: { type: "array", items: { type: "string" } },
                    },
                  },
                },
              },
            },
            405: errorResponse("Method not allowed"),
          },
        },
      },
      [JWKS_PATH]: {
        get: {
          tags: ["Service"],
          operationId: "getReceiptJwks",
          summary: "Public Ed25519 JWKS for receipt verification",
          responses: {
            200: { description: "JWKS document (may be empty when no signing key is configured)" },
            405: errorResponse("Method not allowed"),
          },
        },
      },
      "/v1/keys/trial": {
        post: {
          tags: ["Keys"],
          operationId: "createTrialKey",
          summary: "Issue a trial API key (50 credits, no card)",
          description:
            "Self-service, unauthenticated trial key issuance. The plaintext key is returned once and only its SHA-256 hash is stored. Send it as `Authorization: Bearer <api_key>` on authenticated requests.",
          requestBody: {
            required: false,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/TrialKeyRequest" },
              },
            },
          },
          responses: {
            201: {
              description: "Trial key issued",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/TrialKeyResponse" },
                },
              },
            },
            400: errorResponse("Invalid request or invalid JSON"),
            405: errorResponse("Method not allowed"),
            413: errorResponse("Request body is too large"),
            503: errorResponse("Key storage is not configured on this deployment"),
          },
        },
      },
      "/v1/keys/me": {
        get: {
          tags: ["Keys"],
          operationId: "getKeyStatus",
          summary: "Key status: prefix, created, source, credits remaining (planned)",
          description:
            "Planned key-status and revocation surface (row #2195). Not served by the Worker yet; today use `GET /v1/credits/balance` with the same bearer key for balance and ledger.",
          "x-recordseal-status": "planned",
          security: bearer,
          responses: {
            200: {
              description: "Key status (planned)",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      key_prefix: { type: "string" },
                      account_id: { type: "string" },
                      created_at: { type: "string", format: "date-time" },
                      source: { type: "string" },
                      credits_remaining: { type: "integer" },
                    },
                  },
                },
              },
            },
            401: errorResponse("Missing or invalid key"),
            405: errorResponse("Method not allowed"),
          },
        },
      },
      "/v1/credits/balance": {
        get: {
          tags: ["Credits"],
          operationId: "getCreditBalance",
          summary: "Read this key's credit balance and ledger",
          security: bearer,
          responses: {
            200: {
              description: "Key-scoped balance and append-only ledger",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/BalanceResponse" },
                },
              },
            },
            401: errorResponse("Missing or invalid key"),
            405: errorResponse("Method not allowed"),
            503: errorResponse("Key storage is not configured on this deployment"),
          },
        },
      },
      "/v1/credits/checkout": {
        post: {
          tags: ["Credits"],
          operationId: "createCreditCheckout",
          summary: "Create a Stripe prepaid USD credit checkout session",
          security: bearer,
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["credits"],
                  properties: {
                    credits: { type: "integer", minimum: 100, maximum: 100000, example: 500 },
                  },
                },
              },
            },
          },
          responses: {
            201: {
              description: "Checkout session created",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/CheckoutResponse" },
                },
              },
            },
            400: errorResponse("Invalid request"),
            401: errorResponse("Missing or invalid key"),
            405: errorResponse("Method not allowed"),
            502: errorResponse("Stripe error"),
            503: errorResponse("Stripe or key storage is not configured on this deployment"),
          },
        },
      },
      "/v1/credits/webhook": {
        post: {
          tags: ["Credits"],
          operationId: "receiveStripeWebhook",
          summary: "Stripe webhook: credit a paid checkout to its key, once",
          description: "Verifies the Stripe signature and credits the key idempotently per checkout session.",
          requestBody: {
            required: true,
            content: { "application/json": { schema: { type: "object" } } },
          },
          parameters: [
            {
              name: "Stripe-Signature",
              in: "header",
              required: true,
              schema: { type: "string" },
            },
          ],
          responses: {
            200: { description: "Event received (credited or ignored)" },
            400: errorResponse("Invalid request or signature"),
            405: errorResponse("Method not allowed"),
            503: errorResponse("Stripe webhook or key storage is not configured on this deployment"),
          },
        },
      },
      "/v1/query/entity": {
        post: {
          tags: ["Query"],
          operationId: "queryEntity",
          summary: `Cached entity lookup — ${QUERY_COST} credit`,
          description:
            "Spends one credit and returns a schema-matched answer with a signed `_provenance` receipt. No source is ingested yet: `answer.status` is `incomplete-coverage`, `facts` is empty and `conclusion` is always null. A failed request does not spend a credit.",
          security: bearer,
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/QueryRequest" },
              },
            },
          },
          responses: {
            200: {
              description: "Answer with signed provenance receipt",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/QueryResponse" },
                },
              },
            },
            400: errorResponse("Invalid request"),
            401: errorResponse("Missing, malformed, unknown or revoked key (with WWW-Authenticate: Bearer)"),
            402: errorResponse("Insufficient credits (with X-Topup-Url when Stripe is configured)"),
            405: errorResponse("Method not allowed"),
            413: errorResponse("Request body is too large"),
            503: errorResponse("Receipt signing, key storage or licence check unavailable"),
          },
        },
      },
      "/v1/catalog": {
        get: {
          tags: ["Catalogue"],
          operationId: "getCatalog",
          summary: "Read-only source catalogue manifest (planned)",
          description:
            "Planned read-only catalogue endpoint (row #2183) backed by the RecordSeal catalogue manifest. Not served by the Worker yet.",
          "x-recordseal-status": "planned",
          responses: {
            200: {
              description: "Catalogue rows (planned)",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      schema: { type: "string" },
                      rows: { type: "array", items: { type: "object" } },
                    },
                  },
                },
              },
            },
            405: errorResponse("Method not allowed"),
          },
        },
      },
    },
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "rsk_<48 hex characters>",
          description: "API key from POST /v1/keys/trial, sent as Authorization: Bearer <api_key>.",
        },
      },
      schemas: {
        Error: {
          type: "object",
          required: ["error"],
          properties: {
            error: {
              type: "object",
              required: ["code", "message"],
              properties: {
                code: { type: "string", example: "invalid_request" },
                message: { type: "string" },
                problems: { type: "array", items: { type: "string" } },
                blockers: { type: "array", items: { type: "object" } },
                topup_url: { type: "string", format: "uri" },
                topup_credits: { type: "integer" },
              },
            },
          },
        },
        TrialKeyRequest: {
          type: "object",
          additionalProperties: false,
          properties: {
            email: { type: "string", format: "email", maxLength: 254, description: "Optional; validated when present and not stored." },
            use_case: { type: "string", maxLength: 500, description: "Optional description of the intended use." },
          },
        },
        TrialKeyResponse: {
          type: "object",
          required: ["api_key", "key_prefix", "credits", "credits_granted", "created_at", "trial"],
          properties: {
            api_key: { type: "string", pattern: "^rsk_[0-9a-f]{48}$", description: "Shown once; only its SHA-256 hash is stored." },
            key_prefix: { type: "string", example: "rsk_01234567" },
            credits: { type: "integer", example: TRIAL_CREDITS },
            credits_granted: { type: "integer", example: TRIAL_CREDITS },
            created_at: { type: "string", format: "date-time" },
            trial: { type: "boolean", example: true },
            note: { type: "string" },
          },
        },
        QueryRequest: {
          type: "object",
          required: ["entity", "id"],
          additionalProperties: false,
          properties: {
            entity: { type: "string", enum: [...ENTITY_TYPES] },
            id: { type: "string", minLength: 1, maxLength: 200 },
            jurisdiction: { type: "string", maxLength: 100, example: "US-CO-Larimer" },
          },
        },
        QueryResponse: {
          type: "object",
          required: ["schema", "answer", "credits_used", "credits_remaining", "_provenance"],
          properties: {
            schema: { type: "string", example: "recordseal.answer.v1" },
            answer: {
              type: "object",
              required: ["status", "facts", "conclusion", "coverage"],
              properties: {
                status: { type: "string", enum: ["found", "not-found-in-checked-sources", "incomplete-coverage"] },
                facts: { type: "array", items: { type: "object" } },
                conclusion: { nullable: true, example: null, description: "Always null; no verdict is computed." },
                coverage: { type: "object" },
              },
            },
            credits_used: { type: "integer", example: QUERY_COST },
            credits_remaining: { type: "integer", example: TRIAL_CREDITS - QUERY_COST },
            _provenance: {
              type: "object",
              description: "Signed receipt (recordseal.receipt.v1) with the Ed25519 JWS signature and licence check.",
            },
          },
        },
        BalanceResponse: {
          type: "object",
          required: ["schema", "key_prefix", "account_id", "credits_remaining", "ledger"],
          properties: {
            schema: { type: "string", example: "recordseal.credit_ledger.v1" },
            key_prefix: { type: "string" },
            account_id: { type: "string" },
            credits_remaining: { type: "integer" },
            credits_granted: { type: "integer" },
            credits_purchased: { type: "integer" },
            trial: { type: "boolean" },
            created_at: { type: "string", format: "date-time" },
            ledger: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  id: { type: "string" },
                  seq: { type: "integer" },
                  type: { type: "string", enum: ["trial_grant", "purchase", "query_debit", "opening_balance"] },
                  credits_delta: { type: "integer" },
                  balance_after: { type: "integer" },
                  created_at: { type: "string", format: "date-time" },
                },
              },
            },
          },
        },
        CheckoutResponse: {
          type: "object",
          required: ["id", "url", "mode", "credits", "amount_cents", "currency", "status"],
          properties: {
            id: { type: "string", example: "cs_test_..." },
            url: { type: "string", format: "uri" },
            mode: { type: "string", enum: ["test", "live"] },
            credits: { type: "integer" },
            amount_cents: { type: "integer" },
            currency: { type: "string", example: "usd" },
            price_per_credit_cents: { type: "integer", example: 1 },
            status: { type: "string", example: "open" },
          },
        },
      },
    },
  };
}
