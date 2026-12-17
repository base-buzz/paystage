/**
 * A signed revocation statement for one VouchGuard pass (#1306).
 *
 * A revoke is not a UI toggle: it is a statement that names the pass serial, its owner and the instant
 * authority ends, signed by the deployment so the record cannot be edited into a different time or owner.
 * The hosted mandate store has its own ES256 revocation statement; this is the VouchGuard pass row's
 * equivalent (`vouchguard_passes` has no mandate serial yet — #1111 owns that link).
 *
 * The signature is HMAC-SHA-256 over canonical JSON (recursively sorted keys, matching the receipt and
 * mandate canonicalisation). The key is a server secret, never sent to the browser. The payload includes
 * `owner` so a statement minted for one account cannot be replayed against another account's pass, and
 * `serial` so a statement for one pass cannot be replayed against a sibling. The verifier is exported so
 * tests (and any future reader of the stored `revocation_statement` column) can check a statement without
 * trusting the writer.
 */

export const REVOCATION_STATEMENT_VERSION = 1 as const;
export const REVOCATION_STATEMENT_KIND = "vouchguard.pass.revocation" as const;
export const REVOCATION_SIGNING_KID = "vouchguard-hmac-sha256-v1";

export interface RevocationStatementPayload {
  v: typeof REVOCATION_STATEMENT_VERSION;
  kind: typeof REVOCATION_STATEMENT_KIND;
  /** The pass row id (its serial). */
  serial: string;
  /** The signed-in owner: the Supabase user id or the lower-cased holder wallet address. */
  owner: string;
  /** The exact instant authority ended, ISO 8601 UTC. */
  revoked_at: string;
  reason?: string;
}

export interface RevocationStatement extends RevocationStatementPayload {
  kid: string;
  signature: string;
}

export interface RevocationStatementInput {
  serial: string;
  owner: string;
  revokedAt?: string | Date;
  reason?: string;
}

export interface RevocationOption {
  secret: string;
  now?: Date;
}

/** The env names that may carry the statement-signing key, in the order a deployment would set them. */
export const REVOCATION_KEY_ENV_NAMES = [
  "VOUCHGUARD_REVOCATION_KEY",
  "SIWE_SESSION_SECRET",
  "VOUCHGUARD_EMAIL_SALT",
  "SURVEY_IP_SALT",
] as const;

/**
 * Resolve the server-side signing secret. A dedicated key wins; the existing session/salt secrets are
 * the fallback so VouchGuard can ship without the operator creating another credential. Empty values
 * are skipped and no key means the caller must refuse by name rather than emit an unsigned statement.
 */
export function readRevocationSigningKey(env: Record<string, string | undefined> = process.env): string | null {
  for (const name of REVOCATION_KEY_ENV_NAMES) {
    const value = env[name];
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return null;
}

/** Deterministic JSON: object keys sorted at every level, so signer and verifier hash the same bytes. */
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys
    .filter((key) => record[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(",")}}`;
}

function payloadOf(statement: RevocationStatement): RevocationStatementPayload {
  const payload: RevocationStatementPayload = {
    v: statement.v,
    kind: statement.kind,
    serial: statement.serial,
    owner: statement.owner,
    revoked_at: statement.revoked_at,
  };
  if (statement.reason !== undefined) payload.reason = statement.reason;
  return payload;
}

function toHex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function fromHex(text: string): Uint8Array | null {
  if (text.length === 0 || text.length % 2 !== 0 || /[^0-9a-f]/i.test(text)) return null;
  const bytes = new Uint8Array(text.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = parseInt(text.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

async function hmacKey(secret: string, usages: KeyUsage[]): Promise<CryptoKey> {
  return globalThis.crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    usages,
  );
}

function parseInstant(value: string | Date | undefined, fallback: Date): string {
  const date = value === undefined ? fallback : value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`not a parseable timestamp: ${JSON.stringify(value)}`);
  return date.toISOString();
}

/** Sign one statement. Callers must pass a non-empty server secret; no unsigned fallback exists. */
export async function signRevocationStatement(
  input: RevocationStatementInput,
  options: RevocationOption,
): Promise<RevocationStatement> {
  const secret = String(options.secret ?? "").trim();
  if (!secret) throw new Error("a revocation signing secret is required");
  const serial = typeof input?.serial === "string" ? input.serial.trim() : "";
  const owner = typeof input?.owner === "string" ? input.owner.trim().toLowerCase() : "";
  if (!serial) throw new Error("a revocation statement needs a pass serial");
  if (!owner) throw new Error("a revocation statement needs an owner");
  const now = options.now ?? new Date();
  const revokedAt = parseInstant(input.revokedAt, now);
  const payload: RevocationStatementPayload = {
    v: REVOCATION_STATEMENT_VERSION,
    kind: REVOCATION_STATEMENT_KIND,
    serial,
    owner,
    revoked_at: revokedAt,
  };
  if (typeof input.reason === "string" && input.reason.trim() !== "") payload.reason = input.reason.trim();

  const key = await hmacKey(secret, ["sign"]);
  const signature = await globalThis.crypto.subtle.sign("HMAC", key, new TextEncoder().encode(canonicalJson(payload)));
  return {
    ...payload,
    kid: REVOCATION_SIGNING_KID,
    signature: toHex(signature),
  };
}

/**
 * Check a statement's shape and signature. Returns false for a tampered payload, a wrong key, a
 * malformed statement or an unknown kind/version — the caller must never treat false as "fine".
 */
export async function verifyRevocationStatement(
  statement: unknown,
  options: { secret: string },
): Promise<boolean> {
  const secret = String(options?.secret ?? "").trim();
  if (!secret || !statement || typeof statement !== "object") return false;
  const candidate = statement as Partial<RevocationStatement>;
  if (candidate.v !== REVOCATION_STATEMENT_VERSION) return false;
  if (candidate.kind !== REVOCATION_STATEMENT_KIND) return false;
  if (candidate.kid !== REVOCATION_SIGNING_KID) return false;
  if (typeof candidate.serial !== "string" || candidate.serial.trim() === "") return false;
  if (typeof candidate.owner !== "string" || candidate.owner.trim() === "") return false;
  if (typeof candidate.revoked_at !== "string" || !Number.isFinite(Date.parse(candidate.revoked_at))) return false;
  if (candidate.reason !== undefined && typeof candidate.reason !== "string") return false;
  if (typeof candidate.signature !== "string") return false;
  const signature = fromHex(candidate.signature);
  if (!signature) return false;

  const payload = payloadOf(candidate as RevocationStatement);
  try {
    const key = await hmacKey(secret, ["verify"]);
    return await globalThis.crypto.subtle.verify(
      "HMAC",
      key,
      signature,
      new TextEncoder().encode(canonicalJson(payload)),
    );
  } catch {
    return false;
  }
}
