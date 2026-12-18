/**
 * Cache the facilitator's `getSupported()` answer.
 *
 * Why: the x402 middleware calls `getSupported()` during initialization, which
 * happens on a cold isolate. That is a network round trip to Coinbase, measured at
 * ~220 ms, and it sits on the request path — so a burst of requests to a fresh
 * isolate either pays 0.25 s or, when the facilitator rate-limits, backs off long
 * enough that our 5 s guard turns the request into a 503 instead of a 402
 * challenge (documented in SLO.md, 2026-11-09).
 *
 * How: the Workers Cache API, which needs no binding and persists per colo across
 * isolate restarts. First request per colo still pays the round trip; the next ten
 * minutes of requests do not.
 *
 * Deliberately not KV: KV would need a namespace provisioned (an operator step),
 * and the value is small, short-lived and colo-relevant, which is exactly what the
 * Cache API is for.
 *
 * Failure behaviour: any cache problem falls through to the real facilitator. A
 * cache is an optimisation; it must never be able to fail a request.
 */

const CACHE_URL = "https://paystage.internal/x402/facilitator/supported";
const TTL_SECONDS = 600;

type CacheLike = {
  match(request: string | Request): Promise<Response | undefined>;
  put(request: string | Request, response: Response): Promise<void>;
};

function cache(): CacheLike | undefined {
  try {
    // `caches.default` exists in the Workers runtime, not in Node/vitest.
    const c = (globalThis as { caches?: { default?: CacheLike } }).caches;
    return c?.default;
  } catch {
    return undefined;
  }
}

export interface SupportedCacheStats {
  hits: number;
  misses: number;
  errors: number;
}

export const supportedCacheStats: SupportedCacheStats = { hits: 0, misses: 0, errors: 0 };

/**
 * Wrap a facilitator client so `getSupported()` is served from the edge cache when
 * possible. Every other method is passed straight through, bound to the original
 * client so `this` survives.
 */
export function withSupportedCache<T extends object>(client: T): T {
  const getSupported = (client as { getSupported?: () => Promise<unknown> }).getSupported;
  if (typeof getSupported !== "function") return client;

  const wrapped = {
    getSupported: async () => {
      supportedCalls += 1;
      const c = cache();
      if (c === undefined) return getSupported.call(client);

      try {
        const hit = await c.match(CACHE_URL);
        if (hit !== undefined) {
          supportedCacheStats.hits += 1;
          return await hit.json();
        }
      } catch {
        supportedCacheStats.errors += 1;
      }

      const value = await getSupported.call(client);
      supportedCacheStats.misses += 1;
      try {
        await c.put(
          CACHE_URL,
          new Response(JSON.stringify(value), {
            headers: { "content-type": "application/json", "cache-control": `max-age=${TTL_SECONDS}` },
          }),
        );
      } catch {
        supportedCacheStats.errors += 1;
      }
      return value;
    },
  };

  return delegate(client, wrapped.getSupported);
}


/**
 * Never let facilitator discovery decide whether we can serve a challenge.
 *
 * Measured 2026-11-09: the CDP facilitator stopped answering `getSupported()` in
 * under five seconds, so the 5 s request guard turned every mainnet call into
 * `503 upstream_timeout` — including unpaid challenge requests, which need no
 * facilitator at all. Sepolia, using a different facilitator, stayed at 100% 402s,
 * which isolated the cause.
 *
 * A challenge only needs the network and scheme we already know from config. So
 * discovery now races a short deadline and falls back to that static answer. If the
 * facilitator is healthy we still use its real list; if it is slow or down we serve
 * challenges and let settlement fail where it genuinely cannot proceed.
 *
 * Deliberately not a silent stub: `supportedSource()` reports which answer won, so
 * the health endpoint and the conformance kit can tell a fallback from the truth.
 */


/**
 * Delegate to a real client without a Proxy.
 *
 * A Proxy was the obvious implementation and is the wrong one here: the x402
 * facilitator client is a class instance, and proxying it risks breaking private
 * class fields or `this`-bound internals in ways that surface as a fast 500 during a
 * request rather than at construction. This enumerates the methods the resource
 * server actually calls and binds them to the original object, which is duller and
 * cannot fail that way.
 */
function delegate<T extends object>(client: T, getSupported: () => Promise<unknown>): T {
  const delegating = {
    getSupported,
    verify: (client as { verify?: (...args: unknown[]) => unknown }).verify?.bind(client),
    settle: (client as { settle?: (...args: unknown[]) => unknown }).settle?.bind(client),
  } as Record<string, unknown>;
  // Anything else the caller touches falls through on the original object.
  for (const key of Object.keys(client)) {
    if (key === "getSupported") continue; // keep the wrapped one
    delegating[key] = (client as Record<string, unknown>)[key];
  }

  // Keep prototype methods reachable too (e.g. helper predicates on the class).
  let proto = Object.getPrototypeOf(client) as object | null;
  while (proto !== null && proto !== Object.prototype) {
    for (const key of Object.getOwnPropertyNames(proto)) {
      if (key === "constructor" || key in delegating) continue;
      const value = (client as Record<string, unknown>)[key];
      if (typeof value === "function") delegating[key] = (value as (...args: unknown[]) => unknown).bind(client);
    }
    proto = Object.getPrototypeOf(proto) as object | null;
  }

  return delegating as T;
}

