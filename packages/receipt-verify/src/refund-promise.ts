/**
 * The x402 refund convention (#1163): a seller-published, seller-signed promise about what a buyer may ask
 * for after an x402 payment. It is a convention, not custody: nothing is held, no escrow is created, and a
 * verified signature proves who said it, never that the seller will honour it.
 *
 * The envelope reuses the receipt signature rule exactly: canonical JSON (recursively sorted keys, no
 * insignificant whitespace), ES256 (ECDSA P-256 + SHA-256), raw `r||s` base64url, and `key_id` selecting a
 * key from a published JWKS. Every field except `signed`, `alg`, `key_id` and `signature` is signed.
 *
 * See `docs/specs/refund-convention.md` and `docs/specs/refund-convention.schema.json`.
 */
import {
  RECEIPT_ALG,
  canonicalize,
  receiptPayload,
  verifyReceipt,
  type JwkLike,
  type ReceiptLike,
} from "./verify.js";

const webcrypto = globalThis.crypto;

export const REFUND_PROMISE_VERSION = 1;
export const REFUND_PROMISE_KIND = "x402.refund-promise.v1";
export const REFUND_PROMISE_PATH = "/.well-known/x402-refund";
export const REFUND_PROMISE_KEYS_PATH = "/.well-known/x402-refund-keys.json";

const PROMISE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
const HOST_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
const CAIP2_RE = /^[-a-z0-9]{3,8}:[-a-zA-Z0-9]{1,32}$/;
const ATOMIC_RE = /^[1-9][0-9]*$/;

const BASIS = ["non-delivery", "described-difference", "satisfaction", "any"] as const;
const WINDOW_FROM = ["payment", "discovery"] as const;
const DAYS_TYPE = ["calendar", "business"] as const;
const REMEDY_TYPES = ["refund", "credit", "redelivery", "refund_or_credit"] as const;
const FEE_BEARERS = ["seller", "buyer"] as const;
const PROOF_TYPES = ["tx_hash", "receipt", "payer_signature", "request_url", "description"] as const;

export type RefundPromiseBasis = (typeof BASIS)[number];
export type RefundPromiseWindowFrom = (typeof WINDOW_FROM)[number];
export type RefundPromiseDaysType = (typeof DAYS_TYPE)[number];
export type RefundPromiseRemedyType = (typeof REMEDY_TYPES)[number];
export type RefundPromiseFeeBearer = (typeof FEE_BEARERS)[number];
export type RefundPromiseProof = (typeof PROOF_TYPES)[number];

export interface RefundPromiseRemedy {
  type: RefundPromiseRemedyType;
  percent: number;
  credit_expires_after_days?: number;
}

export interface RefundPromiseTerms {
  basis: RefundPromiseBasis;
  window_days: number;
  window_from: RefundPromiseWindowFrom;
  days_type: RefundPromiseDaysType;
  remedy: RefundPromiseRemedy;
  network_fee: RefundPromiseFeeBearer;
  proof_required: RefundPromiseProof[];
}

export interface RefundPromiseObligations {
  acknowledge_within_days: number;
  resolve_within_days: number;
  no_extra_payment: true;
  transfer_from_named_payee: true;
  honour_prior_terms: true;
  credit_is_unsecured: true;
  proof_limited_to_listed: true;
  refund_only_to_original_payer: true;
  single_use_claims: true;
}

export interface RefundPromiseBody {
  v: 1;
  kind: typeof REFUND_PROMISE_KIND;
  promise_id: string;
  issued_at: string;
  valid_until?: string;
  supersedes?: string;
  hosts: string[];
  payees: string[];
  networks: string[];
  assets: string[];
  paths?: string[];
  schemes?: string[];
  max_amount_atomic?: string;
  seller: {
    name: string;
    contact: string;
    url?: string;
    jurisdiction?: string;
  };
  terms: RefundPromiseTerms;
  obligations: RefundPromiseObligations;
}

