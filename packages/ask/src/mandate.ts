/**
 * A real signed mandate, in the same envelope format as `@paystage/mandate`.
 *
 * The package has **no runtime dependency** so it imports in a browser bundle, a plain Node agent and
 * a serverless handler without dragging `node:fs` in through `@paystage/policy`. The envelope format
 * is therefore implemented here and guarded by `tests/mandate.test.ts`, which cross-checks issuance
 * and verification against `@paystage/mandate` (a devDependency) in both directions: a mandate
 * issued here must verify there, and one issued there must verify here.
 *
 * Scheme: ES256 (ECDSA P-256 + SHA-256), canonical JSON with recursively sorted keys, base64url raw
 * `r||s`, and a published `kid`. A mandate is a permission, not a payment; issuing one moves no money
 * and the card never signs for the person — the issuer endpoint or the principal's wallet does.
 */
import {
  AskError,
  addPeriod,
  parseAsk,
  periodSeconds,
  type Ask,
  type AskInput,
  type MandateIssuanceOptions,
} from "./types.js";

export const MANDATE_VERSION = 1;
export const MANDATE_ALG = "ECDSA-P256-SHA256";
export const MANDATE_KEY_ID = "paystage-receipt-v1";
export const MANDATE_SERIAL_PREFIX = "vch_";

export interface MandateScope {
  per_payment: string;
  window_amount: string;
  window_seconds: number;
  allowed_payees?: string[];
}

export interface Mandate {
  v: number;
  serial: string;
  principal: string;
  agent: string;
  scope: MandateScope;
  issued_at: string;
  expires_at: string;
  revocable: boolean;
  kid: string;
  signature: string;
}

export type MandatePayload = Omit<Mandate, "kid" | "signature">;

export interface Revocation {
  v: number;
  serial: string;
  revoked_at: string;
  reason?: string;
  kid: string;
  signature: string;
}

export type RevocationPayload = Omit<Revocation, "kid" | "signature">;

export interface JwkLike {
  kty?: string;
  crv?: string;
  x?: string;
  y?: string;
  kid?: string;
  use?: string;
  alg?: string;
  [key: string]: unknown;
}

export interface IssueInput {
  principal: string;
  agent: string;
  scope: MandateScope;
  serial?: string;
  issued_at?: string | Date;
  expires_at: string | Date;
  revocable?: boolean;
}

export interface IssueOptions {
  signingKeyPkcs8B64?: string;
  kid?: string;
  now?: Date;
  privateKey?: CryptoKey;
}

export type MandateVerifyStatus =
  | "unsigned"
  | "expired"
  | "tampered"
  | "unknown-kid"
  | "revoked"
  | "malformed";

export interface MandateVerification {
  ok: boolean;
  status?: MandateVerifyStatus;
  reason?: string;
  mandate?: Mandate;
}

export interface VerifyOptions {
  jwk?: JwkLike;
  keys?: readonly JwkLike[];
  revocations?: readonly Revocation[];
  now?: Date;
}

export type MandateForAskVerification =
  | { ok: true; mandate: Mandate }
  | { ok: false; status: MandateVerifyStatus | "scope-mismatch"; reason: string };

const webcrypto = globalThis.crypto;
const SIGNATURE_FIELDS = new Set(["kid", "signature"]);
const DECIMAL_RE = /^\d+(?:\.\d+)?$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function base64Url(bytes: ArrayBuffer): string {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(value: string): Uint8Array {
  return Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
}

/** JSON with recursively sorted keys and no insignificant whitespace — the receipt scheme's rule. */
export function canonicalize(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v)}`).join(",")}}`;
}

export function mandatePayload(mandate: Mandate): MandatePayload {
  const payload: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(mandate)) {
    if (!SIGNATURE_FIELDS.has(key)) payload[key] = value;
  }
  return payload as unknown as MandatePayload;
}

export function revocationPayload(revocation: Revocation): RevocationPayload {
  const payload: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(revocation)) {
    if (!SIGNATURE_FIELDS.has(key)) payload[key] = value;
  }
  return payload as unknown as RevocationPayload;
}

export function generateSerial(): string {
  const bytes = new Uint8Array(16);
  webcrypto.getRandomValues(bytes);
  return `${MANDATE_SERIAL_PREFIX}${base64Url(bytes.buffer)}`;
}

async function signingKey(pkcs8B64: string): Promise<CryptoKey> {
  const raw = Uint8Array.from(atob(pkcs8B64), (ch) => ch.charCodeAt(0));
  return webcrypto.subtle.importKey("pkcs8", raw, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
}

async function signPayload(key: CryptoKey, payload: unknown): Promise<string> {
  const signature = await webcrypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    new TextEncoder().encode(canonicalize(payload)),
  );
  return base64Url(signature);
}

