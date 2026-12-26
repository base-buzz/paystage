/**
 * A hostname is not an operator (#625; premise corrected #1347).
 *
 * The board said "5,073 providers" while the data holds **5,705 hostnames**, and the difference is not a rounding error: a seller can list many hosts, and many
 * hosts share one operator. Publishing "providers" without saying which is the same defect as a count without a denominator, one level up.
 *
 * **The rules, stated so they can be checked:**
 *
 * - a host on a **multi-tenant suffix** (`*.workers.dev`, `*.vercel.app`, `*.pages.dev`, `*.netlify.app`, `*.onrender.com`, `*.railway.app`, `*.fly.dev`,
 *   `*.deno.dev`, `*.herokuapp.com`, `*.web.app`, `*.firebaseapp.com`, `*.azurewebsites.net`, `*.run.app`) is its own operator, because each subdomain is a
 *   different tenant;
 * - every other host collapses to its **registrable domain** — the last two labels. That is deliberately cruder than the Public Suffix List;
 * - **and two host listings are also one operator when they report identical `transfers7d` and `income7dUsd` and share a payee or a hostname stem (#1083).**
 *   That is the duplicate rule R289 found: 7 of the 20 hostnames clearing 10,000 transfers were 3 operators counted more than once. A duplicate has to match on
 *   the figures **and** on one of the two identity signals, so two different businesses with the same rounded figures stay apart.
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

/** Leading labels that describe a role, not a business. `console.ax1.vc` and `ax1-new.vercel.app` are the same operator (#1083). */
const ROLE_LABELS = new Set([
  "www",
  "www2",
  "www3",
  "api",
  "app",
  "console",
  "dashboard",
  "admin",
  "stage",
  "staging",
  "test",
  "beta",
]);

export function operatorOf(host: string): string {
  const h = host.trim().toLowerCase();
  for (const suffix of MULTI_TENANT_SUFFIXES) {
    if (h === suffix || h.endsWith(`.${suffix}`)) return h;
  }
  const parts = h.split(".");
  return parts.length >= 2 ? parts.slice(-2).join(".") : h;
}

/**
 * The identity signal the duplicate rule calls a **hostname stem**: the first meaningful label, before a deployment hash or a role prefix.
 *
 * `ax1-new.vercel.app` → `ax1`; `console.ax1.vc` → `ax1`; `www.stormstation247.com` → `stormstation247`;
 * `blockrun-staging-5552d27-…a.run.app` → `blockrun`. It is deliberately only one of two signals: a stem match is not enough without identical figures.
 */
export function hostnameStem(host: string): string {
  const labels = host.trim().toLowerCase().split(".").filter(Boolean);
  while (labels.length > 1 && ROLE_LABELS.has(labels[0])) labels.shift();
  const first = labels[0] ?? "";
  return first.split(/[-_.]/).find(Boolean) ?? first;
}

/** The facts the duplicate rule needs. `payees` is the set of payout addresses our probe recorded for the host. */
export interface OperatorFacts {
  host: string;
  transfers7d: number | null;
  income7dUsd: number | null;
  payees?: readonly string[];
}

export interface OperatorSummary {
  hostnames: number;
  operators: number;
  /** Hostnames held by an operator that has more than one — the concentration the pair exists to expose. */
  sharedHostnames: number;
  /** Operator groups the duplicate rule collapsed into another (#1083). Zero when only the domain rule fired. */
  duplicatesCollapsed: number;
  /** The largest operators by host count, biggest first. */
  top: { operator: string; hostnames: number }[];
}

/** The smallest union-find that can merge domain groups and duplicate groups without a second pass. */
function makeUnionFind(keys: readonly string[]) {
  const parent = new Map<string, string>(keys.map((key) => [key, key]));
  const find = (key: string): string => {
    let root = key;
    while (parent.get(root) !== root) root = parent.get(root) as string;
    let walk = key;
    while (parent.get(walk) !== root) {
      const next = parent.get(walk) as string;
      parent.set(walk, root);
      walk = next;
    }
    return root;
  };
  const union = (a: string, b: string): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };
  return { find, union };
}

/** The label for a component: the shared registrable domain, or the shared stem when a duplicate rule joined different domains. */
function componentLabel(members: readonly string[]): string {
  const operators = new Set(members.map(operatorOf));
  if (operators.size === 1) return [...operators][0];
  const stems = new Set(members.map(hostnameStem));
  if (stems.size === 1) return [...stems][0];
  return operators.values().next().value as string;
}

/**
 * Count hostnames and operators over seller facts, applying both the domain rule and the duplicate rule (#1083).
 *
 * The duplicate rule is applied per identical `transfers7d`/`income7dUsd` signature, then grouped by payee and by stem:
 * - same signature + a shared payee → one operator;
 * - same signature + the same hostname stem → one operator;
 * - same signature only → **not** a duplicate, because two businesses can round to the same numbers.
 */
