/**
 * The implicit-flow half of sign-in.
 *
 * Supabase's built-in mailer redirects to the project's `site_url` and, when its template cannot be edited (the free
 * tier cannot template the default provider), it returns the session in the URL **fragment**:
 *
 *   https://vouchguard.app/signin?error=missing-token#access_token=…&refresh_token=…&type=magiclink
 *
 * A fragment is never sent to the server, so `/api/auth/callback` only ever sees `?error=missing-token`. This module is
 * the pure, DOM-free parser the client component uses to read that fragment once, before the address bar is cleaned.
 *
 * Two rules:
 *   1. **Parsing is total.** Anything that is not a fragment carrying tokens is a typed answer, never a throw and never
 *      a value that is passed upstream without a shape check.
 *   2. **No token is ever rendered.** The caller receives the values once, posts them, and drops them; error messages are
 *      fixed sentences keyed by reason, never the token that caused them.
 */

/** A token this app will forward. Supabase access tokens are JWTs; the pattern is base64url plus `.` separators. */
const TOKEN_PATTERN = /^[A-Za-z0-9._~+/=-]{16,4096}$/;

export type FragmentParse =
  | { kind: "none" }
  | { kind: "error"; reason: string }
  | { kind: "tokens"; accessToken: string; refreshToken: string | null };

/** Fixed sentences for the fragment's own failures. No token, no address, no upstream text. */
export function fragmentErrorMessage(reason: string): string {
  if (reason === "missing-token") return "That link carried no sign-in token. Request a new one.";
  if (reason === "invalid-token") return "That link is not valid. Request a new one.";
  if (reason === "rate-limited") return "Too many sign-in attempts. Wait a minute and try again.";
  if (reason === "auth-not-configured") return "Sign-in is not configured on this deployment.";
  if (reason === "auth-unreachable") return "The sign-in service could not be reached. Try again shortly.";
  return "That link has already been used or has expired. Request a new one.";
}

function isToken(value: string | null): value is string {
  return typeof value === "string" && TOKEN_PATTERN.test(value);
}

/**
 * Read `window.location.hash` (or any string beginning with `#`) without trusting it.
 *
 * - `{ kind: "none" }` — no fragment, an ordinary page anchor, or a fragment that mentions neither tokens nor an error.
 * - `{ kind: "error", reason }` — Supabase refused the link (`#error=…`), or the fragment claims to carry a token but
 *   does not carry a well-formed one. `reason` is one of the fixed codes above.
 * - `{ kind: "tokens" }` — a well-formed access token, plus a refresh token only when it is itself well-formed.
 */
export function parseAuthFragment(hash: string | null | undefined): FragmentParse {
  if (typeof hash !== "string") return { kind: "none" };
  let raw = hash.trim();
  if (raw.startsWith("#")) raw = raw.slice(1);
  if (raw.length === 0) return { kind: "none" };

  // Supabase signals a refused link in the fragment too (`#error=access_denied&error_code=otp_expired&…`). The code is
  // mapped to our own fixed reason; the provider's description is never shown.
  if (/(^|&)error(_code|_description)?=/.test(raw)) return { kind: "error", reason: "link-rejected" };

  // A fragment that names the token parameter but has no `=` is malformed, not a page anchor. A fragment that names
  // neither tokens nor an error is just an anchor (`#section`) and is left alone.
  if (!raw.includes("=")) {
    return /access_token|refresh_token|token_hash/.test(raw)
      ? { kind: "error", reason: "invalid-token" }
      : { kind: "none" };
  }

  let params: URLSearchParams;
  try {
    params = new URLSearchParams(raw);
  } catch {
    return { kind: "error", reason: "invalid-token" };
  }

  const accessToken = params.get("access_token");
  if (!accessToken) return { kind: "error", reason: "missing-token" };
  if (!isToken(accessToken)) return { kind: "error", reason: "invalid-token" };
  const refreshToken = params.get("refresh_token");
  return {
    kind: "tokens",
    accessToken,
    refreshToken: isToken(refreshToken) ? refreshToken : null,
  };
}
