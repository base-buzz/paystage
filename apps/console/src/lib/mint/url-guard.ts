/**
 * The one rule a stranger's URL has to pass before `/api/mint/inspect` fetches it.
 *
 * `mint402` asks an anonymous visitor for a source URL and then makes a server-side request to it. That is an SSRF
 * surface: without a check, `http://169.254.169.254/latest/meta-data/` from a browser becomes a request from our
 * Worker to whatever network it can reach. So the URL is validated as data **and** resolved before any fetch:
 *
 *  1. the scheme must be http or https, there are no credentials, and the URL is short enough to store;
 *  2. a hostname that is an IP literal, `localhost`, a `.local`/`.internal` name or a single label is refused;
 *  3. the hostname is resolved and **every** answer has to be public — a name that resolves to a private address is
 *     refused even if it also resolves to a public one.
 *
 * The resolver is injected so the tests are deterministic and so the deployment can choose its DNS path. The default
 * is DNS-over-HTTPS over the platform `fetch`: Cloudflare Workers do not expose a DNS module, and a resolver that only
 * exists on Node would silently be absent in production — which is the failure this file exists to prevent.
 *
 * **Known limit, stated rather than hidden:** validation and fetch resolve separately, so a name that changes its
 * answer between the two is a rebinding window. It is narrow, and the platform already refuses most private egress,
 * but it is not zero. Pinning the connection to the resolved address needs a transport `fetch` does not expose.
 */

/** A resolved name is looked up once per host; candidates under the same origin share the answer. */
export type HostResolver = (hostname: string) => Promise<string[]>;

export const MAX_SOURCE_URL_LENGTH = 2048;

export type UrlRejection =
  | "not_a_string"
  | "empty"
  | "too_long"
  | "invalid_url"
  | "bad_scheme"
  | "credentials"
  | "private_host";

export type ValidatedUrl = { ok: true; url: URL } | { ok: false; reason: UrlRejection; detail: string };

export type ResolvedTarget =
  | { ok: true; url: URL; addresses: string[] }
  | { ok: false; reason: "private_address" | "dns_failed"; detail: string };

/** IPv4 dotted quad, or null. A leading zero is ambiguous (octal in some parsers) and is treated as unparseable. */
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
  if (a === 0) return true; // 0.0.0.0/8 "this network"
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT 100.64.0.0/10
  if (a === 127) return true; // loopback
  if (a === 169 && b === 254) return true; // link-local, incl. cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0) return true; // 192.0.0.0/24 (IETF protocol assignments)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking 198.18.0.0/15
  if (a === 198 && b === 51) return true; // TEST-NET-2
  if (a === 203 && b === 0) return true; // TEST-NET-3
  if (a >= 224) return true; // multicast, reserved, broadcast
  return false;
}

/** `7f00:1` → `127.0.0.1`, for the IPv4-mapped IPv6 forms. */
function mappedIPv4(first: string, second: string): number[] | null {
  const hi = Number.parseInt(first, 16);
  const lo = Number.parseInt(second, 16);
  if (!Number.isFinite(hi) || !Number.isFinite(lo)) return null;
  if (hi > 0xffff || lo > 0xffff) return null;
  return [hi >> 8, hi & 0xff, lo >> 8, lo & 0xff];
}