export interface RefundPromise extends RefundPromiseBody {
  signed: true;
  alg: typeof RECEIPT_ALG;
  key_id: string;
  signature: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isIntIn(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

function isIso(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isUnique<T>(values: readonly T[]): boolean {
  return new Set(values).size === values.length;
}

function allowedKeys(value: Record<string, unknown>, allowed: readonly string[]): string | null {
  const extra = Object.keys(value).find((key) => !allowed.includes(key));
  return extra === undefined ? null : `unexpected field ${JSON.stringify(extra)}`;
}

function toHex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function base64Url(bytes: ArrayBuffer): string {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256Hex(value: unknown): Promise<string> {
  return toHex(await webcrypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalize(value))));
}

async function importSigningKey(pkcs8B64: string): Promise<CryptoKey> {
  const raw = Uint8Array.from(atob(pkcs8B64), (ch) => ch.charCodeAt(0));
  return webcrypto.subtle.importKey("pkcs8", raw, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
}

/**
 * Validate the promise body (everything except the four signature fields). Returns a sentence on the first
 * problem, or `null` when the body is well-formed. Signature validity is checked separately, after this.
 */
export function validateRefundPromise(value: unknown): string | null {
  if (!isRecord(value)) return "refund promise is not an object";
  const topExtra = allowedKeys(value, [
    "v", "kind", "promise_id", "issued_at", "valid_until", "supersedes", "hosts", "payees", "networks", "assets",
    "paths", "schemes", "max_amount_atomic", "seller", "terms", "obligations", "signed", "alg", "key_id", "signature",
  ]);
  if (topExtra !== null) return topExtra;
  if (value.v !== REFUND_PROMISE_VERSION) {
    return `unsupported refund-promise version ${JSON.stringify(value.v)} (this verifier understands ${REFUND_PROMISE_VERSION})`;
  }
  if (value.kind !== REFUND_PROMISE_KIND) {
    return `not a refund promise: kind is ${JSON.stringify(value.kind)}, expected ${JSON.stringify(REFUND_PROMISE_KIND)}`;
  }
  if (typeof value.promise_id !== "string" || !PROMISE_ID_RE.test(value.promise_id)) {
    return `promise_id must be 8-128 characters matching [A-Za-z0-9._:-]: ${JSON.stringify(value.promise_id)}`;
  }
  if (!isIso(value.issued_at)) return `issued_at is not a parseable timestamp: ${JSON.stringify(value.issued_at)}`;
  if (value.valid_until !== undefined) {
    if (!isIso(value.valid_until)) return `valid_until is not a parseable timestamp: ${JSON.stringify(value.valid_until)}`;
    if (Date.parse(value.valid_until) <= Date.parse(value.issued_at)) return "valid_until must be later than issued_at";
  }
  if (value.supersedes !== undefined && (typeof value.supersedes !== "string" || !PROMISE_ID_RE.test(value.supersedes))) {
    return `supersedes is not a promise_id: ${JSON.stringify(value.supersedes)}`;
  }

  if (!Array.isArray(value.hosts) || value.hosts.length === 0 || !value.hosts.every((h) => typeof h === "string" && HOST_RE.test(h))) {
    return "hosts must be a non-empty array of lower-case hostnames";
  }
  if (!isUnique(value.hosts)) return "hosts contains a duplicate";
  if (!Array.isArray(value.payees) || value.payees.length === 0 || !value.payees.every((a) => typeof a === "string" && ADDRESS_RE.test(a))) {
    return "payees must be a non-empty array of lower-case 0x EVM addresses";
  }
  if (!isUnique(value.payees)) return "payees contains a duplicate";
  if (!Array.isArray(value.networks) || value.networks.length === 0 || !value.networks.every((n) => typeof n === "string" && CAIP2_RE.test(n))) {
    return "networks must be a non-empty array of CAIP-2 identifiers";
  }
  if (!isUnique(value.networks)) return "networks contains a duplicate";
  if (!Array.isArray(value.assets) || value.assets.length === 0 || !value.assets.every((a) => typeof a === "string" && ADDRESS_RE.test(a))) {
    return "assets must be a non-empty array of lower-case 0x token addresses";
  }
  if (!isUnique(value.assets)) return "assets contains a duplicate";
  if (value.paths !== undefined) {
    if (!Array.isArray(value.paths) || value.paths.length === 0 || !value.paths.every((p) => typeof p === "string" && p.startsWith("/"))) {
      return "paths, when present, must be a non-empty array of path prefixes starting with /";
    }
    if (!isUnique(value.paths)) return "paths contains a duplicate";
    if (value.paths.some((p) => hasUnsafePathSyntax(p))) {
      return "paths entries must be literal paths with no dot segments, backslashes, percent-encoding or duplicate slashes";
    }
  }
  if (value.schemes !== undefined) {
    if (!Array.isArray(value.schemes) || value.schemes.length === 0 || !value.schemes.every((s) => typeof s === "string" && s.length > 0 && s.length <= 32)) {
      return "schemes, when present, must be a non-empty array of non-empty strings";
    }
    if (!isUnique(value.schemes)) return "schemes contains a duplicate";
  }
  if (value.max_amount_atomic !== undefined && (typeof value.max_amount_atomic !== "string" || !ATOMIC_RE.test(value.max_amount_atomic))) {
    return "max_amount_atomic must be a positive integer string in atomic units";
  }

  if (!isRecord(value.seller)) return "seller is not an object";
  const sellerExtra = allowedKeys(value.seller, ["name", "contact", "url", "jurisdiction"]);
  if (sellerExtra !== null) return `seller: ${sellerExtra}`;
  if (typeof value.seller.name !== "string" || value.seller.name.trim() === "" || value.seller.name.length > 120) {
    return "seller.name must be a non-empty string up to 120 characters";
  }
  if (typeof value.seller.contact !== "string" || !/^(https:\/\/|mailto:)/.test(value.seller.contact)) {
    return "seller.contact must be an https:// URL or mailto: address";
  }
  if (value.seller.url !== undefined && (typeof value.seller.url !== "string" || !value.seller.url.startsWith("https://"))) {
    return "seller.url, when present, must be an https:// URL";
  }
  if (value.seller.jurisdiction !== undefined && (typeof value.seller.jurisdiction !== "string" || value.seller.jurisdiction.length < 2 || value.seller.jurisdiction.length > 80)) {
    return "seller.jurisdiction, when present, must be 2-80 characters";
  }

  if (!isRecord(value.terms)) return "terms is not an object";
  const termsExtra = allowedKeys(value.terms, [
    "basis", "window_days", "window_from", "days_type", "remedy", "network_fee", "proof_required",
  ]);
  if (termsExtra !== null) return `terms: ${termsExtra}`;
  const terms = value.terms;
  if (!BASIS.includes(terms.basis as RefundPromiseBasis)) {
    return `terms.basis must be one of ${BASIS.join(", ")}: ${JSON.stringify(terms.basis)}`;
  }
  if (!isIntIn(terms.window_days, 1, 365)) return "terms.window_days must be an integer from 1 to 365";
  if (!WINDOW_FROM.includes(terms.window_from as RefundPromiseWindowFrom)) {
    return `terms.window_from must be one of ${WINDOW_FROM.join(", ")}: ${JSON.stringify(terms.window_from)}`;
  }
  if (!DAYS_TYPE.includes(terms.days_type as RefundPromiseDaysType)) {
    return `terms.days_type must be one of ${DAYS_TYPE.join(", ")}: ${JSON.stringify(terms.days_type)}`;
  }
  if (!isRecord(terms.remedy)) return "terms.remedy is not an object";
  const remedyExtra = allowedKeys(terms.remedy, ["type", "percent", "credit_expires_after_days"]);
  if (remedyExtra !== null) return `terms.remedy: ${remedyExtra}`;
  const remedy = terms.remedy;
  if (!REMEDY_TYPES.includes(remedy.type as RefundPromiseRemedyType)) {
    return `terms.remedy.type must be one of ${REMEDY_TYPES.join(", ")}: ${JSON.stringify(remedy.type)}`;
  }
  if (!isIntIn(remedy.percent, 1, 100)) return "terms.remedy.percent must be an integer from 1 to 100";
  const credit = remedy.type === "credit" || remedy.type === "refund_or_credit";
  if (credit && !isIntIn(remedy.credit_expires_after_days, 1, 365)) {
    return "terms.remedy.credit_expires_after_days is required for credit and refund_or_credit, as an integer from 1 to 365";
  }
  if (remedy.credit_expires_after_days !== undefined && !isIntIn(remedy.credit_expires_after_days, 1, 365)) {
    return "terms.remedy.credit_expires_after_days must be an integer from 1 to 365";
  }
  if (!FEE_BEARERS.includes(terms.network_fee as RefundPromiseFeeBearer)) {
    return `terms.network_fee must be one of ${FEE_BEARERS.join(", ")}: ${JSON.stringify(terms.network_fee)}`;
  }
  if (!Array.isArray(terms.proof_required) || terms.proof_required.length === 0 || !terms.proof_required.every((p) => PROOF_TYPES.includes(p as RefundPromiseProof))) {
    return `terms.proof_required must be a non-empty array of ${PROOF_TYPES.join(", ")}`;
  }
  if (!isUnique(terms.proof_required)) return "terms.proof_required contains a duplicate";
  if (!terms.proof_required.includes("tx_hash") && !terms.proof_required.includes("receipt")) {
    return "terms.proof_required must include tx_hash or receipt so a claim names the payment";
  }
  if (credit && !terms.proof_required.includes("payer_signature")) {
    return "terms.proof_required must include payer_signature when the remedy includes a credit";
  }

  if (!isRecord(value.obligations)) return "obligations is not an object";
  const obligationExtra = allowedKeys(value.obligations, [
    "acknowledge_within_days", "resolve_within_days", "no_extra_payment", "transfer_from_named_payee",
    "honour_prior_terms", "credit_is_unsecured", "proof_limited_to_listed", "refund_only_to_original_payer",
    "single_use_claims",
  ]);
  if (obligationExtra !== null) return `obligations: ${obligationExtra}`;
  const obligations = value.obligations;
  if (!isIntIn(obligations.acknowledge_within_days, 1, 90)) return "obligations.acknowledge_within_days must be an integer from 1 to 90";
  if (!isIntIn(obligations.resolve_within_days, 1, 365)) return "obligations.resolve_within_days must be an integer from 1 to 365";
  if (obligations.resolve_within_days < obligations.acknowledge_within_days) {
    return "obligations.resolve_within_days must be at least obligations.acknowledge_within_days";
  }
  for (const field of [
    "no_extra_payment",
    "transfer_from_named_payee",
    "honour_prior_terms",
    "credit_is_unsecured",
    "proof_limited_to_listed",
    "refund_only_to_original_payer",
    "single_use_claims",
  ] as const) {
    if (obligations[field] !== true) return `obligations.${field} must be true`;
  }
  return null;
}

/**
 * Paths are compared literally: percent-encoding is never decoded, duplicate slashes are never
 * collapsed, and dot segments/backslashes are never normalised. Refusing every ambiguous form is how
 * `/api/x%2F..%2Fy`, `/api//x` or `/api/%2e/x` cannot be read as `/api/x` by one checker and routed
 * elsewhere by a server. A literal, unambiguous path is checked; anything else is malformed and fails
 * closed. Trailing-slash equivalence is the only normalisation.
 */
function hasUnsafePathSyntax(value: string): boolean {
  const path = value.split(/[?#]/, 1)[0];
  if (path.includes("\\") || path.includes("%") || path.includes("//")) return true;
  return path.split("/").some((segment) => segment === "." || segment === "..");
}

/**
 * Path prefixes cover whole path segments, not string prefixes: `/api/x` covers `/api/x` and
 * `/api/x/...` and never `/api/xy`. Query strings and fragments are ignored; a trailing slash in the
 * published prefix is equivalent to the bare prefix.
 */
function pathInScope(prefixes: readonly string[], expectedPath: string): boolean {
  const target = expectedPath.split(/[?#]/, 1)[0];
  return prefixes.some((prefix) => {
    if (prefix === "/") return target.startsWith("/");
    const clean = prefix.endsWith("/") ? prefix.slice(0, -1) : prefix;
    return target === clean || target.startsWith(`${clean}/`);
  });
}

export interface IssueRefundPromiseOptions {
  /** PKCS#8 base64 of the P-256 signing key, the same format the receipt builder takes. */
  signingKeyPkcs8B64?: string;
  /** In-process key for tests. */
  privateKey?: CryptoKey;
  /** Published key id; rotation is additive and selected by this value. */
  kid: string;
}

/**
 * Sign a promise body. Throws on invalid input, exactly as the receipt issuer does: a seller that cannot
 * state a valid obligation must not fall back to an unsigned or malformed promise.
 */
export async function issueRefundPromise(
  body: RefundPromiseBody,
  options: IssueRefundPromiseOptions,
): Promise<RefundPromise> {
  if (!isRecord(body)) throw new Error("issueRefundPromise() needs the promise body object");
  if (typeof options.kid !== "string" || options.kid.trim() === "") throw new Error("issueRefundPromise() needs a key id (kid)");
  const error = validateRefundPromise(body);
  if (error !== null) throw new Error(error);
  if (options.privateKey === undefined && !options.signingKeyPkcs8B64) {
    throw new Error("issueRefundPromise() needs a signing key: pass signingKeyPkcs8B64 (or privateKey in tests)");
  }
  const payload: RefundPromiseBody = { ...body };
  const key = options.privateKey ?? (await importSigningKey(options.signingKeyPkcs8B64 as string));
  const signature = await webcrypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    new TextEncoder().encode(canonicalize(payload)),
  );
  return {
    ...payload,
    signed: true,
    alg: RECEIPT_ALG,
    key_id: options.kid,
    signature: base64Url(signature),
  };
}

export interface RefundPromiseKeyOptions {
  /** A single supplied key. If it carries a `kid`, it must match `key_id`. */
  jwk?: JwkLike;
  /** A supplied key set, selected by `key_id`. */
  keys?: readonly JwkLike[];
  /** Fetch keys from this URL when neither `jwk` nor `keys` is given. */
  keyUrl?: string;
  fetchImpl?: typeof fetch;
}

function selectKey(keyId: string, options: RefundPromiseKeyOptions): JwkLike | undefined {
  if (options.jwk !== undefined) {
    if (options.jwk.kid !== undefined && String(options.jwk.kid) !== keyId) return undefined;
    return options.jwk;
  }
  const keys = options.keys ?? [];
  return keys.find((key) => key.kid === keyId) ?? (keys.length === 1 && keys[0].kid === undefined ? keys[0] : undefined);
}

export interface VerifyRefundPromiseOptions extends RefundPromiseKeyOptions {
  now?: Date;
  expectedHost?: string;
  expectedPayee?: string;
  expectedNetwork?: string;
  expectedAsset?: string;
  expectedPath?: string;
  expectedScheme?: string;
  /** Atomic-unit string of the payment being checked against max_amount_atomic. */
  expectedAmountAtomic?: string;
}

export type RefundPromiseFailureStatus =
  | "unsigned"
  | "tampered"
  | "malformed"
  | "unverified"
  | "expired"
  | "scope-mismatch";

export type RefundPromiseVerification =
  | {
      ok: true;
      status: "valid";
      promise: RefundPromise;
      payload: RefundPromiseBody;
      /** SHA-256 over the canonical signed payload, lowercase hex. Pin this at payment time. */
      digest: string;
      key_source: "supplied" | "published";
    }
  | { ok: false; status: RefundPromiseFailureStatus; reason: string };

async function fetchKey(keyId: string, options: VerifyRefundPromiseOptions): Promise<{ jwk: JwkLike; source: "supplied" | "published" } | { error: RefundPromiseVerification }> {
  if (options.jwk !== undefined || (options.keys !== undefined && options.keys.length > 0)) {
    const selected = selectKey(keyId, options);
    if (selected === undefined) {
      return {
        error: {
          ok: false,
          status: "unverified",
          reason: `the supplied key set has no key with key_id ${JSON.stringify(keyId)}, so the signature cannot be checked`,
        },
      };
    }
    return { jwk: selected, source: "supplied" };
  }
  if (options.keyUrl === undefined) {
    return {
      error: {
        ok: false,
        status: "unverified",
        reason: "no verifying key supplied — pass jwk, keys or the seller's keyUrl",
      },
    };
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(options.keyUrl);
    if (!res.ok) {
      return { error: { ok: false, status: "unverified", reason: `key endpoint returned ${res.status}` } };
    }
    const body = (await res.json()) as { jwk?: JwkLike; keys?: JwkLike[] };
    const keys = body.keys ?? [];
    const selected = keys.find((key) => key.kid === keyId) ?? (keys.length === 1 && keys[0].kid === undefined ? keys[0] : undefined);
    if (selected !== undefined) return { jwk: selected, source: "published" };
    if (body.jwk !== undefined && (body.jwk.kid === undefined || String(body.jwk.kid) === keyId)) {
      return { jwk: body.jwk, source: "published" };
    }
    return {
      error: {
        ok: false,
        status: "unverified",
        reason: `the published key set has no key with kid ${JSON.stringify(keyId)}`,
      },
    };
  } catch (error) {
    return {
      error: {
        ok: false,
        status: "unverified",
        reason: `could not fetch the key: ${error instanceof Error ? error.message : String(error)}`,
      },
    };
  }
}

/**
 * Check a seller's published refund promise. Never throws: a promise that cannot be checked is reported as
 * `unverified` or `malformed`, never as valid.
 */
export async function verifyRefundPromise(
  promise: unknown,
  options: VerifyRefundPromiseOptions = {},
): Promise<RefundPromiseVerification> {
  if (!isRecord(promise)) return { ok: false, status: "malformed", reason: "refund promise is not an object" };
  if (promise.signed !== true || typeof promise.signature !== "string" || promise.signature.length === 0) {
    return {
      ok: false,
      status: "unsigned",
      reason: "refund promise carries no signature — it records what someone published, but cannot prove who published it",
    };
  }
  if (typeof promise.key_id !== "string" || promise.key_id.trim() === "") {
    return { ok: false, status: "malformed", reason: "refund promise names no key_id" };
  }
  if (promise.key_id.length > 128) {
    return { ok: false, status: "malformed", reason: "refund promise key_id is longer than 128 characters" };
  }
  if (promise.alg !== RECEIPT_ALG) {
    return {
      ok: false,
      status: "malformed",
      reason: `refund promise alg must be ${JSON.stringify(RECEIPT_ALG)}, got ${JSON.stringify(promise.alg)}`,
    };
  }
  const found = await fetchKey(promise.key_id, options);
  if ("error" in found) return found.error;
  const checked = await verifyReceipt(promise as unknown as ReceiptLike, { jwk: found.jwk });
  if (!checked.ok) {
    return {
      ok: false,
      status: checked.status === "unsigned" ? "unsigned" : "tampered",
      reason: checked.reason,
    };
  }
  const bodyError = validateRefundPromise(promise);
  if (bodyError !== null) return { ok: false, status: "malformed", reason: bodyError };
  const typed = promise as unknown as RefundPromise;
  const now = options.now ?? new Date();
  const issued = Date.parse(typed.issued_at);
  if (issued > now.getTime() + 300_000) {
    return {
      ok: false,
      status: "malformed",
      reason: `issued_at ${typed.issued_at} is more than five minutes in the future`,
    };
  }
  if (typed.valid_until !== undefined && Date.parse(typed.valid_until) < now.getTime()) {
    return {
      ok: false,
      status: "expired",
      reason: `promise valid_until ${typed.valid_until} has passed; it no longer covers new payments`,
    };
  }
  if (options.expectedHost !== undefined && !typed.hosts.includes(options.expectedHost.toLowerCase())) {
    return {
      ok: false,
      status: "scope-mismatch",
      reason: `promise hosts (${typed.hosts.join(", ")}) do not include ${options.expectedHost.toLowerCase()}`,
    };
  }
  if (options.expectedPayee !== undefined && !typed.payees.includes(options.expectedPayee.toLowerCase())) {
    return {
      ok: false,
      status: "scope-mismatch",
      reason: `promise payees (${typed.payees.join(", ")}) do not include ${options.expectedPayee.toLowerCase()}`,
    };
  }
  if (options.expectedNetwork !== undefined && !typed.networks.includes(options.expectedNetwork)) {
    return {
      ok: false,
      status: "scope-mismatch",
      reason: `promise networks (${typed.networks.join(", ")}) do not include ${options.expectedNetwork}`,
    };
  }
  if (options.expectedAsset !== undefined && !typed.assets.includes(options.expectedAsset.toLowerCase())) {
    return {
      ok: false,
      status: "scope-mismatch",
      reason: `promise assets (${typed.assets.join(", ")}) do not include ${options.expectedAsset.toLowerCase()}`,
    };
  }
  if (options.expectedScheme !== undefined && typed.schemes !== undefined && !typed.schemes.includes(options.expectedScheme)) {
    return {
      ok: false,
      status: "scope-mismatch",
      reason: `promise schemes (${typed.schemes.join(", ")}) do not include ${options.expectedScheme}`,
    };
  }
  if (options.expectedPath !== undefined) {
    if (!options.expectedPath.startsWith("/")) {
      return {
        ok: false,
        status: "malformed",
        reason: `expectedPath must start with /: ${JSON.stringify(options.expectedPath)}`,
      };
    }
    if (hasUnsafePathSyntax(options.expectedPath)) {
      return {
        ok: false,
        status: "malformed",
        reason: `expectedPath must be a literal path with no dot segments, percent-encoding or duplicate slashes: ${JSON.stringify(options.expectedPath)}`,
      };
    }
    if (typed.paths !== undefined && !pathInScope(typed.paths, options.expectedPath)) {
      return {
        ok: false,
        status: "scope-mismatch",
        reason: `promise paths (${typed.paths.join(", ")}) do not cover ${options.expectedPath}`,
      };
    }
  }
  if (options.expectedAmountAtomic !== undefined && typed.max_amount_atomic !== undefined) {
    if (!/^[0-9]+$/.test(options.expectedAmountAtomic)) {
      return { ok: false, status: "malformed", reason: `expectedAmountAtomic is not an atomic-unit integer string: ${JSON.stringify(options.expectedAmountAtomic)}` };
    }
    if (BigInt(options.expectedAmountAtomic) > BigInt(typed.max_amount_atomic)) {
      return {
        ok: false,
        status: "scope-mismatch",
        reason: `payment amount ${options.expectedAmountAtomic} exceeds promise max_amount_atomic ${typed.max_amount_atomic}`,
      };
    }
  }
  const payload = receiptPayload(typed as unknown as ReceiptLike) as unknown as RefundPromiseBody;
  const digest = await sha256Hex(payload);
  return { ok: true, status: "valid", promise: typed, payload, digest, key_source: found.source };
}
