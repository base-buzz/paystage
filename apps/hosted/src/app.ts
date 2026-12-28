import { Hono } from "hono";
import { cors } from "hono/cors";
import { healthRoutes } from "./routes/health.js";
import { createEvaluateRoutes, evaluatePrevalidationMiddleware } from "./routes/evaluate.js";
import {
  createIntel402Routes,
  intel402FreeMiddleware,
  intel402ReceiptMiddleware,
  INTEL402_PRICES,
  intel402SellerPrevalidationMiddleware,
} from "./routes/intel402.js";
import {
  intel402PassMiddleware,
  supabasePassSource,
  type PassAuthorisation,
  type PassSource,
} from "./pass-authorisation.js";
import { publicStatusRoutes } from "./routes/public-status.js";
import { denyListRoutes } from "./routes/deny-list.js";
import { receiptKeyRoutes } from "./routes/receipt-key.js";
import { PROBLEMS } from "./problem.js";
import { publicChainRoutes } from "./routes/public-chain.js";
import { wellKnownRoutes } from "./routes/well-known.js";
import { wellKnownMcpRoutes } from "./routes/well-known-mcp.js";
import { wellKnownManifestRoutes } from "./routes/well-known-manifest.js";
import { guardVerdictRoutes } from "./routes/guard-verdict.js";
import { createScreenRoutes, type ScreenSource } from "./routes/screen.js";
import { openapiRoutes } from "./routes/openapi.js";
import { createRunsRoutes } from "./routes/runs.js";
import { createWalletsRoutes } from "./routes/wallets.js";
import { createMandateRoutes, type MandateSource } from "./routes/mandate.js";
import { createRollupRoutes } from "./routes/rollup.js";
import { createStatementRoutes } from "./routes/statement.js";
import { supabaseRollupStore, type RollupStore } from "./rollup-store.js";
import { supabaseStatementStore, type StatementStore } from "./statement-store.js";
import {
  createMandateMintRoutes,
  type MandateMintOptions,
  type VerificationKey,
} from "./routes/mandate-mint.js";
import { createMandateRevokeRoutes, type MandateRevokeOptions } from "./routes/mandate-revoke.js";
import { createMandateApprovalRoutes, type MandateApprovalOptions } from "./routes/mandate-approval.js";
import { publishedReceiptJwks } from "./routes/receipt-key.js";
import { supabaseMandateStore, type MandateStore } from "./mandate-store.js";
import { supabaseVouchguardPassSource, type VouchguardPassSource } from "./vouchguard-pass-store.js";
import {
  supabaseMandateRequestStore,
  supabaseMandateSpendStore,
} from "./mandate-approval-store.js";
import { BUNDLE_STORE_VAR, supabaseBundleStore, type BundleStore } from "./bundle-store.js";
import {
  supabasePayeeObservationStore,
  type PayeeObservationStore,
} from "./payee-observation-store.js";
import { clientFromHeaders, MANDATE_SERIAL_VAR, provenanceFromHeaders, provenanceKeyFrom, recordEvent, sourceFromHeaders } from "./telemetry.js";
import { payerFromPaymentHeader } from "./paid-quota.js";
import { channelMiddleware } from "./channel.js";
import { consumeFreeTierCall, freeTierMiddleware, NZ_ENTITY_FREE_DAILY_LIMIT, secondsUntilFreeTierReset } from "./free-tier.js";
import {
  API_KEY_ACCOUNT_VAR,
  apiKeyMiddleware,
  supabaseApiKeyStore,
  type ApiKeyAccount,
  type ApiKeyStore,
} from "./api-keys.js";
import { paidQuotaMiddleware, paidQuotaState } from "./paid-quota.js";
import { settlementCaptureMiddleware } from "./settlement.js";
import { curatedOverCapBody, mcpHandler } from "./mcp.js";
import { CORS_ORIGINS } from "./cors-origins.js";
import { DRIP_USDC, WINDOW_HOURS, handleFaucet } from "./faucet.js";
import {
  buildPaymentMiddleware,
  type FacilitatorAuth,
  type FacilitatorClient,
  type X402Config,
} from "./x402.js";
import type { ChannelStorage } from "@x402/evm/batch-settlement/server";
import { legacyPaymentHeaderMiddleware } from "./legacy-headers.js";
import {
  paymentReplayMiddleware,
  type PaymentReplayStore,
} from "./payment-replay.js";
import {
  USDC_BY_NETWORK,
  createSelfFacilitator,
  signerFromPrivateKey,
  usdToAtomic,
  type SelfFacilitatorClient,
} from "./self-facilitator.js";
import {
  createFacilitatorRoutes,
  withFacilitatorExtras,
  type FacilitatorState,
} from "./routes/facilitator.js";
import type { FacilitatorEvmSigner } from "@x402/evm";
import type { SupportedResponse } from "@x402/core/types";
import { isMbieConfigured, NZBN_PATTERN } from "./mbie/client.js";
import { supabaseNzEntityStore, type NzEntityStore } from "./mbie/store.js";
import { createNzEntityRoutes, type NzEntityVariables } from "./routes/nz-entity.js";
import { createGleifResolver, type GleifFetch } from "./gleif/client.js";
import {
  createGleifRoutes,
  gleifResolveMiddleware,
  GLEIF_FREE_DAILY_LIMIT,
  type GleifVariables,
} from "./routes/gleif.js";
import { createPassWebServiceRoutes, type PassArtifactSource } from "./routes/pass-web-service.js";
import { createIntel402AskRoutes } from "./routes/intel402-ask.js";
import {
  createPropertyRoutes,
  propertyReadinessMiddleware,
  type PropertySource,
  type PropertyVariables,
} from "./routes/property.js";
import { supabasePassRegistrationStore, type PassRegistrationStore } from "./pass-registration-store.js";
import { createPassCreateRoutes } from "./routes/pass-create.js";
import { supabaseIssuerKeyStore, type IssuerKeyStore } from "./pass-issuers.js";
import { supabasePassArtifactStore, type PassArtifactStore } from "./pass-artifact-store.js";
import { base64ToPassBytes, createDefaultPassSigner, type PassSigner } from "./pass-signer.js";
import { createHttpPassMailer, type PassMailer } from "./pass-mailer.js";

