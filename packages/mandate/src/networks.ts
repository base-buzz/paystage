/**
 * CAIP-2 network ids and the one place that turns one into a readable label (#1037).
 *
 * A chain has one CAIP-2 id and one display name. The pass, the dashboard and (later) the console
 * must import this module rather than spell the same chain three ways. The label map is the one in
 * `docs/plan/network-support.md` §4: Base, Solana, Arbitrum One and Polygon PoS. A chain that is not
 * in the map is printed as its own CAIP-2 id — never guessed into a name — and a surface omits the
 * line entirely when the signed object names no network.
 *
 * `NETWORK_LABELS`, `networkLabel` and `networkLine` moved here from
 * `apps/vouchguard/src/lib/pass-limits.ts`; that module re-exports them for its callers.
 */

/**
 * The CAIP-2 ids the policy schema accepts.
 *
 * Mirrors `NETWORK_ID` in `packages/policy/src/schema.ts` (the policy schema is its source of truth).
 * The mandate package has no importable copy: the policy regex is a private const, and this package
 * already depends on `@paystage/policy` only for its published API. The same pattern is deliberately
 * repeated here so `issue()` and `verify()` reject a non-CAIP-2 network id at the source.
 */
export const NETWORK_ID = /^(eip155:\d+|solana:\*|solana:[1-9A-HJ-NP-Za-km-z]{32,44})$/;

/**
 * The named chains, by CAIP-2 id. Deliberately only the four in the plan: an id outside this map is
 * echoed as itself rather than given an invented display name.
 */
export const NETWORK_LABELS: Readonly<Record<string, string>> = Object.freeze({
  "eip155:8453": "Base",
  "eip155:42161": "Arbitrum One",
  "eip155:137": "Polygon PoS",
});

/** Every Solana CAIP-2 id names the same chain; the cluster suffix is not part of the display name. */
const SOLANA_ID = /^solana:(?:\*|[1-9A-HJ-NP-Za-km-z]{32,44})$/;

/** A known label, or the CAIP-2 id itself when the map does not name it. */
export function networkLabel(network: string): string {
  if (Object.hasOwn(NETWORK_LABELS, network)) return NETWORK_LABELS[network] ?? network;
  if (SOLANA_ID.test(network)) return "Solana";
  return network;
}

/**
 * `Base · Solana`, or `null` when the list is absent or names nothing.
 *
 * `undefined`, `null`, `[]` and a list of only empty strings all return `null`: the caller prints no
 * line and no default. Calling code must not replace `null` with "Base" or a dash box.
 */
export function networkLine(networks: readonly string[] | null | undefined): string | null {
  if (!networks || networks.length === 0) return null;
  const labels = networks
    .filter((network): network is string => typeof network === "string" && network.trim() !== "")
    .map(networkLabel);
  return labels.length === 0 ? null : labels.join(" · ");
}
