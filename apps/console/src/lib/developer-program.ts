/**
 * The developer program — membership and app records (#1171).
 *
 * There is no second account system here. SIWE is the identity: a wallet signs one message through
 * the existing `/api/siwe` routes, the session cookie carries that address, and the server stores
 * the membership row against the address. A second contact field would be a password by another name.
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

export function isDeveloperProperty(value: unknown): value is DeveloperPropertyId {
  return typeof value === "string" && (DEVELOPER_PROPERTY_IDS as readonly string[]).includes(value);
}

export function developerProperty(id: string): (typeof DEVELOPER_PROPERTIES)[number] | null {
  return DEVELOPER_PROPERTIES.find((property) => property.id === id) ?? null;
}

export const MAX_APP_NAME_LENGTH = 60;

export interface ParsedAppInput {
  property: DeveloperPropertyId;
  name: string;
}

export type AppInputResult =
  | { ok: true; value: ParsedAppInput }
  | { ok: false; error: "invalid_property" | "invalid_name" };

/**
 * Validate the two fields an app record has. There is deliberately no contact/owner field in the
 * body: the owner comes only from the sealed SIWE session cookie.
 */
export function parseAppInput(input: unknown): AppInputResult {
  if (input === null || typeof input !== "object") return { ok: false, error: "invalid_property" };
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

export interface MembershipRow {
  address: string;
  created_at: string;
}

export interface DeveloperMember {
  address: string;
  created_at: string;
}

export interface DeveloperAppRow {
  id: string;
  address: string;
  property: string;
  name: string;
  key_prefix: string;
  key_hash: string;
  created_at: string;
  revoked_at: string | null;
}

/** The public shape of an app record. The key hash and the owner address never leave the server. */
export interface DeveloperApp {
  id: string;
  property: string;
  name: string;
  key_prefix: string;
  created_at: string;
  revoked_at: string | null;
}

export function publicApp(row: DeveloperAppRow): DeveloperApp {
  return {
    id: row.id,
    property: row.property,
    name: row.name,
    key_prefix: row.key_prefix,
    created_at: row.created_at,
    revoked_at: row.revoked_at ?? null,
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

/**
 * Generate an app key. The full key is returned to the caller **once**; only its SHA-256 hash is
 * stored, so the database cannot hand it back and a read of the table cannot impersonate an app.
 */
export async function generateAppKey(): Promise<{ key: string; prefix: string; hash: string }> {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const key = `${APP_KEY_PREFIX}${hex(bytes)}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return {
    key,
    prefix: key.slice(0, APP_KEY_PREFIX.length + 8),
    hash: hex(new Uint8Array(digest)),
  };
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