export interface AppEnv {
  PAYSTAGE_PAYTO: string;
  PAYSTAGE_PRICE?: string;
  PAYSTAGE_NETWORK?: string;
  FACILITATOR_URL?: string;
  /** `self` runs our own facilitator; unset/`cdp` keeps the Coinbase CDP facilitator. */
  FACILITATOR_MODE?: string;
  /** Gas-wallet private key for `FACILITATOR_MODE=self`. Worker secret; never logged. */
  FACILITATOR_GAS_PRIVATE_KEY?: string;
  /** Optional RPC endpoint for the self-facilitator signer; defaults to Worker-reachable public Base RPCs. */
  BASE_RPC_URL?: string;
  PAID_QUOTA_ENABLED?: string;
  PAID_QUOTA_DAILY_LIMIT?: string;
  /** `false` disables the batch-settlement accept; default on. */
  PAYSTAGE_BATCH_SETTLEMENT?: string;
  /** Receiver-authorizer address embedded in batch-settlement channel configs; defaults to PAYSTAGE_PAYTO. */
  PAYSTAGE_CHANNEL_RECEIVER_AUTHORIZER?: string;
  CDP_API_KEY_ID?: string;
  CDP_API_KEY_SECRET?: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  /**
   * #1079: the VouchGuard project's read-only pass state. Optional; when unset the evaluator skips the
   * pass-revocation check rather than inventing a state. A service-role key is server-side only.
   */
  VOUCHGUARD_SUPABASE_URL?: string;
  VOUCHGUARD_SUPABASE_SERVICE_ROLE_KEY?: string;
  /** PKCS#8 base64 ECDSA P-256 key. Unset = receipts are emitted unsigned. */
  RECEIPT_SIGNING_KEY_PKCS8?: string;
  /** Key id the active signing key stamps. Rotation is additive; see `receipt-key.ts`. */
  RECEIPT_SIGNING_KEY_ID?: string;
  /** `kid:pkcs8` pairs, comma-separated, for keys rotated out while their receipts still verify. */
  RECEIPT_SIGNING_KEYS_RETIRED?: string;
  /**
   * #455: the service token that may mint a mandate (`POST /v1/mandate`). Unset/empty means every
   * mint is refused with `mandate_mint_not_configured`: minting is a write of authority, so there is
   * no open default.
   */
  MANDATE_MINT_TOKEN?: string;
  /**
   * #503: the service token that may revoke a mandate (`POST /v1/mandate/:serial/revoke`). Optional:
   * when unset the mint token is accepted, so an existing deployment gains the route without a new
   * secret. Setting it lets a manager revoke without holding the token that can mint.
   */
  MANDATE_REVOKE_TOKEN?: string;
  /** #455: the tenant every minted row belongs to. Deployment configuration, never a request field. */
  MANDATE_TENANT_ID?: string;
  /**
   * #1179: the public base URL an approval card is linked at (e.g. `https://vouchguard.app`). Unset
   * defaults to the VouchGuard property; it is never read from a request field, so a caller cannot
   * point an approval link at another host.
   */
  VOUCHGUARD_APPROVAL_BASE?: string;
  /** #719: HMAC key for the per-pass Wallet web-service token. Unset = the pass web service answers 503. */
  PASS_AUTH_SECRET?: string;
  /** #1069: the Pass Type ID certificate and password, base64 and plain text. */
  APPLE_PASS_CERT_B64?: string;
  APPLE_PASS_CERT_PASSWORD?: string;
  /** #1069: the URL Wallet calls and the mail relay that delivers a minted pass. */
  PASS_WEB_SERVICE_URL?: string;
  PASS_MAIL_URL?: string;
  PASS_MAIL_TOKEN?: string;
  PASS_HOLDER_SALT?: string;
  /** Free tier for callers with no payment and no account. Default on. */
  FREE_TIER_ENABLED?: string;
  /** `1`/`true` makes the intel402 routes free and metered (#intel402-free); default off. */
  INTEL402_FREE_MODE?: string;
  FREE_TIER_DAILY_LIMIT?: string;
  /**
   * The operator's existing MBIE Developer Portal subscription key. Unset means the ingestion
   * client (and therefore the data route's readiness check) fails closed with
   * `mbie_not_configured`; there is no default and no cached value.
   */
  MBIE_API_KEY?: string;
  /**
   * Release gate for the MBIE-derived record. Only the exact string "true" opens the paid surface;
   * unset, "false" or any other value answers 503 `mbie_publish_not_approved` before payment.
   */
  MBIE_PUBLISH_APPROVED?: string;
  /**
   * The total upstream budget for one GLEIF name resolution, shared by the name search and the
   * ultimate-parent read. Default 4000 ms; a request never waits on GLEIF without a deadline.
   */
  GLEIF_TIMEOUT_MS?: string;
}

/** Context variables set by middleware and read further down the stack. */
type Variables = NzEntityVariables &
  GleifVariables &
  PropertyVariables & {
    paystageFree: boolean;
    bundleStore: BundleStore | undefined;
    /** Listing channel for this request (#326); null is unknown, never "direct". */
    channel: string | null;
    /** Set by the pass layer (#667) when a VouchGuard pass authorises an intel402 call. */
    intel402Pass: PassAuthorisation | undefined;
    /** Mandate serial parsed by the evaluate route (#1046); undefined means the call carried none. */
    mandateSerial?: string | null;
  };

export interface CreateAppOptions {
  facilitatorClient?: FacilitatorClient;
  /**
   * Test seam for the self facilitator's gas signer. Production builds the signer from
   * `FACILITATOR_GAS_PRIVATE_KEY`; tests pass a stub so no key or RPC is involved.
   */
  facilitatorSigner?: FacilitatorEvmSigner;
  protect?: boolean;
  /** Test/deployment seam for evidence-bundle storage; defaults to the Supabase store. */
  bundleStore?: BundleStore;
  /** Test/deployment seam for payee-observation storage; defaults to the Supabase store. */
  payeeObservationStore?: PayeeObservationStore;
  /**
   * Test/deployment seam for mandate reads. Defaults to the Supabase store (#453) when both
   * `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are configured; with none the route answers
   * `unknown` for every serial rather than inventing one.
   */
  mandateSource?: MandateSource;
  /**
   * Test/deployment seam for mandate writes (#455). Defaults to the same Supabase store the read
   * route uses; a test that injects a memory store gets both halves pointed at it.
   */
  mandateStore?: MandateStore;
  /**
   * Test/deployment seam for the VouchGuard pass state the evaluator consults (#1079). Defaults to a
   * Supabase read when the VouchGuard bindings are set; with none the check is skipped.
   */
  vouchguardPassSource?: VouchguardPassSource;
  /**
   * Test seam for the mint route's owner, tenant and verification key set. Defaults to
   * `MANDATE_MINT_TOKEN`, `MANDATE_TENANT_ID` and the published receipt key set derived from
   * `RECEIPT_SIGNING_KEY_PKCS8` / `RECEIPT_SIGNING_KEYS_RETIRED`.
   */
  mandateMint?: Partial<Omit<MandateMintOptions, "store">>;
  /**
   * Test/deployment seam for the revoke route (#503): owner and verification key set. Defaults to
   * `MANDATE_REVOKE_TOKEN` (else `MANDATE_MINT_TOKEN`) and the same published receipt key set the
   * mint verifies against.
   */
  mandateRevoke?: Partial<Omit<MandateRevokeOptions, "store">>;
  /**
   * Test/deployment seam for the one-tap standing approval (#1179). Defaults to the Supabase
   * request/spend stores, the same mandate store as the mint, `MANDATE_TENANT_ID`, the published
   * receipt key set derived from `RECEIPT_SIGNING_KEY_PKCS8` / `RECEIPT_SIGNING_KEYS_RETIRED`, and
   * `VOUCHGUARD_APPROVAL_BASE` (else `https://vouchguard.app`).
   */
  mandateApproval?: Partial<MandateApprovalOptions>;
  /**
   * Test/deployment seam for the org-unit roll-up (#471). Defaults to the Supabase store when both
   * bindings are set; with none the route answers 503 rather than an invented zero total.
   */
  rollupStore?: RollupStore;
  /**
   * Test/deployment seam for the period statement (#725). Defaults to the Supabase store when both
   * bindings are set; with none the route answers 503 rather than an invented zero statement.
   */
  statementStore?: StatementStore;
  /**
   * Test/deployment seam for the MBIE-derived record store. Defaults to the Supabase store when
   * both bindings are set; `null` means "not configured" and the route answers 503 before payment.
   */
  nzEntityStore?: NzEntityStore | null;
  /**
   * Test/deployment seam for the property underwriting dataset. `undefined`/`null` means no serving
   * store is loaded on this deployment, and the route answers 503 before payment rather than an empty
   * join. Tests inject fixtures here.
   */
  propertySource?: PropertySource | null;
  /** The instant property answers are dated at; defaults to the wall clock and a test pins it. */
  propertyNow?: () => string;
  /**
   * #719 test/deployment seams for the pass web service. The store defaults to Supabase; the secret
   * to `PASS_AUTH_SECRET`; the artifact source is the issue path's signer output and is unset until
   * the Pass Type ID signer is wired (#432).
   */
  passRegistrationStore?: PassRegistrationStore;
  passAuthSecret?: string;
  passArtifacts?: PassArtifactSource;
  /**
   * #1069 test/deployment seams for pass creation. The stores default to Supabase; the signer to the
   * `APPLE_PASS_CERT_*` secrets; the mailer to the ops relay named by `PASS_MAIL_URL`. `null` forces
   * the "not configured" 503 a deployment with no certificate or relay must answer.
   */
  passIssuerStore?: IssuerKeyStore;
  passArtifactStore?: PassArtifactStore;
  passSigner?: PassSigner | null;
  passMailer?: PassMailer | null;
  /**
   * Test seam for the GLEIF name resolver. Tests pass a fixture fetch (and clock) so the suite
   * never calls api.gleif.org; production uses the platform fetch.
   */
  gleifFetch?: GleifFetch;
  gleifNow?: () => number;
  /**
   * Test/deployment seam for the sanctions screen (#806). Defaults to the committed
   * `docs/state/sanctions/` index and manifest, loaded on the first screen.
   */
  screenSource?: ScreenSource;
  /**
   * Test/deployment seam for the paid-path replay store (#978). Defaults to a per-app in-memory
   * store; a durable shared store is the follow-up, and this is the swap point.
   */
  paymentReplayStore?: PaymentReplayStore;
  /**
   * Test/deployment seam for the VouchGuard pass store (#667). `undefined` reads
   * Supabase from the same bindings the other hosted stores use; `null` means
   * "no store", and every pass call is refused by name rather than treated as valid.
   */
  passSource?: PassSource | null;
  /** Test/deployment seam for the batch-settlement channel store. Defaults to per-app in-memory. */
  channelStorage?: ChannelStorage;
  /**
   * Test/deployment seam for API-key accounts (#1631). `undefined` reads the same Supabase
   * bindings the other hosted stores use; `null` means no key store, so any `Bearer psk_…`
   * request answers 503 instead of being treated as anonymous.
   */
  apiKeyStore?: ApiKeyStore | null;
}