export function summariseOperatorFacts(facts: readonly OperatorFacts[], limit = 5): OperatorSummary {
  const byHost = new Map<string, OperatorFacts>();
  for (const fact of facts) {
    const host = String(fact.host ?? "").trim().toLowerCase();
    if (!host || byHost.has(host)) continue;
    byHost.set(host, { ...fact, host });
  }
  const hosts = [...byHost.keys()];
  const { find, union } = makeUnionFind(hosts);

  /** Rule 1 — the registrable domain (or the tenant subdomain on a multi-tenant suffix). */
  const byOperator = new Map<string, string[]>();
  for (const host of hosts) {
    const operator = operatorOf(host);
    const group = byOperator.get(operator) ?? [];
    group.push(host);
    byOperator.set(operator, group);
  }
  for (const group of byOperator.values()) {
    for (let i = 1; i < group.length; i++) union(group[0], group[i]);
  }
  /** How many operator groups the domain rule produced — the baseline the duplicate rule is measured against. */
  const domainOperators = new Set(hosts.map((host) => find(host))).size;

  /** Rule 2 — identical figures plus a shared payee or hostname stem. */
  const bySignature = new Map<string, string[]>();
  for (const host of hosts) {
    const fact = byHost.get(host) as OperatorFacts;
    if (typeof fact.transfers7d !== "number" || typeof fact.income7dUsd !== "number") continue;
    if (!Number.isFinite(fact.transfers7d) || !Number.isFinite(fact.income7dUsd)) continue;
    const signature = `${fact.transfers7d}|${fact.income7dUsd}`;
    const group = bySignature.get(signature) ?? [];
    group.push(host);
    bySignature.set(signature, group);
  }
  for (const group of bySignature.values()) {
    if (group.length < 2) continue;
    const byPayee = new Map<string, string[]>();
    for (const host of group) {
      for (const payee of byHost.get(host)?.payees ?? []) {
        const key = String(payee).trim().toLowerCase();
        if (!key) continue;
        const holders = byPayee.get(key) ?? [];
        holders.push(host);
        byPayee.set(key, holders);
      }
    }
    for (const holders of byPayee.values()) {
      for (let i = 1; i < holders.length; i++) union(holders[0], holders[i]);
    }
    const byStem = new Map<string, string[]>();
    for (const host of group) {
      const stem = hostnameStem(host);
      const holders = byStem.get(stem) ?? [];
      holders.push(host);
      byStem.set(stem, holders);
    }
    for (const holders of byStem.values()) {
      for (let i = 1; i < holders.length; i++) union(holders[0], holders[i]);
    }
  }

  const components = new Map<string, string[]>();
  for (const host of hosts) {
    const root = find(host);
    const members = components.get(root) ?? [];
    members.push(host);
    components.set(root, members);
  }
  const ranked = [...components.values()]
    .map((members) => ({ operator: componentLabel(members), hostnames: members.length }))
    .sort((a, b) => b.hostnames - a.hostnames || a.operator.localeCompare(b.operator));
  return {
    hostnames: hosts.length,
    operators: ranked.length,
    sharedHostnames: ranked.filter((component) => component.hostnames > 1).reduce((sum, component) => sum + component.hostnames, 0),
    duplicatesCollapsed: Math.max(0, domainOperators - ranked.length),
    top: ranked.slice(0, limit),
  };
}

/**
 * The compatible entry point: hostnames alone keep the domain-only count (#672's population sentence), while facts also apply the duplicate rule (#1083).
 * With no figures the duplicate rule cannot fire, so a string array still returns exactly the operator count the board published before #1083.
 */
export function summariseOperators(input: readonly (string | OperatorFacts)[], limit = 5): OperatorSummary {
  return summariseOperatorFacts(
    input.map((item) => (typeof item === "string" ? { host: item, transfers7d: null, income7dUsd: null } : item)),
    limit,
  );
}

export interface HostOperatorHeader {
  hosts: number;
  operators: number;
  /** The published phrase: `"N hosts · M operators"`. */
  text: string;
}

/**
 * **A host count without an operator count is not a header (#1083).** The two figures are one claim: a host count alone reads as a seller count, which is the
 * defect #625 fixed. So the formatter returns `null` rather than a partial string, and the component renders nothing when it does.
 */
export function marketHostOperatorHeader(
  summary: Pick<OperatorSummary, "hostnames" | "operators"> | null | undefined,
): HostOperatorHeader | null {
  if (!summary) return null;
  const hosts = summary.hostnames;
  const operators = summary.operators;
  if (!Number.isFinite(hosts) || !Number.isFinite(operators)) return null;
  if (hosts < 0 || operators < 0) return null;
  /** A pair that cannot describe a population is refused rather than printed: every operator holds at least one host. */
  if (operators > hosts) return null;
  return {
    hosts,
    operators,
    text: `${hosts.toLocaleString("en-US")} hosts · ${operators.toLocaleString("en-US")} operators`,
  };
}
