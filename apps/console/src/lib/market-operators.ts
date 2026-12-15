/**
 * A hostname is not an operator (#625).
 *
 * The board said "5,073 providers" while the data holds **5,705 hostnames**, and the difference is not a rounding error: a seller can list many hosts, and many
 * hosts share one operator. Publishing "providers" without saying which is the same defect as a count without a denominator, one level up.
 *
 * **The rule, stated so it can be checked:**
 *
 * - a host on a **multi-tenant suffix** (`*.workers.dev`, `*.vercel.app`, `*.pages.dev`, …) is its own operator, because each subdomain is a different tenant;
 * - every other host collapses to its **registrable domain** — the last two labels. That is deliberately cruder than the Public Suffix List: `foo.co.uk` would be
 *   read as `co.uk`, and this dataset has no such host, so the check is a fixture rather than an unread dependency.
 *
 * **Not published (#1264):** the suffix rule needs a platform alias list plus a public-suffix list before an operator figure can be published — shared
 * platforms and multi-label public suffixes are mis-grouped without them. No public surface publishes this figure; `population.ts` publishes only the two
 * factual counts and the bracket between them.
 */

/** Multi-tenant suffixes: the subdomain, not the registrable domain, is the operator. */
const MULTI_TENANT = [
  "workers.dev",
  "vercel.app",
  "pages.dev",
  "netlify.app",
  "onrender.com",
  "railway.app",
  "fly.dev",
  "deno.dev",
  "herokuapp.com",
  "web.app",
  "firebaseapp.com",
  "azurewebsites.net",
  "run.app",
] as const;

export function operatorOf(host: string): string {
  const h = host.trim().toLowerCase();
  for (const suffix of MULTI_TENANT) {
    if (h === suffix || h.endsWith(`.${suffix}`)) return h;
  }
  const parts = h.split(".");
  return parts.length >= 2 ? parts.slice(-2).join(".") : h;
}

export interface OperatorSummary {
  hostnames: number;
  operators: number;
  /** Hostnames held by an operator that has more than one — the concentration the pair exists to expose. */
  sharedHostnames: number;
  /** The largest operators by host count, biggest first. */
  top: { operator: string; hostnames: number }[];
}

export function summariseOperators(hosts: readonly string[], limit = 5): OperatorSummary {
  const byOperator = new Map<string, number>();
  const seen = new Set<string>();
  for (const host of hosts) {
    const h = host.trim().toLowerCase();
    if (!h || seen.has(h)) continue;
    seen.add(h);
    const operator = operatorOf(h);
    byOperator.set(operator, (byOperator.get(operator) ?? 0) + 1);
  }
  const ranked = [...byOperator.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return {
    hostnames: seen.size,
    operators: byOperator.size,
    sharedHostnames: ranked.filter(([, count]) => count > 1).reduce((sum, [, count]) => sum + count, 0),
    top: ranked.slice(0, limit).map(([operator, hostnames]) => ({ operator, hostnames })),
  };
}