function nonEmpty(v: string | undefined): v is string {
  return typeof v === "string" && v.length > 0;
}

// Include access-control-expose-headers because @x402/fetch wrongly sets it
// as a REQUEST header on the paid retry, which triggers a CORS preflight.
const CORS_ALLOW_HEADERS = [
  "Content-Type",
  "Accept",
  "Authorization",
  "Payment-Signature",
  "PAYMENT-SIGNATURE",
  "payment-signature",
  "X-PAYMENT",
  "x-payment",
  "Access-Control-Expose-Headers",
  "access-control-expose-headers",
  "X-Paystage-Request-Id",
  "x-paystage-request-id",
  "X-Paystage-Source",
  "x-paystage-source",
  "X-Paystage-Key-Prefix",
  "x-paystage-key-prefix",
  // #430: a browser-based caller must be able to send its signed provenance without a failed preflight.
  "X-Paystage-Provenance",
  "x-paystage-provenance",
  "X-Paystage-Provenance-Sig",
  "x-paystage-provenance-sig",
  // #667: a browser-based agent can send a VouchGuard pass on the data routes.
  "X-VouchGuard-Pass",
  "x-vouchguard-pass",
];

const CORS_EXPOSE_HEADERS = [
  "Payment-Required",
  "Payment-Response",
  "PAYMENT-REQUIRED",
  "PAYMENT-RESPONSE",
  "X-PAYMENT-RESPONSE",
  "payment-required",
  "payment-response",
  "X-Paystage-Request-Id",
  "x-paystage-request-id",
  "X-Paystage-Replay",
  "x-paystage-replay",
];

// Map request path -> telemetry tool name. Returns null to skip telemetry.
// Strict allowlist only — never record robots/sitemap/favicon/static as tools.
export function toolFromPath(path: string): string | null {
  switch (path) {
    case "/v1/evaluate_mcp_payment":
    case "/v1/paid/evaluate_mcp_payment":
      // The alias is telemetry's `evaluate_mcp_payment` too: a settled call there is the same product, and reporting it as a
      // different tool would make the paid-only path look like a separate offering in every chart.
      return "evaluate_mcp_payment";
    case "/v1/evaluate_outstanding_auths":
      return "evaluate_outstanding_auths";
    // The data product is a first-class tool: a paid or free call is part of the funnel, and leaving
    // it out of telemetry would make the one endpoint the thesis is built on invisible.
    case "/v1/nz/entity":
      return "nz_entity";
    // The cross-county property underwriting product: a paid or free answer is part of the funnel.
    case "/v1/property/underwrite":
      return "property_underwrite";
    // #1162: a drip is a real call by a real client, and its `x-paystage-client` header is the attribution
    // the faucet asks for. Before this the path was skipped by telemetry, so the header the MCP tool already
    // sends was dropped on arrival.
    case "/faucet":
      return "request_testnet_funds";
    // #806: a sanctioned-name screen is a product call; leaving it out would make the one surface a
    // compliance buyer uses invisible in the funnel.
    case "/v1/screen":
      return "screen";
    // #2054: entity screening is one product in the #2066 plan; its event tool name is pinned in
    // `apps/console/src/lib/product-sources.ts` (`eventTool: "screen_entity"`).
    case "/v1/screen/entity":
      return "screen_entity";
    default:
      return null;
  }
}

interface ParsedDecision {
  decision: string;
  reason_codes: string[];
}

// Best-effort parse of a JSON response body for decision + reason_codes.
async function parseDecisionFromResponse(
  res: Response,
): Promise<ParsedDecision | null> {
  const ct = res.headers.get("content-type") || "";
  if (!ct.toLowerCase().includes("application/json")) return null;
  try {
    const clone = res.clone();
    const data = (await clone.json()) as unknown;
    if (!data || typeof data !== "object") return null;
    const obj = data as Record<string, unknown>;
    const decision =
      typeof obj.decision === "string"
        ? obj.decision
        : typeof obj.verdict === "string"
          ? obj.verdict
          : null;
    if (!decision) return null;
    const reason_codes = Array.isArray(obj.reason_codes)
      ? (obj.reason_codes as unknown[]).filter(
          (x): x is string => typeof x === "string",
        )
      : [];
    return { decision, reason_codes };
  } catch {
    return null;
  }
}

function classifyStatus(status: number): {
  facilitator_status: string | null;
  error_class: string | null;
} {
  if (status >= 500) {
    return { facilitator_status: null, error_class: "internal_error" };
  }
  if (status === 402) {
    return { facilitator_status: "payment_required", error_class: null };
  }
  if (status >= 400) {
    return { facilitator_status: null, error_class: "client_error" };
  }
  return { facilitator_status: null, error_class: null };
}

