/**
 * The developer program and the account layer (#1171, #1631).
 *
 * There is no second account system here. The durable record is an **account created with its
 * first API key**; the key is its credential. SIWE is the optional claim that binds a wallet to
 * the account: a wallet signs one message through the existing `/api/siwe` routes, the session
 * cookie carries that address, and the claim sets `owner_address` on the account row. A key can
 * be created with no session at all, so an agent without a wallet can still hold one.
 *
 * The properties are the public places the project ships to (the same six on the founder dashboard):
 * one owner can hold apps on more than one of them, and each app record is scoped to exactly one.
 */

export const DEVELOPER_PROPERTIES = [
  { id: "paystage.xyz", label: "PayStage", url: "https://paystage.xyz" },
  { id: "402board.com", label: "402board", url: "https://402board.com" },
  { id: "intel402.xyz", label: "intel402", url: "https://intel402.xyz" },
  { id: "the402pump.fun", label: "the402pump", url: "https://the402pump.fun" },
  { id: "vouchguard.app", label: "VouchGuard", url: "https://vouchguard.app" },
  { id: "mint402.xyz", label: "mint402", url: "https://mint402.xyz" },
] as const;

export type DeveloperPropertyId = (typeof DEVELOPER_PROPERTIES)[number]["id"];

export const DEVELOPER_PROPERTY_IDS: readonly DeveloperPropertyId[] = DEVELOPER_PROPERTIES.map(
  (property) => property.id,
);

export const DEFAULT_ACCOUNT_PROPERTY: DeveloperPropertyId = "paystage.xyz";
export const DEFAULT_ACCOUNT_NAME = "api-key";

export function isDeveloperProperty(value: unknown): value is DeveloperPropertyId {
  return typeof value === "string" && (DEVELOPER_PROPERTY_IDS as readonly string[]).includes(value);
}

export function developerProperty(id: string): (typeof DEVELOPER_PROPERTIES)[number] | null {
  return DEVELOPER_PROPERTIES.find((property) => property.id === id) ?? null;
}

export const MAX_APP_NAME_LENGTH = 60;

/**
 * The `+ Create Key` CTA (#1632). This is the copy and the request shape every property's top
 * nav renders — the console header, the board chrome, the arena top bar, intel402's static pages
 * and vouchguard's app. One label string keeps "Create Key" from drifting into "Get API key" on a
 * sibling surface; the request body only ever names the property, never an owner.
 */
export const CREATE_KEY_LABEL = "+ Create Key";
export const CLAIM_KEY_LABEL = "Sign in with Ethereum to claim";
export const KEY_SHOWN_ONCE_NOTE =
  "Copy this key now. It is shown once and is not stored in your browser; only its SHA-256 hash is kept, so it cannot be shown again.";

/** The path the cross-property claim handoff page lives at on the console host (#1632). */
export const CLAIM_PAGE_PATH = "/developers/claim";

/** The JSON body the CTA posts: one property, no owner field. */
export function keyCreateBody(property: DeveloperPropertyId): { property: DeveloperPropertyId } {
  return { property };
}

/** The claim endpoint for an account id; the key itself travels in the Authorization header. */
export function keyClaimPath(id: string): string {
  return `/api/developers/apps/${encodeURIComponent(id)}/claim`;
}

export interface ParsedAppInput {
  property: DeveloperPropertyId;
  name: string;
}

export type AppInputResult =
  | { ok: true; value: ParsedAppInput }
  | { ok: false; error: "invalid_property" | "invalid_name" };

/**
 * Validate an explicit property/name pair. There is deliberately no owner field in the body:
 * the claimed owner comes only from a signed SIWE session or claim, never from input.
 */
export function parseAppInput(input: unknown): AppInputResult {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, error: "invalid_property" };
  }
  const { property, name } = input as Record<string, unknown>;
  if (!isDeveloperProperty(property)) return { ok: false, error: "invalid_property" };
  if (typeof name !== "string") return { ok: false, error: "invalid_name" };
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_APP_NAME_LENGTH) {
    return { ok: false, error: "invalid_name" };
  }
  // Control characters (newlines, tabs, NUL) are not a name; refusing them keeps a record one line.
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return { ok: false, error: "invalid_name" };
  return { ok: true, value: { property, name: trimmed } };
}

/**
 * Validate a key-creation body. A key needs no form: an absent or empty body creates an
 * account on the default property with the default name. Any field that is supplied is still
 * validated, and an owner address in the body is ignored (there is no such input).
 */
