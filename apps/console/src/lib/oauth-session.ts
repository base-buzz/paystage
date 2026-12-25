/**
 * The console's OAuth session record and its operator allowlist (#1806).
 *
 * The OAUTH flow seals a JSON record into the SAME `paystage_siwe_session` cookie SIWE uses. A SIWE
 * session payload is still a bare `0x` address, so old cookies and every existing reader keep working;
 * an OAuth payload is this versioned record. `parseConsoleSession` is the one parser both the gate and
 * the session probe use.
 */
import type { OAuthProvider, OAuthUserRecord } from "@paystage/siwe/oauth";
import { isOAuthProvider } from "@paystage/siwe/oauth";

export interface OAuthConsoleSessionRecord extends OAuthUserRecord {
  v: 1;
  kind: "oauth";
  iat: number;
}

export type ConsoleSession =
  | { kind: "wallet"; address: string }
  | { kind: "oauth"; record: OAuthConsoleSessionRecord };

/** The sealed payload for an OAuth sign-in. */
export function oauthSessionPayload(identity: OAuthUserRecord, nowMs = Date.now()): string {
  const record: OAuthConsoleSessionRecord = {
    v: 1,
    kind: "oauth",
    userId: identity.userId,
    provider: identity.provider,
    subject: identity.subject,
    email: identity.email,
    displayName: identity.displayName,
    avatarUrl: identity.avatarUrl,
    iat: Math.floor(nowMs / 1000),
  };
  return JSON.stringify(record);
}

export function parseConsoleSession(payload: string): ConsoleSession | null {
  const trimmed = payload.trim();
  if (/^0x[0-9a-fA-F]{40}$/.test(trimmed)) {
    return { kind: "wallet", address: trimmed.toLowerCase() };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload) as unknown;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const body = parsed as Record<string, unknown>;
  if (body.v !== 1 || body.kind !== "oauth") return null;
  if (!isOAuthProvider(body.provider)) return null;
  if (typeof body.userId !== "string" || body.userId.length === 0) return null;
  if (typeof body.subject !== "string" || body.subject.length === 0) return null;
  if (typeof body.email !== "string" && body.email !== null) return null;
  if (typeof body.displayName !== "string" && body.displayName !== null) return null;
  if (typeof body.avatarUrl !== "string" && body.avatarUrl !== null) return null;
  if (typeof body.iat !== "number" || !Number.isFinite(body.iat)) return null;
  return {
    kind: "oauth",
    record: {
      v: 1,
      kind: "oauth",
      userId: body.userId,
      provider: body.provider as OAuthProvider,
      subject: body.subject,
      email: body.email,
      displayName: body.displayName,
      avatarUrl: body.avatarUrl,
      iat: body.iat,
    },
  };
}

/**
 * `SIFT_OPERATOR_IDENTITIES` is the OAuth identity allowlist beside `SIFT_OPERATOR_ADDRESSES`.
 * Comma-separated entries: `google:<subject>`, `apple:<subject>`, `github:<subject>`,
 * `email:<address>`, or `user:<supabase-user-id>`. Empty means no OAuth operator is allowed.
 */
export function operatorIdentities(env: Record<string, string | undefined> = process.env): string[] {
  return (env.SIFT_OPERATOR_IDENTITIES ?? "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter((value) => value.length > 0);
}

export function oauthIdentityAllowlisted(record: OAuthConsoleSessionRecord, env: Record<string, string | undefined> = process.env): boolean {
  const allowlist = operatorIdentities(env);
  if (allowlist.length === 0) return false;
  const keys = new Set<string>([
    `${record.provider}:${record.subject}`.toLowerCase(),
    `user:${record.userId}`.toLowerCase(),
    ...(record.email ? [`email:${record.email}`.toLowerCase()] : []),
  ]);
  return allowlist.some((entry) => keys.has(entry));
}