function validateScope(scope: unknown): string | null {
  if (!isRecord(scope)) return "scope is not an object";
  if (typeof scope.per_payment !== "string" || !DECIMAL_RE.test(scope.per_payment)) {
    return `scope.per_payment is not a decimal string: ${JSON.stringify(scope.per_payment)}`;
  }
  if (typeof scope.window_amount !== "string" || !DECIMAL_RE.test(scope.window_amount)) {
    return `scope.window_amount is not a decimal string: ${JSON.stringify(scope.window_amount)}`;
  }
  if (
    typeof scope.window_seconds !== "number" ||
    !Number.isInteger(scope.window_seconds) ||
    scope.window_seconds <= 0
  ) {
    return `scope.window_seconds is not a positive integer: ${JSON.stringify(scope.window_seconds)}`;
  }
  if (scope.allowed_payees !== undefined) {
    if (!Array.isArray(scope.allowed_payees) || scope.allowed_payees.length === 0) {
      return "scope.allowed_payees is present but is not a non-empty array";
    }
    if (scope.allowed_payees.some((payee) => typeof payee !== "string" || payee.trim() === "")) {
      return "scope.allowed_payees contains a value that is not a non-empty address string";
    }
  }
  return null;
}

function validateBody(value: Record<string, unknown>): string | null {
  if (value.v !== MANDATE_VERSION) {
    return `unsupported mandate version ${JSON.stringify(value.v)} (this verifier understands ${MANDATE_VERSION})`;
  }
  if (typeof value.serial !== "string" || value.serial.trim() === "") return "serial is not a non-empty string";
  if (typeof value.principal !== "string" || value.principal.trim() === "") {
    return "principal is not a non-empty string";
  }
  if (typeof value.agent !== "string" || value.agent.trim() === "") return "agent is not a non-empty string";
  const scopeError = validateScope(value.scope);
  if (scopeError !== null) return scopeError;
  if (typeof value.issued_at !== "string" || Number.isNaN(Date.parse(value.issued_at))) {
    return `issued_at is not a parseable timestamp: ${JSON.stringify(value.issued_at)}`;
  }
  if (typeof value.expires_at !== "string" || Number.isNaN(Date.parse(value.expires_at))) {
    return `expires_at is not a parseable timestamp: ${JSON.stringify(value.expires_at)}`;
  }
  if (typeof value.revocable !== "boolean") return "revocable is not a boolean";
  return null;
}

function toIso(value: string | Date | undefined, fallback: Date): string {
  const date = value === undefined ? fallback : value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new AskError("invalid-mandate", `not a parseable timestamp: ${JSON.stringify(value)}`);
  return date.toISOString();
}

/** Issue a signed mandate. Refuses `agent === principal`. */
export async function issue(input: IssueInput, options: IssueOptions): Promise<Mandate> {
  if (typeof input.principal !== "string" || input.principal.trim() === "") {
    throw new AskError("invalid-mandate", "principal must be a non-empty identity string");
  }
  if (typeof input.agent !== "string" || input.agent.trim() === "") {
    throw new AskError("invalid-mandate", "agent must be a non-empty identity string");
  }
  if (input.agent.trim().toLowerCase() === input.principal.trim().toLowerCase()) {
    throw new AskError(
      "invalid-mandate",
      "agent equals principal: a mandate whose agent is its own principal is a permission slip the agent wrote for itself, not an authority granted by someone else",
    );
  }
  const scopeError = validateScope(input.scope);
  if (scopeError !== null) throw new AskError("invalid-mandate", `invalid mandate scope: ${scopeError}`);

  const now = options.now ?? new Date();
  const issuedAt = toIso(input.issued_at, now);
  const expiresAt = toIso(input.expires_at, now);
  if (Date.parse(expiresAt) <= Date.parse(issuedAt)) {
    throw new AskError("invalid-mandate", `expires_at ${expiresAt} must be after issued_at ${issuedAt}`);
  }

  const serial = input.serial ?? generateSerial();
  if (typeof serial !== "string" || serial.trim() === "") {
    throw new AskError("invalid-mandate", "serial must be a non-empty string");
  }

  const payload: MandatePayload = {
    v: MANDATE_VERSION,
    serial,
    principal: input.principal,
    agent: input.agent,
    scope: input.scope,
    issued_at: issuedAt,
    expires_at: expiresAt,
    revocable: input.revocable ?? true,
  };

  if (options.privateKey === undefined && !options.signingKeyPkcs8B64) {
    throw new AskError("invalid-mandate", "issue() needs a signing key: pass signingKeyPkcs8B64 (or privateKey in tests)");
  }
  const key = options.privateKey ?? (await signingKey(options.signingKeyPkcs8B64 as string));
  const signature = await signPayload(key, payload);
  return { ...payload, kid: options.kid ?? MANDATE_KEY_ID, signature };
}

