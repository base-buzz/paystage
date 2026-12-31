/**
 * Trial-key issuance rate limits for RecordSeal.
 *
 * `POST /v1/keys/trial` mints a 50-credit key with no card, so it is limited per
 * client IP and per network per UTC day. Defaults are 3 keys per IP and 3 keys per
 * network; both are configurable through the Worker environment:
 *
 *   RECORDSEAL_TRIAL_KEYS_PER_IP_PER_DAY       (default 3)
 *   RECORDSEAL_TRIAL_KEYS_PER_NETWORK_PER_DAY  (default 3)
 *
 * A network is the IPv4 /24 or the IPv6 /64 that contains the client address. Both
 * counters live in one Durable Object per network (binding `RECORDSEAL_TRIAL_LIMITS`),
 * so the IP check, the network check and the increment happen in one storage
 * transaction: concurrent requests cannot exceed either limit.
 *
 * The client IP comes from `CF-Connecting-IP` (set by Cloudflare at the edge), with
 * the first valid address in `X-Forwarded-For` as a local-development fallback. When
 * neither header carries a valid address the request is counted under `unknown`, so
 * a missing header cannot bypass the limit.
 */

export const DEFAULT_TRIAL_KEYS_PER_IP_PER_DAY = 3;
export const DEFAULT_TRIAL_KEYS_PER_NETWORK_PER_DAY = 3;

function parseLimit(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) return fallback;
  return parsed;
}

export function trialRateLimitConfig(env) {
  return {
    perIpPerDay: parseLimit(env?.RECORDSEAL_TRIAL_KEYS_PER_IP_PER_DAY, DEFAULT_TRIAL_KEYS_PER_IP_PER_DAY),
    perNetworkPerDay: parseLimit(env?.RECORDSEAL_TRIAL_KEYS_PER_NETWORK_PER_DAY, DEFAULT_TRIAL_KEYS_PER_NETWORK_PER_DAY),
  };
}

function parseIPv4(value) {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(value);
  if (!match) return null;
  const octets = match.slice(1).map(Number);
  if (octets.some((octet) => octet > 255)) return null;
  return octets;
}

function parseIPv6(value) {
  let input = value.toLowerCase();
  if (!input.includes(":")) return null;
  if (input.includes(".")) {
    const lastColon = input.lastIndexOf(":");
    if (lastColon < 0) return null;
    const v4 = parseIPv4(input.slice(lastColon + 1));
    if (!v4) return null;
    const high = ((v4[0] << 8) | v4[1]).toString(16);
    const low = ((v4[2] << 8) | v4[3]).toString(16);
    input = `${input.slice(0, lastColon + 1)}${high}:${low}`;
  }
  const halves = input.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const present = left.length + right.length;
  if (halves.length === 1 && present !== 8) return null;
  if (halves.length === 2 && present > 7) return null;
  const parts = [...left, ...Array(halves.length === 2 ? 8 - present : 0).fill("0"), ...right];
  if (parts.length !== 8) return null;
  const groups = [];
  for (const part of parts) {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
    groups.push(parseInt(part, 16));
  }
  return groups;
}

function cleanAddress(raw) {
  if (typeof raw !== "string") return null;
  let value = raw.trim();
  if (!value) return null;
  if (value.startsWith("[") && value.includes("]")) value = value.slice(1, value.indexOf("]"));
  const zone = value.indexOf("%");
  if (zone >= 0) value = value.slice(0, zone);
  // Tolerate an IPv4 address with a port in X-Forwarded-For.
  const withPort = /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/.exec(value);
  if (withPort) value = withPort[1];
  return value;
}

function ipv4Result(octets) {
  return {
    ip: octets.join("."),
    network: `${octets[0]}.${octets[1]}.${octets[2]}.0/24`,
    version: 4,
  };
}

/** Parse one address into its IP bucket and network bucket, or null when invalid. */
export function normalizeAddress(raw) {
  const value = cleanAddress(raw);
  if (!value) return null;
  const v4 = parseIPv4(value);
  if (v4) return ipv4Result(v4);
  const v6 = parseIPv6(value);
  if (!v6) return null;
  // IPv4-mapped IPv6 (::ffff:a.b.c.d) is the same client as the IPv4 address.
  if (v6.slice(0, 5).every((group) => group === 0) && v6[5] === 0xffff) {
    return ipv4Result([v6[6] >> 8, v6[6] & 0xff, v6[7] >> 8, v6[7] & 0xff]);
  }
  const canonical = v6.map((group) => group.toString(16)).join(":");
  const prefix = v6.slice(0, 4).map((group) => group.toString(16)).join(":");
  return { ip: canonical, network: `${prefix}::/64`, version: 6 };
}