export type SupportedSource = "facilitator" | "static-fallback" | "facilitator-cached";

let lastSource: SupportedSource | null = null;

/** How many times discovery was attempted in this isolate — the guard reports it. */
let supportedCalls = 0;

export function supportedCallCount(): number {
  return supportedCalls;
}

export function supportedSource(): SupportedSource | null {
  return lastSource;
}

export interface StaticSupportedOptions {
  network: string;
  scheme: string;
  timeoutMs?: number;
}

export function withFallbackSupported<T extends object>(
  client: T,
  options: StaticSupportedOptions,
): T {
  const getSupported = (client as { getSupported?: () => Promise<unknown> }).getSupported;
  if (typeof getSupported !== "function") return client;

  const timeoutMs = options.timeoutMs ?? 2500;
  const staticAnswer = () => ({
    kinds: [{ x402Version: 2, network: options.network, scheme: options.scheme }],
  });

  const wrapped = {
    getSupported: async () => {
      supportedCalls += 1;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const deadline = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      });
      try {
        const answer = await Promise.race([getSupported.call(client) as Promise<unknown>, deadline]);
        if (answer !== null) {
          lastSource = "facilitator";
          return answer;
        }
        lastSource = "static-fallback";
        return staticAnswer();
      } catch {
        // A thrown discovery is the same situation as a slow one.
        lastSource = "static-fallback";
        return staticAnswer();
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    },
  };

  return delegate(client, wrapped.getSupported);
}

/**
 * Serve the supported-kinds answer from config, never from the network.
 *
 * Measured 2026-11-11: a 100-request burst took p95 4.5 s and p99 4.6 s, with the 5 s
 * request guard as the ceiling. The cause is discovery on the cold path — every fresh
 * isolate asked the facilitator what it supports before it could answer a challenge,
 * and a burst stacks all of those waits behind each other.
 *
 * The answer is knowable without asking: this deployment has one network, one scheme and
 * one facilitator, all from config. Verification and settlement still go to the real
 * client through delegation, so nothing about paying changes — only the question "can I
 * serve a challenge?" stops depending on a round trip.
 *
 * Trade-off, stated: if the facilitator were ever to stop supporting `exact` on this
 * network, challenges would still be issued and verification would fail at payment time
 * instead of at discovery. That failure is louder and later, and it cannot take the
 * whole endpoint down for callers who are not paying.
 */
export function withStaticSupported<T extends object>(
  client: T,
  options: { network: string; scheme: string; batchSettlement?: { receiverAuthorizer: string } },
): T {
  const kinds: Array<Record<string, unknown>> = [
    { x402Version: 2, network: options.network, scheme: options.scheme },
  ];
  if (options.batchSettlement) {
    kinds.push({
      x402Version: 2,
      network: options.network,
      scheme: "batch-settlement",
      extra: { receiverAuthorizer: options.batchSettlement.receiverAuthorizer },
    });
  }
  const getSupported = async () => ({ kinds });
  lastSource = "static-fallback";
  supportedCalls += 0;
  return delegate(client, getSupported);
}

/**
 * Make sure the facilitator answer the resource server sees includes the `batch-settlement`
 * kind with the server's receiver authorizer.
 *
 * Production facilitators (CDP, x402.org) advertise `batch-settlement`; injected test clients
 * and the self facilitator may only carry `exact`. The challenge is built from config, and the
 * server scheme refuses to build without a non-zero `receiverAuthorizer`, so filling the missing
 * kind here keeps `buildPaymentRequirements` honest instead of silently dropping the option.
 * Existing kinds are preserved byte-for-byte; only a missing kind (or missing authorizer) is added.
 */
export function withBatchSettlementKind<T extends object>(
  client: T,
  options: { network: string; receiverAuthorizer: string },
): T {
  const getSupported = (client as { getSupported?: () => Promise<unknown> }).getSupported;
  if (typeof getSupported !== "function") return client;
  const wrapped = {
    getSupported: async () => {
      const answer = (await getSupported.call(client)) as
        | { kinds?: Array<Record<string, unknown>>; [key: string]: unknown }
        | null
        | undefined;
      const kinds = Array.isArray(answer?.kinds) ? [...answer.kinds] : [];
      const index = kinds.findIndex(
        (kind) =>
          kind?.scheme === "batch-settlement" &&
          kind?.network === options.network &&
          kind?.x402Version === 2,
      );
      if (index === -1) {
        kinds.push({
          x402Version: 2,
          network: options.network,
          scheme: "batch-settlement",
          extra: { receiverAuthorizer: options.receiverAuthorizer },
        });
      } else {
        const kind = kinds[index]!;
        const extra = (kind.extra && typeof kind.extra === "object" ? kind.extra : {}) as Record<string, unknown>;
        if (typeof extra.receiverAuthorizer !== "string" || extra.receiverAuthorizer === "") {
          kinds[index] = { ...kind, extra: { ...extra, receiverAuthorizer: options.receiverAuthorizer } };
        }
      }
      return { ...(answer ?? {}), kinds };
    },
  };
  return delegate(client, wrapped.getSupported);
}