function usableKey(key: JwkLike): boolean {
  return key.kty === "EC" && String(key.crv) === "P-256" && (key.alg === undefined || key.alg === "ES256");
}

function selectKey(kid: string, options: VerifyOptions): JwkLike | undefined {
  if (options.jwk !== undefined) {
    if (options.jwk.kid !== undefined && String(options.jwk.kid) !== kid) return undefined;
    return options.jwk;
  }
  const keys = options.keys ?? [];
  return keys.find((key) => key.kid === kid) ?? (keys.length === 1 && keys[0].kid === undefined ? keys[0] : undefined);
}

async function signatureValid(payload: unknown, signature: string, jwk: JwkLike): Promise<boolean> {
  const key = await webcrypto.subtle.importKey(
    "jwk",
    jwk as unknown as JsonWebKey,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  );
  const bytes = base64UrlToBytes(signature);
  const exact = new Uint8Array(bytes.length);
  exact.set(bytes);
  return webcrypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    exact,
    new TextEncoder().encode(canonicalize(payload)),
  );
}

function validateRevocation(value: unknown): string | null {
  if (!isRecord(value)) return "revocation is not an object";
  if (value.v !== MANDATE_VERSION) return `unsupported revocation version ${JSON.stringify(value.v)}`;
  if (typeof value.serial !== "string" || value.serial.trim() === "") return "revocation serial is not a non-empty string";
  if (typeof value.revoked_at !== "string" || Number.isNaN(Date.parse(value.revoked_at))) {
    return `revoked_at is not a parseable timestamp: ${JSON.stringify(value.revoked_at)}`;
  }
  if (value.reason !== undefined && typeof value.reason !== "string") return "revocation reason is not a string";
  return null;
}

