/**
 * The page-view URL contract (#991), shared by the browser beacon and the server so the two cannot drift.
 *
 * A page view may carry two URLs besides its path:
 *
 * - `destination` — the page the visitor landed on (`window.location.origin + pathname`).
 * - `referrer` — the page that sent them, when it is one of **our own** properties.
 *
 * Both are optional. Both are stored only in the canonical shape `https://host/path`: **the query string and the
 * fragment are removed before the value is sent or accepted.** A query is where campaign tokens, session ids and
 * personal data hide, and none of it is needed to answer "which property sent this visitor".
 *
 * The host must be HTTPS and either the origin serving the beacon or one of the project's own domains. Anything
 * else — `javascript:`, `//evil.example`, an unknown host, an oversized string, a URL with credentials — is refused
 * outright, the same way `isValidPageviewPath` refuses a bad path. `http:` is refused rather than silently upgraded
 * to `https:`: every property is HTTPS, and rewriting the scheme would store a URL nobody visited.
 *
 * **Nothing in this file may import `server-only`.** The beacon runs in the browser and needs the same host list.
 */

/** The whole stored URL, not just the path: enough for any property page and nothing pathological. */
export const PAGEVIEW_URL_MAX_LENGTH = 500;

/**
 * The project's own hosts. `www.` is stripped before the check, so it is not listed twice. Hosts are lowercased by
 * `new URL`; a trailing dot is stripped here for symmetry.
 */
export const PROPERTY_HOSTS = [
  "paystage.xyz",
  "402board.com",
  "402board.xyz",
  "vouchguard.app",
  "intel402.xyz",
  "the402pump.fun",
  "mint402.xyz",
  "sift402.com",
] as const;

/** `WWW.PayStage.xyz.` → `paystage.xyz`, so two spellings of one property cannot split a count. */
export function canonicalPageviewHost(hostname: string): string {
  const lower = hostname.toLowerCase().replace(/\.+$/, "");
  return lower.startsWith("www.") ? lower.slice(4) : lower;
}

export function isKnownPropertyHost(hostname: string): boolean {
  const host = canonicalPageviewHost(hostname);
  return (PROPERTY_HOSTS as readonly string[]).includes(host);
}

export interface PageviewUrlResult {
  /** `false` means the value was supplied and is not acceptable: the whole event is refused. */
  ok: boolean;
  /** `null` means the value was absent (or empty), which is valid — both columns are nullable. */
  url: string | null;
}

/**
 * Parse one optional page-view URL.
 *
 * `selfHost` is the host of the request that carried the beacon, so a page always counts its own origin as valid even
 * when it is a preview host. It is not an allowlist bypass: the scheme, length, credential and control-character
 * rules still apply.
 */
export function parsePageviewUrl(value: unknown, selfHost?: string | null): PageviewUrlResult {
  if (value === null || value === undefined || value === "") return { ok: true, url: null };
  if (typeof value !== "string") return { ok: false, url: null };
  if (value.length > PAGEVIEW_URL_MAX_LENGTH) return { ok: false, url: null };
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) return { ok: false, url: null };

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return { ok: false, url: null };
  }

  if (parsed.protocol !== "https:") return { ok: false, url: null };
  // `https://user:pass@host/` is a credential in a tracking field. Refuse it rather than strip it silently.
  if (parsed.username !== "" || parsed.password !== "") return { ok: false, url: null };

  const host = canonicalPageviewHost(parsed.hostname);
  const self = selfHost ? canonicalPageviewHost(selfHost) : null;
  if (host !== self && !isKnownPropertyHost(host)) return { ok: false, url: null };

  // No search, no hash, no default port. `pathname` is already percent-encoded and normalised by `URL`.
  const port = parsed.port === "" ? "" : `:${parsed.port}`;
  return { ok: true, url: `https://${host}${port}${parsed.pathname}` };
}