function isPrivateIPv6(bare: string): boolean {
  const host = bare.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "::" || host === "::1") return true;
  // IPv4-mapped (`::ffff:7f00:1`) and IPv4-compatible (`::7f00:1`) forms.
  const hexMapped = host.match(/^::(?:ffff:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hexMapped) {
    const v4 = mappedIPv4(hexMapped[1], hexMapped[2]);
    if (v4) return isPrivateIPv4(v4);
  }
  const dottedMapped = host.match(/^::(?:ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (dottedMapped) {
    const v4 = parseIPv4(dottedMapped[1]);
    return v4 ? isPrivateIPv4(v4) : true;
  }
  if (/^f[cd][0-9a-f]{2}:/.test(host)) return true; // unique-local fc00::/7
  if (/^fe[89ab][0-9a-f]:/.test(host)) return true; // link-local fe80::/10
  if (/^ff[0-9a-f]{2}:/.test(host)) return true; // multicast ff00::/8
  if (/^2001:db8:/.test(host)) return true; // documentation
  if (/^64:ff9b:/.test(host)) return true; // NAT64
  if (/^100::/.test(host)) return true; // discard-only
  return false;
}

/** A bare IPv4 literal, or null. */
function asIPv4(hostname: string): number[] | null {
  return parseIPv4(hostname);
}

export function isIpLiteral(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").trim();
  return asIPv4(host) !== null || host.includes(":");
}

/** True when the address is not on the public internet. Unparseable input is private: unknown means refused. */
export function isPrivateAddress(address: string): boolean {
  const host = address.trim().replace(/^\[|\]$/g, "").toLowerCase();
  if (!host) return true;
  if (host.includes(":")) return isPrivateIPv6(host);
  const v4 = parseIPv4(host);
  return v4 ? isPrivateIPv4(v4) : true;
}

/**
 * The syntactic half. Pure, dependency-free, and called before every hop including redirects.
 */
export function validateUrl(input: unknown): ValidatedUrl {
  if (typeof input !== "string") return { ok: false, reason: "not_a_string", detail: "url must be a string" };
  const raw = input.trim();
  if (!raw) return { ok: false, reason: "empty", detail: "url is required" };
  if (raw.length > MAX_SOURCE_URL_LENGTH) {
    return { ok: false, reason: "too_long", detail: `url is longer than ${MAX_SOURCE_URL_LENGTH} characters` };
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: "invalid_url", detail: "url is not a valid absolute URL" };
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, reason: "bad_scheme", detail: "url must use http or https" };
  }
  if (url.username || url.password) {
    return { ok: false, reason: "credentials", detail: "url must not contain credentials" };
  }

  const host = url.hostname.replace(/\.$/, "").toLowerCase();
  if (!host) return { ok: false, reason: "private_host", detail: "url has no host" };
  if (host === "localhost" || host.endsWith(".localhost")) {
    return { ok: false, reason: "private_host", detail: "url host is the local machine" };
  }
  if (host.endsWith(".local") || host.endsWith(".internal")) {
    return { ok: false, reason: "private_host", detail: "url host is a private name" };
  }
  if (isIpLiteral(host)) {
    const bare = host.replace(/^\[|\]$/g, "");
    if (isPrivateAddress(bare)) return { ok: false, reason: "private_host", detail: "url host is a private address" };
    return { ok: true, url };
  }
  // A single label (`intranet`, `metadata`) is not a public FQDN.
  if (!host.includes(".")) return { ok: false, reason: "private_host", detail: "url host is not a public hostname" };

  // A name's answer is the resolver's job, not this function's.
  return { ok: true, url };
}

/**
 * The DNS half. An IP literal was already classified syntactically and is returned as-is; a name must resolve to at
 * least one address and **all** of them must be public.
 */
export async function resolveTarget(url: URL, resolve: HostResolver): Promise<ResolvedTarget> {
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (isIpLiteral(host)) {
    if (isPrivateAddress(host)) return { ok: false, reason: "private_address", detail: `${host} is not a public address` };
    return { ok: true, url, addresses: [host] };
  }

  let addresses: string[];
  try {
    addresses = await resolve(host);
  } catch {
    return { ok: false, reason: "dns_failed", detail: `could not resolve ${host}` };
  }
  if (addresses.length === 0) return { ok: false, reason: "dns_failed", detail: `${host} did not resolve` };

  const bad = addresses.find((address) => isPrivateAddress(address));
  if (bad) {
    return { ok: false, reason: "private_address", detail: `${host} resolves to ${bad}, which is not public` };
  }
  return { ok: true, url, addresses };
}

interface DohAnswer {
  type?: number;
  data?: string;
}

interface DohResponse {
  Answer?: DohAnswer[];
}

/**
 * Resolve A and AAAA through Cloudflare's DNS-over-HTTPS endpoint.
 *
 * The two queries run together: a host with only an AAAA record must still be checked, and a host with only an A
 * record must not fail because AAAA returned an empty answer. A transport failure on both queries is a failure, not
 * an empty answer — the caller turns it into `dns_failed` and refuses the fetch.
 */
export function createDohResolver(fetchImpl: typeof fetch = fetch): HostResolver {
  return async (hostname) => {
    const query = async (type: "A" | "AAAA"): Promise<string[]> => {
      const response = await fetchImpl(
        `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(hostname)}&type=${type}`,
        {
          headers: { accept: "application/dns-json" },
          signal: AbortSignal.timeout(4_000),
          cache: "no-store",
        },
      );
      if (!response.ok) throw new Error(`dns ${type} answered ${response.status}`);
      const body = (await response.json()) as DohResponse;
      return (body.Answer ?? [])
        .filter((answer) => typeof answer.data === "string" && (answer.type === 1 || answer.type === 28))
        .map((answer) => String(answer.data));
    };

    const [a, aaaa] = await Promise.allSettled([query("A"), query("AAAA")]);
    const addresses = [
      ...(a.status === "fulfilled" ? a.value : []),
      ...(aaaa.status === "fulfilled" ? aaaa.value : []),
    ];
    if (addresses.length === 0 && a.status === "rejected" && aaaa.status === "rejected") {
      throw new Error("the DNS resolver did not answer");
    }
    return [...new Set(addresses)];
  };
}