/** Verify a mandate offline. Never throws; an unverifiable mandate is never reported as valid. */
export async function verifyMandate(mandate: unknown, options: VerifyOptions = {}): Promise<MandateVerification> {
  try {
    if (!isRecord(mandate)) return { ok: false, status: "malformed", reason: "mandate is not an object" };
    if (mandate.v !== undefined && mandate.v !== MANDATE_VERSION) {
      return {
        ok: false,
        status: "malformed",
        reason: `unsupported mandate version ${JSON.stringify(mandate.v)} (this verifier understands ${MANDATE_VERSION})`,
      };
    }
    if (typeof mandate.signature !== "string" || mandate.signature.length === 0) {
      return {
        ok: false,
        status: "unsigned",
        reason: "mandate carries no signature — it records what someone wrote, but cannot prove the principal granted it",
      };
    }
    const bodyError = validateBody(mandate);
    if (bodyError !== null) return { ok: false, status: "malformed", reason: bodyError };

    const kid = mandate.kid;
    if (typeof kid !== "string" || kid.trim() === "") {
      return {
        ok: false,
        status: "unknown-kid",
        reason: "mandate names no kid, so no published key can be selected and the signature cannot be checked",
      };
    }
    const jwk = selectKey(kid, options);
    if (jwk === undefined) {
      return {
        ok: false,
        status: "unknown-kid",
        reason: `the supplied key set has no key with kid ${JSON.stringify(kid)} — an unverifiable mandate is not a valid one`,
      };
    }
    if (!usableKey(jwk)) {
      return {
        ok: false,
        status: "unknown-kid",
        reason: `the key for kid ${JSON.stringify(kid)} is not an ES256 (P-256) key`,
      };
    }

    let valid: boolean;
    try {
      valid = await signatureValid(mandatePayload(mandate as unknown as Mandate), mandate.signature, jwk);
    } catch {
      return { ok: false, status: "tampered", reason: "signature is not valid base64url or could not be checked" };
    }
    if (!valid) {
      return {
        ok: false,
        status: "tampered",
        reason: "signature does not match the payload — the mandate was altered or was signed by a different key",
      };
    }

    const revocations = options.revocations ?? [];
    const matching = revocations.filter((revocation) => isRecord(revocation) && revocation.serial === mandate.serial);
    for (const revocation of matching) {
      const revocationError = validateRevocation(revocation);
      if (revocationError !== null) {
        return {
          ok: false,
          status: "tampered",
          reason: `a revocation statement for serial ${String(mandate.serial)} is malformed (${revocationError}); refusing to read the mandate as live`,
        };
      }
      const revocationKid = revocation.kid;
      const revocationKey =
        typeof revocationKid === "string" ? selectKey(revocationKid, options) : undefined;
      if (revocationKey === undefined || typeof revocation.signature !== "string") {
        return {
          ok: false,
          status: "tampered",
          reason: `a revocation statement for serial ${String(mandate.serial)} cannot be verified against the supplied key set; refusing to read the mandate as live`,
        };
      }
      let revocationValid: boolean;
      try {
        revocationValid = await signatureValid(
          revocationPayload(revocation as unknown as Revocation),
          revocation.signature,
          revocationKey,
        );
      } catch {
        revocationValid = false;
      }
      if (!revocationValid) {
        return {
          ok: false,
          status: "tampered",
          reason: `a revocation statement for serial ${String(mandate.serial)} is not validly signed; refusing to read the mandate as live`,
        };
      }
      return {
        ok: false,
        status: "revoked",
        reason: `serial ${String(mandate.serial)} was revoked at ${String(revocation.revoked_at)}`,
      };
    }

    const now = options.now ?? new Date();
    const expiresAt = Date.parse(String(mandate.expires_at));
    if (now.getTime() > expiresAt) {
      const expiredBy = Math.round((now.getTime() - expiresAt) / 1000);
      return {
        ok: false,
        status: "expired",
        reason: `mandate expired ${expiredBy}s ago (${String(mandate.expires_at)}) — ask the principal for a fresh mandate`,
      };
    }

    return { ok: true, mandate: mandate as unknown as Mandate };
  } catch (error) {
    return {
      ok: false,
      status: "malformed",
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Issue a real mandate for an ask's period approval.
 *
 * The mandate's scope is the ask's own promise: `per_payment` is the per-purchase price, the rolling
 * window is the period cap and its seconds, and `allowed_payees` pins the seller's payee when known.
 * `principal` and `agent` are required identities; they must differ (the same refusal `@paystage/mandate`
 * makes).
 */
export async function issueMandateForAsk(
  askLike: Ask | AskInput,
  options: MandateIssuanceOptions,
): Promise<Mandate> {
  const ask: Ask = parseAsk(askLike, { now: options.now });
  const now = options.now ?? new Date();
  const expiresAt = ask.grant.expiresAt || addPeriod(ask.presentedAt, ask.grant.period);
  const scope: MandateScope = {
    per_payment: ask.price.amount,
    window_amount: ask.grant.cap,
    window_seconds: periodSeconds(ask.grant.period),
  };
  if (ask.seller.payee) scope.allowed_payees = [ask.seller.payee];
  return issue(
    {
      principal: options.principal,
      agent: options.agent,
      scope,
      serial: options.serial,
      issued_at: now,
      expires_at: expiresAt,
      revocable: options.revocable,
    },
    {
      signingKeyPkcs8B64: options.signingKeyPkcs8B64,
      privateKey: options.privateKey,
      kid: options.kid,
      now,
    },
  );
}

/** Verify a mandate's signature and check that its scope is the ask the person approved. */
export async function verifyMandateForAsk(
  mandate: unknown,
  askLike: Ask | AskInput,
  options: VerifyOptions & { now?: Date } = {},
): Promise<MandateForAskVerification> {
  const ask: Ask = parseAsk(askLike, { now: options.now });
  const result = await verifyMandate(mandate, options);
  if (!result.ok || result.mandate === undefined) {
    return {
      ok: false,
      status: result.status ?? "malformed",
      reason: result.reason ?? "mandate could not be verified",
    };
  }
  const scope = result.mandate.scope;
  const expectedWindow = periodSeconds(ask.grant.period);
  if (
    scope.per_payment !== ask.price.amount ||
    scope.window_amount !== ask.grant.cap ||
    scope.window_seconds !== expectedWindow ||
    result.mandate.expires_at !== ask.grant.expiresAt
  ) {
    return {
      ok: false,
      status: "scope-mismatch",
      reason:
        "the mandate's scope does not match the ask: per_payment, window_amount, window_seconds and expires_at must be the approved promise",
    };
  }
  if (ask.seller.payee) {
    const allowed = scope.allowed_payees ?? [];
    if (!allowed.some((payee) => payee.toLowerCase() === ask.seller.payee?.toLowerCase())) {
      return {
        ok: false,
        status: "scope-mismatch",
        reason: `the mandate does not pin the ask's payee ${ask.seller.payee}`,
      };
    }
  }
  return { ok: true, mandate: result.mandate };
}