/** Resolve the client IP and network from Cloudflare / proxy headers. */
export function clientAddress(request) {
  const cf = normalizeAddress(request.headers.get("cf-connecting-ip"));
  if (cf) return { ...cf, known: true };
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    for (const part of forwarded.split(",")) {
      const candidate = normalizeAddress(part);
      if (candidate) return { ...candidate, known: true };
    }
  }
  return { ip: "unknown", network: "unknown", version: 0, known: false };
}

export function utcDay(now) {
  return now.toISOString().slice(0, 10);
}

export function nextUtcMidnight(now) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0));
}

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

/**
 * Durable Object holding the trial-key counters for one network. One object per
 * network keeps the per-IP and per-network check and increment in a single storage
 * transaction. It speaks the plain `fetch` interface so tests can run it under Node.
 */
export class TrialRateLimiter {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async fetch(request) {
    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: "invalid_request" }, 400);
    }
    if (body?.op !== "reserve") return jsonResponse({ error: "unknown_op" }, 400);
    return jsonResponse(await this.reserve(body));
  }

  async reserve({ day, ip, network, perIp, perNetwork, nowMs }) {
    return this.state.storage.transaction(async (txn) => {
      const storageKey = `trial:${network}:${day}`;
      const record = (await txn.get(storageKey)) ?? { day, network, count: 0, ips: {} };
      const ipCount = record.ips[ip] ?? 0;
      const now = new Date(nowMs);
      const resetAt = nextUtcMidnight(now);
      const retryAfterSeconds = Math.max(1, Math.ceil((resetAt.getTime() - nowMs) / 1000));

      let blocked = null;
      if (ipCount >= perIp) blocked = { scope: "ip", limit: perIp, count: ipCount };
      else if (record.count >= perNetwork) blocked = { scope: "network", limit: perNetwork, count: record.count };

      if (blocked) {
        return {
          ok: false,
          ...blocked,
          retry_after_seconds: retryAfterSeconds,
          retry_at: resetAt.toISOString(),
        };
      }

      record.count += 1;
      record.ips[ip] = ipCount + 1;
      await txn.put(storageKey, record);
      return {
        ok: true,
        scope: null,
        ip_count: record.ips[ip],
        network_count: record.count,
        retry_at: resetAt.toISOString(),
      };
    });
  }
}

function limiterStub(namespace, network) {
  const id = namespace.idFromName(`trial-limit:${network}`);
  return namespace.get(id);
}

/**
 * Check and consume one trial-key quota slot for this request.
 *
 * Returns `{ ok: true, enforced: false }` when no rate-limit binding is configured,
 * `{ ok: true, ...counts }` when the slot was consumed, or `{ ok: false, scope,
 * limit, retry_after_seconds, retry_at, message }` when either limit is exhausted.
 */
export async function checkTrialRateLimit(request, env, { now = new Date() } = {}) {
  const namespace = env?.RECORDSEAL_TRIAL_LIMITS;
  if (!namespace) return { ok: true, enforced: false };
  const address = clientAddress(request);
  const { perIpPerDay, perNetworkPerDay } = trialRateLimitConfig(env);
  const day = utcDay(now);
  const stub = limiterStub(namespace, address.network);
  const response = await stub.fetch(
    new Request("https://trial-rate-limiter/", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        op: "reserve",
        day,
        ip: address.ip,
        network: address.network,
        perIp: perIpPerDay,
        perNetwork: perNetworkPerDay,
        nowMs: now.getTime(),
      }),
    }),
  );
  if (!response.ok) throw new Error(`trial rate limiter returned ${response.status}`);
  const decision = await response.json();
  if (decision.ok) return { ...decision, enforced: true };
  const subject = decision.scope === "network" ? "this network" : "this IP address";
  return {
    ...decision,
    enforced: true,
    message: `Trial key limit reached for ${subject}: ${decision.limit} keys per day. Retry after ${decision.retry_at}.`,
  };
}