export function facilitatorMode(env: AppEnv): "self" | "cdp" {
  return env.FACILITATOR_MODE === "self" ? "self" : "cdp";
}

/**
 * A stable, unpredictable HMAC key for MPP challenge IDs (#1617).
 *
 * MPP binds each credential to the challenge the server issued, so the key must be identical
 * across isolates and requests. A dedicated MPP secret is not configured yet, so derive it from
 * a secret the deployment already has (receipt signing key on mainnet). With no secret at all
 * — local tests — fall back to a random per-app key.
 */
function mppSecretKeyFor(env: AppEnv): string {
  const stable = [
    env.RECEIPT_SIGNING_KEY_PKCS8,
    env.CDP_API_KEY_SECRET,
    env.FACILITATOR_GAS_PRIVATE_KEY,
    env.PASS_AUTH_SECRET,
    env.SUPABASE_SERVICE_ROLE_KEY,
  ].find((value): value is string => typeof value === "string" && value.length > 0);
  if (stable !== undefined) {
    let key = `paystage:mpp:v1:${stable}`;
    while (new TextEncoder().encode(key).byteLength < 32) key += key;
    return key;
  }
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function createApp(env: AppEnv, opts: CreateAppOptions = {}): Hono<{ Variables: Variables }> {
  const mode = facilitatorMode(env);
  const facilitatorAuth: FacilitatorAuth | undefined =
    mode === "cdp" && nonEmpty(env.CDP_API_KEY_ID) && nonEmpty(env.CDP_API_KEY_SECRET)
      ? { apiKeyId: env.CDP_API_KEY_ID, apiKeySecret: env.CDP_API_KEY_SECRET }
      : undefined;

  const cfg: X402Config = {
    payTo: env.PAYSTAGE_PAYTO,
    price: env.PAYSTAGE_PRICE ?? "$0.002",
    // Mainnet default; Sepolia is selected via PAYSTAGE_NETWORK.
    network: env.PAYSTAGE_NETWORK ?? "eip155:8453",
    // Only used when no CDP credentials are present (testnet).
    facilitatorUrl: env.FACILITATOR_URL ?? "https://x402.org/facilitator",
    facilitatorAuth,
    /** Accept batch-settlement alongside exact by default; PAYSTAGE_BATCH_SETTLEMENT=false opts out. */
    batchSettlement: env.PAYSTAGE_BATCH_SETTLEMENT !== "false",
    ...(env.PAYSTAGE_CHANNEL_RECEIVER_AUTHORIZER
      ? { channelReceiverAuthorizer: env.PAYSTAGE_CHANNEL_RECEIVER_AUTHORIZER }
      : {}),
    ...(opts.channelStorage ? { channelStorage: opts.channelStorage } : {}),
    mppSecretKey: mppSecretKeyFor(env),
  };

  /**
   * Self-facilitator selection. `FACILITATOR_MODE=self` never falls back to CDP: if the gas
   * key is missing the paid routes fail closed and the public endpoints answer 503, because
   * a deployment that says "self" and silently spends Coinbase's facilitator is a lie about
   * who settled the payment.
   */
  let selfFacilitator: SelfFacilitatorClient | null = null;
  let selfUnavailableReason: string | undefined;
  if (mode === "self") {
    const signer =
      opts.facilitatorSigner ??
      (nonEmpty(env.FACILITATOR_GAS_PRIVATE_KEY)
        ? signerFromPrivateKey(env.FACILITATOR_GAS_PRIVATE_KEY, cfg.network, env.BASE_RPC_URL)
        : null);
    if (signer) {
      selfFacilitator = createSelfFacilitator({
        signer,
        policy: {
          payTo: cfg.payTo,
          network: cfg.network,
          asset: USDC_BY_NETWORK[cfg.network],
          minimumAmount: usdToAtomic(cfg.price),
        },
      });
    } else {
      selfUnavailableReason = "FACILITATOR_MODE=self is set but FACILITATOR_GAS_PRIVATE_KEY is not.";
    }
  } else {
    selfUnavailableReason = "FACILITATOR_MODE is not self.";
  }

  /**
   * A self-mode app with no signer still has to answer. It advertises the local kind so the
   * resource server can build a challenge, then refuses every verify/settle: an explicit
   * failure, never a quiet delegation to someone else's facilitator.
   */
  const unconfiguredSelf: FacilitatorClient | undefined =
    mode === "self" && !selfFacilitator
      ? {
          getSupported: async () => ({
            kinds: [
              {
                x402Version: 2,
                scheme: "exact",
                network: cfg.network as `${string}:${string}`,
              },
            ],
            extensions: [],
            signers: {},
          }),
          verify: async () => ({ isValid: false, invalidReason: "facilitator_not_configured" }),
          settle: async () => ({
            success: false,
            errorReason: "facilitator_not_configured",
            transaction: "",
            network: cfg.network as `${string}:${string}`,
          }),
        }
      : undefined;

  /**
   * The base discovery document for `GET /supported`. It comes from the package's own
   * `getSupported()` whenever a client exists, so `kinds`, the extension list and the signer
   * addresses are the facilitator's real answer rather than a second copy of the config.
   * With no client (CDP mode) the same envelope is built from config and `signers` stays
   * empty: this host is not the signer, and naming Coinbase's address would describe them.
   */
  const baseSupported = async (): Promise<SupportedResponse> => {
    if (selfFacilitator) return selfFacilitator.getSupported();
    return {
      kinds: [
        {
          x402Version: 2,
          scheme: "exact",
          network: cfg.network as `${string}:${string}`,
        },
      ],
      extensions: [],
      signers: {},
    };
  };

  /**
   * Which of the three states this process is in. `/supported` answers 200 in all of them;
   * the header `x-paystage-facilitator` names the state so a monitor can separate "this host
   * was never a facilitator" (cdp) from "configured but refusing" (self without a gas key).
   */
  const facilitatorState: FacilitatorState =
    mode === "cdp" ? "cdp" : selfFacilitator ? "self" : "self-unconfigured";

  const app = new Hono<{ Variables: Variables }>();
  const bundleStore = opts.bundleStore ?? supabaseBundleStore(env);
  const payeeObservationStore =
    opts.payeeObservationStore ?? supabasePayeeObservationStore(env);
  // One store instance serves both halves: the public read (#453) and the mint writer (#455), so an
  // injected memory store in a test is read back by the same route the production store is.
  const mandateStore = opts.mandateStore ?? supabaseMandateStore(env);
  const mandateSource = opts.mandateSource ?? mandateStore;
  // #1079: the pass-revocation read is its own seam; the hosted project is not necessarily the VouchGuard one.
  const vouchguardPassSource = opts.vouchguardPassSource ?? supabaseVouchguardPassSource(env);
  // The roll-up (#471) reads the same table but a different column set; it gets its own seam so a test
  // can exercise subtree aggregation without a database.
  const rollupStore = opts.rollupStore ?? supabaseRollupStore(env);
  // The statement (#725) reads the same events table as the accrual and the roll-up. It gets its own
  // seam so a test can serve a fixture month without a database.
  const statementStore = opts.statementStore ?? supabaseStatementStore(env);
  // `undefined` means "not injected"; `null` is an explicit test/deployment value meaning "there is
  // no store". The distinction matters because the data route must answer 503 before payment, not
  // fall back to a live MBIE call on the request path.
  const nzEntityStore =
    opts.nzEntityStore !== undefined ? opts.nzEntityStore : supabaseNzEntityStore(env);
  /**
   * One resolver per app: its cache is per-isolate, results (including misses) are cached, and
   * every upstream call runs inside one deadline. The route is keyless and CC0, so there is no
   * publish gate — but a broken or slow GLEIF must never turn a payment into an unbounded wait.
   */
  const gleifResolver = createGleifResolver({
    ...(opts.gleifFetch !== undefined ? { fetch: opts.gleifFetch } : {}),
    ...(opts.gleifNow !== undefined ? { now: opts.gleifNow } : {}),
    ...(Number.isFinite(Number(env.GLEIF_TIMEOUT_MS)) && Number(env.GLEIF_TIMEOUT_MS) > 0
      ? { timeoutMs: Number(env.GLEIF_TIMEOUT_MS) }
      : {}),
  });
  // #667: the pass store is the authorisation layer above the x402 rail. `undefined`
  // means "read the same Supabase project the pass dashboard writes to"; `null` is an
  // explicit no-store value that refuses every pass call rather than letting one through.
  const passSource =
    opts.passSource !== undefined ? opts.passSource : supabasePassSource(env);
  // #1631: the key account store. `undefined` uses Supabase from env; `null` refuses keyed calls.
  const apiKeyStore = opts.apiKeyStore !== undefined ? opts.apiKeyStore : supabaseApiKeyStore(env);
  app.use("*", async (c, next) => {
    c.set(BUNDLE_STORE_VAR, bundleStore);
    await next();
  });

  // CORS must be first so preflight is answered before payment middleware.
  app.use(
    "*",
    cors({
      origin: CORS_ORIGINS,
      allowMethods: ["GET", "POST", "OPTIONS"],
      allowHeaders: CORS_ALLOW_HEADERS,
      exposeHeaders: CORS_EXPOSE_HEADERS,
      maxAge: 86400,
    }),
  );

  // Channel attribution must run before the request logger/telemetry: the event row records the channel
  // resolved from this request's `?channel=` (legacy `?from=`), and the first touch is remembered in a session cookie.
  app.use("*", channelMiddleware());

  // Echo correlating request id on every response (incl. 4xx/5xx).
  app.use("*", async (c, next) => {
    const rid = c.req.header("x-paystage-request-id");
    if (rid) c.header("x-paystage-request-id", rid);
    await next();
  });

  // Structured request/response logs + telemetry (no bodies, no secrets).
  app.use("*", async (c, next) => {
    const requestId = c.req.header("x-paystage-request-id") || null;
    const start = Date.now();
    const method = c.req.method;
    const path = c.req.path;
    // A faucet GET is the free description, not a drip: only the POST that asks for funds is a tool call.
    const tool = path === "/faucet" && method !== "POST" ? null : toolFromPath(path);
    const source = sourceFromHeaders(c.req);
    // Provenance is proven by a signed header, never inferred. `unknown` is not "external" (#430).
    const callerProvenance = await provenanceFromHeaders(c.req, provenanceKeyFrom(env));
    // Attributed by SDK build, never by caller identity (#52): this is what turns npm download counts into "which
    // installed version is actually being called".
    const client = clientFromHeaders(c.req);
    const network = env.PAYSTAGE_NETWORK ?? "eip155:8453";

    console.log(
      JSON.stringify({
        level: "info",
        msg: "request",
        requestId,
        method,
        path,
        origin: c.req.header("origin") || null,
        hasPaymentSignature: !!(
          c.req.header("payment-signature") ||
          c.req.header("PAYMENT-SIGNATURE") ||
          c.req.header("x-payment") ||
          c.req.header("X-PAYMENT")
        ),
        network: env.PAYSTAGE_NETWORK ?? null,
      }),
    );

    let threw = false;
    try {
      await next();
    } catch (err) {
      threw = true;
      console.log(
        JSON.stringify({
          level: "error",
          msg: "request_throw",
          requestId,
          method,
          path,
          error: err instanceof Error ? err.message : String(err),
          network: env.PAYSTAGE_NETWORK ?? null,
        }),
      );
      throw err;
    } finally {
      const durationMs = Date.now() - start;
      const status = threw ? 500 : c.res.status;

      console.log(
        JSON.stringify({
          level: "info",
          msg: "response",
          requestId,
          method,
          path,
          status,
          durationMs,
          network: env.PAYSTAGE_NETWORK ?? null,
        }),
      );

      /**
       * The payer on a **refusal** (#489).
       *
       * A `do_not_pay` never settles, so there is no receipt to read a payer from — which is why `payer` was null on all 836 refusals
       * and the question a manager asks ("who was stopped?") had no answer. But the caller has usually already sent a payment
       * signature, and its `authorization.from` is readable *before* verification: that is the wallet claiming to pay.
       *
       * It is recorded as **claimed, not proven** — the column holds the same value a settled row would, and the row's
       * `caller_provenance` still says whether anything vouched for the caller. Inventing nothing: when no signature is present, the
       * payer stays null and the page says "not supplied" rather than guessing.
       */
      const claimedPayer =
        payerFromPaymentHeader(
          c.req.header("payment-signature") ??
            c.req.header("PAYMENT-SIGNATURE") ??
            c.req.header("x-payment") ??
            c.req.header("X-PAYMENT") ??
            null,
        ) ?? null;

      // Telemetry: skip OPTIONS, health, and non-tool paths.
      if (method !== "OPTIONS" && tool !== null) {
        const parsed = threw ? null : await parseDecisionFromResponse(c.res);
        const decision = parsed ? parsed.decision : String(status);
        /**
         * A rejection with no JSON body still has a reason, and leaving it empty made "not recorded" the largest
         * category in the refusal export: 4,231 of the 402 rows carried no code at all (#489). The protocol status is
         * the rule that fired — a payment challenge, a missing route, a malformed body — so it is recorded as one.
         */
        const STATUS_REASON: Record<number, string> = { 402: "payment_required", 400: "request_malformed", 404: "not_found" };
        const statusReason = STATUS_REASON[Number(status)];
        const reason_codes: string[] = parsed ? parsed.reason_codes : statusReason !== undefined ? [statusReason] : [];
        const { facilitator_status, error_class } = classifyStatus(status);

        let waitUntil: ((p: Promise<unknown>) => void) | undefined;
        try {
          const ctx = c.executionCtx;
          if (ctx && typeof ctx.waitUntil === "function") {
            waitUntil = (p) => ctx.waitUntil(p);
          }
        } catch {
          // executionCtx may throw when not running on CF; ignore.
          waitUntil = undefined;
        }

        recordEvent(
          {
            SUPABASE_URL: env.SUPABASE_URL,
            SUPABASE_SERVICE_ROLE_KEY: env.SUPABASE_SERVICE_ROLE_KEY,
          },
          {
            source,
            tool,
            decision,
            reason_codes,
            payer: claimedPayer,
            network,
            latency_ms: durationMs,
            request_id: requestId,
            client_package: client.package,
            client_version: client.version,
            channel: c.get("channel") ?? null,
            // #1046: the serial the evaluate route parsed, or null when the call carried no mandate.
            mandate_serial: c.get(MANDATE_SERIAL_VAR) ?? null,
            caller_provenance: callerProvenance,
            facilitator_status,
            error_class,
          },
          waitUntil,
        );
      }
    }
  });

  // Server-Timing on every response, so any caller can measure this service
  // without trusting our published numbers. Mounted before the payment
  // middleware so the header survives a 402 as well as a 200.
  app.use("*", async (c, next) => {
    const started = performance.now();
    await next();
    const dur = performance.now() - started;
    c.header("Server-Timing", `app;dur=${dur.toFixed(1)}`);
  });

  // Short-circuit OPTIONS in case payment middleware would otherwise run.
  app.options("*", (c) => c.body(null, 204));

  /**
   * API-key authentication (#1631). `Authorization: Bearer psk_…` identifies the account and
   * records one usage row per keyed call. A request without a psk_ key passes through unchanged,
   * so the per-IP free tier and x402 keep working exactly as before. Mounted before the routes so
   * a malformed, unknown or revoked key answers 401 everywhere rather than falling back to an
   * anonymous call.
   */
  app.use("*", apiKeyMiddleware({ store: apiKeyStore }));

  app.route("/", healthRoutes);

  // The public facilitator surface. Mounted before the payment gate and the free tier: these
  // endpoints verify/settle *other* requests, they are not themselves a paid route. In CDP
  // mode they answer 503 rather than proxying, so the answer says who actually settles.
  app.route(
    "/",
    createFacilitatorRoutes({
      client: selfFacilitator,
      ...(selfUnavailableReason !== undefined
        ? { unavailableReason: selfUnavailableReason }
        : {}),
      // `/supported` answers 200 in every mode; only the body's signer set and the
      // `x-paystage-facilitator` header vary. The verifier statement and asset are merged
      // into the protocol's `extra` slot, never as top-level keys.
      supported: async () => withFacilitatorExtras(await baseSupported(), cfg.network),
      state: facilitatorState,
    }),
  );

  // Public status feed — must be mounted BEFORE payment middleware.
  app.route("/", publicStatusRoutes);
  // Free public deny list (#1161): no key, no payment, mounted before the gate with its own stated rate limit.
  app.route("/", denyListRoutes);
  app.route("/", receiptKeyRoutes);
  app.route("/", publicChainRoutes);
  app.route("/", wellKnownRoutes);
  app.route("/", wellKnownMcpRoutes);
  app.route("/", wellKnownManifestRoutes);
  app.route("/", guardVerdictRoutes);
  app.route("/", openapiRoutes);
  /**
   * #806: name screening is a read of a committed snapshot, not a paid evaluation, so it is mounted
   * before the payment gate. The route answers 503 when the snapshot is missing; it never converts
   * an unreadable index into `no-match`.
   */
  app.route("/", createScreenRoutes({ ...(opts.screenSource ? { source: opts.screenSource } : {}) }));
  /**
   * #1638: the free, keyed x402 data ask route. Mounted before the payment gate: it never asks for
   * x402 and never settles, and its own handler requires `Authorization: Bearer psk_…` (401
   * `api_key_required` without one). The shared api-key middleware above authenticates the key and
   * records one usage row per keyed call; the handler marks the call free so that row says `free`.
   */
  app.route("/", createIntel402AskRoutes());
  // Public and read-only: checking a past decision is not a new payment.
  const runsRoutes = createRunsRoutes(bundleStore);
  app.route("/", runsRoutes);
  // Public and read-only: a category is a list of observations, not a paid evaluation.
  const walletsRoutes = createWalletsRoutes(payeeObservationStore);
  app.route("/", walletsRoutes);
  // Public and read-only: a QR scan asks whether an authority still exists, not for a new evaluation.
  // Mounted before the payment gate on purpose (#423).
  const mandateRoutes = createMandateRoutes(mandateSource);
  app.route("/", mandateRoutes);
  // A roll-up is a read (#471): public, read-only, and mounted before the payment gate. No permission
  // model lives here; who may see a tree is a separate session's design.
  app.route("/", createRollupRoutes({ store: rollupStore }));
  // A statement is a read (#725): public, read-only, and mounted before the payment gate.
  app.route("/", createStatementRoutes({ store: statementStore }));
  // The mint (#455) is the write half of the same record: not a paid evaluation, and gated by a
  // service token rather than by x402, so it is mounted outside the payment middleware too.
  const mandateVerificationKeys =
    opts.mandateMint?.verificationKeys ??
    (() =>
      publishedReceiptJwks(
        env as unknown as Record<string, string | undefined>,
      ) as unknown as Promise<VerificationKey[]>);
  const mandateMintRoutes = createMandateMintRoutes({
    store: mandateStore,
    token: opts.mandateMint?.token ?? env.MANDATE_MINT_TOKEN,
    tenantId: opts.mandateMint?.tenantId ?? env.MANDATE_TENANT_ID,
    verificationKeys: mandateVerificationKeys,
    now: opts.mandateMint?.now,
  });
  app.route("/", mandateMintRoutes);
  // The revoke (#503) is the other write on the same record. It is not a paid evaluation either: a
  // manager or the issuer ending authority must not have to buy an evaluation to do it.
  const mandateRevokeRoutes = createMandateRevokeRoutes({
    store: mandateStore,
    token:
      opts.mandateRevoke?.token ??
      (nonEmpty(env.MANDATE_REVOKE_TOKEN) ? env.MANDATE_REVOKE_TOKEN : env.MANDATE_MINT_TOKEN),
    verificationKeys: opts.mandateRevoke?.verificationKeys ?? mandateVerificationKeys,
    now: opts.mandateRevoke?.now,
  });
  app.route("/", mandateRevokeRoutes);
  // The one-tap standing approval (#1179): the agent asks once, the person approves, and the spend
  // path settles against the rolling cap. Not a paid evaluation and not bearer-gated: the 128-bit
  // request id is the approval/revoke capability, and a spend names the mandate serial.
  const mandateApprovalRoutes = createMandateApprovalRoutes({
    store: opts.mandateApproval?.store ?? mandateStore,
    requestStore: opts.mandateApproval?.requestStore ?? supabaseMandateRequestStore(env),
    spendStore: opts.mandateApproval?.spendStore ?? supabaseMandateSpendStore(env),
    tenantId: opts.mandateApproval?.tenantId ?? env.MANDATE_TENANT_ID,
    signingKeyPkcs8B64: opts.mandateApproval?.signingKeyPkcs8B64 ?? env.RECEIPT_SIGNING_KEY_PKCS8,
    privateKey: opts.mandateApproval?.privateKey,
    kid: opts.mandateApproval?.kid ?? env.RECEIPT_SIGNING_KEY_ID,
    verificationKeys: opts.mandateApproval?.verificationKeys ?? mandateVerificationKeys,
    approvalBase:
      opts.mandateApproval?.approvalBase ??
      (nonEmpty(env.VOUCHGUARD_APPROVAL_BASE) ? env.VOUCHGUARD_APPROVAL_BASE : "https://vouchguard.app"),
    now: opts.mandateApproval?.now,
  });
  app.route("/", mandateApprovalRoutes);

  /**
   * #719: Apple Wallet's pass web service. Public and un-paywalled on purpose — Wallet is not an x402
   * client and cannot pay for an update — and authenticated per pass serial with the token embedded in
   * `pass.json`. Mounted before the payment middleware like the mandate reads.
   */
  const passRegistrationStore = opts.passRegistrationStore ?? supabasePassRegistrationStore(env);
  /**
   * #1069: the artifact store is the write half the web service was waiting for. A minted pass is
   * stored once and served by the same `GET /v1/passes/:passTypeId/:serial` Apple Wallet calls, so
   * "minted" and "retrievable" cannot drift apart. An injected `passArtifacts` still wins, which is
   * how the #719 tests keep their fake source.
   */
  const passArtifactStore = opts.passArtifactStore ?? supabasePassArtifactStore(env);
  const passArtifactSource: PassArtifactSource | undefined =
    opts.passArtifacts ??
    (passArtifactStore === undefined
      ? undefined
      : {
          async get(passTypeIdentifier: string, serialNumber: string) {
            const row = await passArtifactStore.get(passTypeIdentifier, serialNumber);
            if (row === null) return null;
            return {
              bytes: base64ToPassBytes(row.bytesBase64),
              lastModified: row.lastModified,
              contentType: row.contentType,
            };
          },
        });
  app.route(
    "/",
    createPassWebServiceRoutes({
      store: passRegistrationStore,
      secret: opts.passAuthSecret ?? env.PASS_AUTH_SECRET,
      ...(passArtifactSource === undefined ? {} : { artifacts: passArtifactSource }),
    }),
  );
  app.route(
    "/",
    createPassCreateRoutes({
      issuerStore: opts.passIssuerStore ?? supabaseIssuerKeyStore(env),
      artifactStore: passArtifactStore,
      signer: opts.passSigner === null ? undefined : (opts.passSigner ?? createDefaultPassSigner(env)),
      mailer: opts.passMailer === null ? undefined : (opts.passMailer ?? createHttpPassMailer(env)),
      verificationKeys: mandateVerificationKeys,
      ...(env.PASS_HOLDER_SALT === undefined ? {} : { holderSalt: env.PASS_HOLDER_SALT }),
    }),
  );

  /**
   * The MBIE-derived record's readiness gate.
   *
   * This runs **before** the free tier and the payment middleware on purpose:
   *  - the legal release gate answers 503 `mbie_publish_not_approved` until the operator sets
   *    `MBIE_PUBLISH_APPROVED=true` (the release gate from docs/legal-gates.json, row 665);
   *  - a deployment with no MBIE key or no record store refuses before anyone can be charged;
   *  - a request for an NZBN this deployment has not ingested answers 404 before payment.
   *
   * Loading the record here also means the handler serves from storage without a second read on the
   * request path. The MBIE client itself is never called from this route.
   */
  app.use("/v1/nz/entity", async (c, next) => {
    if (c.req.method !== "GET") return next();
    const requestId = c.req.header("x-paystage-request-id") ?? undefined;

    if (env.MBIE_PUBLISH_APPROVED !== "true") {
      return c.json(PROBLEMS.mbiePublishNotApproved(requestId), 503);
    }
    if (!isMbieConfigured(env)) {
      return c.json(PROBLEMS.mbieNotConfigured(requestId), 503);
    }
    if (!nzEntityStore) {
      return c.json(PROBLEMS.nzEntityStoreNotConfigured(requestId), 503);
    }

    const id = c.req.query("id") ?? "";
    if (!NZBN_PATTERN.test(id)) {
      return c.json(PROBLEMS.invalidNzbn(id, requestId), 400);
    }

    let read: Awaited<ReturnType<NzEntityStore["get"]>>;
    try {
      read = await nzEntityStore.get(id);
    } catch (error) {
      return c.json(
        PROBLEMS.nzEntityStoreUnavailable(error instanceof Error ? error.message : String(error), requestId),
        503,
      );
    }
    if (!read.ok) {
      return read.code === "corrupt"
        ? c.json(PROBLEMS.mbieRecordCorrupt(read.detail, requestId), 503)
        : c.json(PROBLEMS.nzEntityStoreUnavailable(read.detail, requestId), 503);
    }
    if (read.record === null) {
      return c.json(PROBLEMS.nzEntityNotIngested(id, requestId), 404);
    }

    c.set("nzEntityRecord", read.record);
    await next();
  });

  /**
   * The GLEIF name resolver (#731). Registered before the payment middleware and outside it on
   * purpose: `not_found`, `ambiguous` and `upstream_unavailable` are answers, not purchases.
   * Only a name that resolves to exactly one legal entity reaches the x402 gate.
   */
  app.use("/v1/gleif/entity", gleifResolveMiddleware(gleifResolver));

  /**
   * The property underwriting readiness gate. A deployment with no normalised property records
   * refuses a body that names a lookup key with 503 before the free tier and the payment gate, so
   * nobody is charged for a dataset that is not loaded. A bare probe still reaches the 402 challenge
   * (every advertised paid resource must answer one); a configured store continues to the normal
   * free-tier/x402 path.
   */
  app.use("/v1/property/underwrite", propertyReadinessMiddleware(opts.propertySource));

  const protect = opts.protect ?? true;
  if (protect) {
    // Fail fast, never hang. The x402 middleware performs facilitator discovery on
    // a cold isolate, and that discovery retries with backoff when the facilitator
    // rate-limits. Observed 2026-11-09: a burst of unpaid requests eventually left
    // one hanging past 30 s with no response. A caller waiting on a socket is the
    // worst failure mode for an agent; a 503 it can retry from is the good one.
    const UPSTREAM_GUARD_MS = Number((cfg as { upstreamGuardMs?: number }).upstreamGuardMs ?? 5000);
    app.use("*", async (c, next) => {
      const started = performance.now();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const guard = new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), UPSTREAM_GUARD_MS);
      });
      try {
        const winner = await Promise.race([next().then(() => "done" as const), guard]);
        if (winner === "timeout") {
          // Say why. A guard that swallows the reason is untraceable from outside,
          // which is exactly the hole that cost an afternoon of guessing.
          const cache = await import("./facilitator-cache.js");
          const elapsed = performance.now() - started;
          c.header(
            "x-paystage-debug",
            `upstream_timeout source=${cache.supportedSource() ?? "none"} calls=${cache.supportedCallCount()} elapsed_ms=${elapsed.toFixed(0)}`,
          );
          return c.json(PROBLEMS.upstreamTimeout(), 503);
        }
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    });
    // The testnet faucet needs no payment and must not be behind the payment middleware: its whole purpose is to let
    // someone try the paid path who has no testnet funds yet. Mounted before the free tier and quota so a faucet call
    // does not consume an evaluation allowance (#92).
    app.post("/faucet", async (c) => {
      const result = await handleFaucet(c.req.raw, env);
      return c.json(result.body, result.status as 200 | 400 | 429 | 502 | 503);
    });
    app.get("/faucet", (c) =>
      c.json({
        drip: { amountUsdc: DRIP_USDC, perAddressPerHours: WINDOW_HOURS },
        method: "POST",
        body: { address: "0x…" },
        network: "eip155:84532 (Base Sepolia)",
        note: "one drip per address per 24h; the response says when it resets",
      }),
    );

    // Accept launch-era header spellings on input, and log which arrived (#484). Before the
    // free tier and the quota so both see the same `payment-signature` the gate will read.
    app.use("*", legacyPaymentHeaderMiddleware());

    // #667: the VouchGuard pass authorises an intel402 call before x402 would ask for a
    // payment. It only reads a pass row, checks the cap/expiry/revoke/allowlist and sets a
    // context flag; it never moves money or touches the settlement rail.
    app.use(
      "/v1/intel402/*",
      intel402PassMiddleware({
        source: passSource,
        prices: INTEL402_PRICES,
        // #1904: the quote join carries the network the x402 rail would name.
        network: env.PAYSTAGE_NETWORK ?? "eip155:8453",
      }),
    );

    // Free tier first: a caller without a payment signature may still be served, up to a
    // daily per-IP allowance. Marked on the context so the payment middleware steps aside
    // instead of answering 402 to a caller we already agreed to serve.
    app.use("*", freeTierMiddleware({
      enabled: env.FREE_TIER_ENABLED !== "false",
      dailyLimit: Number(env.FREE_TIER_DAILY_LIMIT ?? 1000),
    }));

    /**
     * **The replay check (#978).** Registered after the free tier (a call with a payment signature is a
     * paid call and takes the normal gate) and **before** the quota, receipt and payment middleware, so
     * it wraps the whole paid outcome: on a repeat it returns the recorded answer before the quota is
     * spent and before the facilitator is asked to settle again. The response it records is the final
     * one, receipt included, because the layers below have all run by the time it reads `c.res`.
     */
    app.use("*", paymentReplayMiddleware({ store: opts.paymentReplayStore }));

    /**
     * **Validate signed requests before the upfront settlement (#1525).** The side-effectful
     * evaluate and intel402/seller routes settle before their handlers run, so a request that the
     * handler would reject with 400/404 must be refused here first — otherwise the buyer would be
     * charged for a rejected request. Registered inside the replay check so a recorded replay still
     * answers before this validation. Unpaid requests pass through untouched and still get 402.
     */
    app.use("*", evaluatePrevalidationMiddleware());
    app.use("*", intel402SellerPrevalidationMiddleware());

    // Before the payment middleware, because the quota must answer before any money moves. A limit that
    // fires after settlement would take the payment and refuse the work.
    app.use("*", paidQuotaMiddleware({
      enabled: env.PAID_QUOTA_ENABLED !== "false",
      dailyLimit: Number(env.PAID_QUOTA_DAILY_LIMIT ?? 5000),
    }));

    // The capture has to WRAP the payment middleware, not sit inside it. Registered after, it runs
    // before the response leaves payMw — so `PAYMENT-RESPONSE` does not exist yet and every real
    // settlement was recorded as payer:null. Proven on the first mainnet payment: 0.002 USDC moved,
    // the receipt echoed the payer, and the row still said null.
    // The intel402 receipt is added to the body after settlement, so this must wrap the payment
    // middleware (registered before it) and is a no-op on every other path.
    app.use("*", intel402ReceiptMiddleware());
    app.use("*", settlementCaptureMiddleware());

    const payMw = buildPaymentMiddleware(
      cfg,
      opts.facilitatorClient ?? selfFacilitator ?? unconfiguredSelf,
    );
    /**
     * The intel402 free preview (#intel402-free, 2026-12-03). Registered before the payment middleware: for a well-formed unpaid preview call it labels,
     * meters and logs the free answer and sets `paystageFree` so the gate is skipped. With the switch on, the four routes still stay in the price table,
     * so an empty unpaid probe receives the 402 challenge, and a caller who sends a payment signature is charged normally. With the switch off it is a
     * pass-through and the paid behaviour is byte-identical to before.
     */
    app.use(
      "/v1/intel402/*",
      intel402FreeMiddleware({
        enabled: env.INTEL402_FREE_MODE === "1" || env.INTEL402_FREE_MODE === "true",
        network: cfg.network,
      }),
    );

    app.use("*", (c, next) =>
      c.get("paystageFree") === true ||
        c.get("nzEntityFree") === true ||
        c.get("propertyFree") === true ||
        c.get("intel402Pass") !== undefined
        ? next()
        : payMw(c, next),
    );
  }

  app.route("/", createEvaluateRoutes({ mandateSource, ...(vouchguardPassSource === undefined ? {} : { vouchguardPassSource }) }));
  app.route("/", createIntel402Routes({ network: cfg.network, payeeObservationStore }));
  // Mounted after the payment middleware so an unpaid (and free-tier-exhausted) request reaches the
  // x402 challenge; its readiness middleware above already proved the record exists. UNPUBLISHED:
  // see docs/nz-entity-unpublished.md.
  app.route(
    "/",
    createNzEntityRoutes({
      priceAtomic: "50000",
      network: cfg.network,
      freeTierLimit: NZ_ENTITY_FREE_DAILY_LIMIT,
    }),
  );
  // GLEIF's index is CC0 and keyless, so there is no publish gate; the resolver that answers
  // before payment is the safety gate. The price is exactly $0.05, i.e. 50,000 atomic USDC.
  app.route(
    "/",
    createGleifRoutes({
      resolver: gleifResolver,
      priceAtomic: "50000",
      network: cfg.network,
      freeTierLimit: GLEIF_FREE_DAILY_LIMIT,
    }),
  );
  // Cross-county property underwriting. The readiness gate above answers 503 before payment when no
  // serving store is loaded; with a configured store this is a $0.05 x402 route with a 25-call/day
  // free allowance. The price matches the plan's $0.02–$0.10 hypothesis band and the OH competitor's
  // $0.03 while selling the cross-county join the competitor does not have.
  app.route(
    "/",
    createPropertyRoutes({
      source: opts.propertySource ?? null,
      priceAtomic: "50000",
      network: cfg.network,
      ...(opts.propertyNow === undefined ? {} : { now: opts.propertyNow }),
    }),
  );

  // Remote MCP endpoint. Mounted outside the payment gate on purpose: the gate protects the
  // *evaluation* service, and an MCP client that cannot complete an x402 handshake still
  // needs to discover tools. The evaluation itself runs with the caller's own policy.
  const mcp = mcpHandler(env, { bundleStore });
  app.all("/mcp", (c) => mcp.fetch(c.req.raw));

  // ChatGPT-facing curated surface (#442): the same handlers filtered to the read-only payment
  // tools (gate, decode, verify). `/mcp` keeps all ten, writers included. This path sits behind
  // the same per-instance free allowance as the evaluation paths; past the cap it answers with a
  // body that names the cap and the paid path instead of a bare 402/429, because a ChatGPT client
  // cannot pay in-chat and a bare 402 reads as an outage to its user.
  const curatedMcp = mcpHandler(env, { bundleStore, surface: "curated" });
  app.all("/mcp/chatgpt", async (c) => {
    const account = (c.get(API_KEY_ACCOUNT_VAR as never) ?? null) as Pick<ApiKeyAccount, "id" | "owner_address"> | null;
    const gate = consumeFreeTierCall(c.req.raw, {
      enabled: env.FREE_TIER_ENABLED !== "false",
      dailyLimit: Number(env.FREE_TIER_DAILY_LIMIT ?? 1000),
    }, account);
    if (!gate.allowed) {
      const retryAfter = secondsUntilFreeTierReset();
      c.header("retry-after", String(retryAfter));
      c.header("x-paystage-free-tier", gate.reason);
      return c.json(curatedOverCapBody(gate.limit, retryAfter, gate.reason), 429);
    }
    c.header("x-paystage-free-tier", gate.counted ? "free" : "uncounted");
    if (gate.counted) c.header("x-paystage-free-remaining", String(gate.remaining));
    return curatedMcp.fetch(c.req.raw);
  });

  return app;
}
