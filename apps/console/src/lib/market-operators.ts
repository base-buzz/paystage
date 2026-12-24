/**
 * A hostname is not an operator (#625; premise corrected #1347).
 *
 * The board said "5,073 providers" while the data holds **5,705 hostnames**, and the difference is not a rounding error: a seller can list many hosts, and many
 * hosts share one operator. Publishing "providers" without saying which is the same defect as a count without a denominator, one level up.
 *
 * **The rule, stated so it can be checked:**
 *
 * - a host on a **multi-tenant suffix** (`*.workers.dev`, `*.vercel.app`, `*.pages.dev`, `*.netlify.app`, `*.onrender.com`, `*.railway.app`, `*.fly.dev`,
 *   `*.deno.dev`, `*.herokuapp.com`, `*.web.app`, `*.firebaseapp.com`, `*.azurewebsites.net`, `*.run.app`) is its own operator, because each subdomain is a
 *   different tenant;
 * - every other host collapses to its **registrable domain** — the last two labels. That is deliberately cruder than the Public Suffix List.
 *
 * **Measured on the committed listings capture (`listings.generated.json`, `generatedAt` 2026-11-30, 5,705 hosts) — R380, 2026-12-16:** this rule gives
 * **4,276 operators** = **2,289 platform hosts over 9 roots** (of the 13 suffixes above) + **1,987 non-platform operators**. The number **1,996** reproduces
 * only under the two-label rule with the multi-tenant exception removed (2,237 platform hosts → 7 roots + 1,989 non-platform operators); it is not this rule and
 * must not be quoted as "today's" operator count.
 *
 * **Public-suffix artefact, measured:** six two-label public suffixes occur in this dataset — `com.br` 17, `co.uk` 9, `com.au` 5, `co.za` 2, `com.tr` 1,
 * `com.mx` 1 — covering **35 hosts on 29 three-label domains, 0.14% of 4,276**. The last-two-labels rule mis-groups them (35 hosts share six labels instead of
 * 29), so an operator figure needs a public-suffix list before it can be published as a count of publishers.
 *
 * **Why the figure may be omitted, and what restoring it requires (#1264, #1347):** the count overcounts a team with several platform deployments (**2,289
 * platform hosts each counted as an operator**) and mis-groups the **six PSL labels** above. A published operator sentence therefore carries this multi-tenant
 * suffix list and the six public-suffix labels; if the sentence is dropped, those two measured defects are the reason, not a claimed 1,996 collapse.
 */

/** Multi-tenant suffixes: the subdomain, not the registrable domain, is the operator. */
export const MULTI_TENANT_SUFFIXES = [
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

/** Two-label public suffixes present in the committed capture; the last-two-labels rule mis-groups them (#1347). */
export const PUBLIC_SUFFIX_LABELS = ["com.br", "co.uk", "com.au", "co.za", "com.tr", "com.mx"] as const;

/**
 * The rule plus its two measured caveats, for any surface that prints the operator count (#1347). The sentence is fixed to the committed capture: 2,289
 * platform hosts each count as an operator, and six public-suffix labels mis-group 35 hosts on 29 three-label domains (0.14% of 4,276).
 */
export const OPERATOR_RULE_DISCLOSURE =
  `an operator is each host on one of ${MULTI_TENANT_SUFFIXES.length} multi-tenant suffixes (${MULTI_TENANT_SUFFIXES.join(", ")}) and otherwise the last two labels; ` +
  `that overcounts a team with several platform deployments (2,289 platform hosts each count as an operator in the committed capture), and ` +
  `${PUBLIC_SUFFIX_LABELS.length} two-label public suffixes (${PUBLIC_SUFFIX_LABELS.join(", ")}) mis-group 35 hosts on 29 three-label domains (0.14% of 4,276)`;

export function operatorOf(host: string): string {
  const h = host.trim().toLowerCase();
  for (const suffix of MULTI_TENANT_SUFFIXES) {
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