export function parseKeyCreateInput(input: unknown): AppInputResult {
  if (input === null || input === undefined) {
    return { ok: true, value: { property: DEFAULT_ACCOUNT_PROPERTY, name: DEFAULT_ACCOUNT_NAME } };
  }
  if (typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, error: "invalid_property" };
  }
  const record = input as Record<string, unknown>;
  const hasProperty = record.property !== undefined;
  const hasName = record.name !== undefined;
  if (!hasProperty && !hasName) {
    return { ok: true, value: { property: DEFAULT_ACCOUNT_PROPERTY, name: DEFAULT_ACCOUNT_NAME } };
  }
  return parseAppInput({
    property: hasProperty ? record.property : DEFAULT_ACCOUNT_PROPERTY,
    name: hasName ? record.name : DEFAULT_ACCOUNT_NAME,
  });
}

export interface MembershipRow {
  address: string;
  created_at: string;
}

export interface DeveloperMember {
  address: string;
  created_at: string;
}

/** The durable account row (#1631). The key hash is never part of a public response. */
export interface DeveloperAccountRow {
  id: string;
  owner_address: string | null;
  property: string;
  name: string;
  key_prefix: string;
  key_hash: string;
  created_at: string;
  claimed_at: string | null;
  rotated_at: string | null;
  revoked_at: string | null;
}

/** Backwards-compatible alias for the #1171 name: the app record is the account record. */
export type DeveloperAppRow = DeveloperAccountRow;

/** The public shape of an account/app record. The key hash never leaves the server. */
export interface DeveloperApp {
  id: string;
  property: string;
  name: string;
  key_prefix: string;
  created_at: string;
  revoked_at: string | null;
  owner_address?: string | null;
  claimed?: boolean;
  rotated_at?: string | null;
}

export function publicApp(row: DeveloperAccountRow): DeveloperApp {
  return {
    id: row.id,
    property: row.property,
    name: row.name,
    key_prefix: row.key_prefix,
    created_at: row.created_at,
    revoked_at: row.revoked_at ?? null,
    owner_address: row.owner_address ?? null,
    claimed: Boolean(row.owner_address),
    rotated_at: row.rotated_at ?? null,
  };
}

export function publicMember(row: MembershipRow): DeveloperMember {
  return { address: row.address.toLowerCase(), created_at: row.created_at };
}

export const APP_KEY_PREFIX = "psk_";

function hex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i]!.toString(16).padStart(2, "0");
  return out;
}

/** A random record id (24 hex characters); unguessable enough that a URL never enumerates another owner's app. */
export function generateAppId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return hex(bytes);
}

/** SHA-256 of a full key, hex encoded. Only this digest is stored. */
export async function hashAppKey(key: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return hex(new Uint8Array(digest));
}

/**
 * Generate an account key. The full key is returned to the caller **once**; only its SHA-256
 * hash is stored, so the database cannot hand it back and a read of the table cannot impersonate
 * an account.
 */
export async function generateAppKey(): Promise<{ key: string; prefix: string; hash: string }> {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const key = `${APP_KEY_PREFIX}${hex(bytes)}`;
  return {
    key,
    prefix: key.slice(0, APP_KEY_PREFIX.length + 8),
    hash: await hashAppKey(key),
  };
}

/** True when a value looks like one of our keys (prefix plus 48 hex characters). */
export function isAppKeyShaped(value: string): boolean {
  return /^psk_[0-9a-f]{48}$/.test(value);
}

/**
 * Read a `Bearer psk_…` credential from an Authorization header. Returns null when no Bearer
 * header is present; returns an invalid marker when a Bearer value starts with `psk_` but is not
 * key-shaped so a typo is refused as a bad key rather than treated as anonymous.
 */
export function bearerAppKeyFromHeader(header: string | null): { state: "absent" } | { state: "malformed" } | { state: "present"; key: string } {
  if (header === null) return { state: "absent" };
  const match = /^\s*Bearer\s+(\S+)\s*$/i.exec(header);
  if (!match) return { state: "absent" };
  const value = match[1]!;
  if (!value.startsWith(APP_KEY_PREFIX)) return { state: "absent" };
  if (!isAppKeyShaped(value)) return { state: "malformed" };
  return { state: "present", key: value };
}

/** Group apps by property in the fixed property order, keeping every property present with an empty list. */
export function groupAppsByProperty(apps: DeveloperApp[]): Array<{
  property: (typeof DEVELOPER_PROPERTIES)[number];
  apps: DeveloperApp[];
}> {
  return DEVELOPER_PROPERTIES.map((property) => ({
    property,
    apps: apps.filter((app) => app.property === property.id),
  }));
}
