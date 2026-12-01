/**
 * The one rule a stranger's URL has to pass before we touch it (#599).
 *
 * `/list` asks an anonymous visitor for a project URL and the site then makes a server-side request to it.
 * That is an SSRF surface: without a check, `http://169.254.169.254/latest/meta-data/` from a browser becomes
 * a request from our Cloudflare Worker to whatever network it can reach. So the URL is validated as data
 * before any fetch: https only, a public host only, no credentials, and short enough to store.
 *
 * Deliberately pure and dependency-free — no `node:net`, no DNS. Name resolution happens after this returns,
 * and a hostname that resolves to a private address is the probe's problem (it can only fail closed), not this
 * function's. Unknown means rejected: a URL we cannot classify is a URL we do not fetch.
 */

export type SubmitUrlResult = { ok: true; url: string } | { ok: false; reason: string };

/** Keeps a submission inside a Supabase `text` row and inside what a human will ever read. */
export const MAX_SUBMIT_URL_LENGTH = 200;

/** IPv4 dotted quad, or null. Rejects leading zeros (`010.0.0.1`) which some parsers read as octal. */
function parseIPv4(hostname: string): number[] | null {
  const parts = hostname.split(".");
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    if (part.length > 1 && part.startsWith("0")) return null;
    const value = Number(part);
    if (value > 255) return null;
    octets.push(value);
  }
  return octets;
}

function isPrivateIPv4([a, b]: number[]): boolean {
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // loopback
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 169 && b === 254) return true; // link-local, incl. cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT 100.64.0.0/10
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking 198.18.0.0/15
  if (a >= 224) return true; // multicast and reserved
  return false;
}

/** IPv6, including the IPv4-mapped and IPv4-compatible forms that would otherwise slip through. */
function isPrivateIPv6(bare: string): boolean {
  const host = bare.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "::1" || host === "::") return true;
  const mapped = host.match(/^::(?:ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mapped) {
    const v4 = parseIPv4(mapped[1]);
    return v4 ? isPrivateIPv4(v4) : true;
  }
  // Unique-local fc00::/7 and link-local fe80::/10.
  if (/^f[cd][0-9a-f]{2}:/.test(host)) return true;
  if (/^fe[89ab][0-9a-f]:/.test(host)) return true;
  return false;
}

/** Every way a host can name this network or the loopback interface. */
function isPrivateHost(hostname: string): boolean {
  const host = hostname.replace(/\.$/, "").toLowerCase();
  if (!host) return true;
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "localhost.localdomain" || host.endsWith(".local")) return true;
  if (host.includes(":")) return isPrivateIPv6(host);
  const v4 = parseIPv4(host);
  if (v4) return isPrivateIPv4(v4);
  // A bare label like `intranet` is not a public FQDN — require a dot, and then one of the usable shapes.
  return !host.includes(".");
}

/**
 * `validateSubmitUrl` — the only gate between an untrusted form field and the probe.
 *
 * Returns the normalized `href` rather than the raw input so what we probe is exactly what we stored:
 * `HTTPS://Example.com:443/x` and `https://example.com/x` are one URL, and `URL` already does that collapse.
 */
export function validateSubmitUrl(input: unknown): SubmitUrlResult {
  if (typeof input !== "string") return { ok: false, reason: "url must be a string" };

  const raw = input.trim();
  if (!raw) return { ok: false, reason: "url is required" };
  if (raw.length > MAX_SUBMIT_URL_LENGTH) {
    return { ok: false, reason: `url is longer than ${MAX_SUBMIT_URL_LENGTH} characters` };
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: "url is not a valid absolute URL" };
  }

  if (url.protocol !== "https:") return { ok: false, reason: "url must use https" };
  // `https://user:pass@host` puts a secret in our database and in the probe's request line.
  if (url.username || url.password) return { ok: false, reason: "url must not contain credentials" };
  if (isPrivateHost(url.hostname)) return { ok: false, reason: "url host is not a public host" };

  const href = url.href;
  if (href.length > MAX_SUBMIT_URL_LENGTH) {
    return { ok: false, reason: `url is longer than ${MAX_SUBMIT_URL_LENGTH} characters` };
  }

  return { ok: true, url: href };
}
