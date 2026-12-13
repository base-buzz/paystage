/**
 * CAIP-2 network ids and the one place that turns one into a readable label.
 *
 * A chain has one CAIP-2 id and one display name. If the pass, the console and the policy layer each
 * carry their own spelling, the same chain appears as "Base", "base" and `eip155:8453` on three
 * surfaces — which is how a reader concludes the product does not know what chain it is on.
 *
 * **Unknown-id behaviour:** `networkLabel()` returns `null` for an id this table does not name. It
 * never returns the raw id as if it were a label. `networkLine()` renders an unknown id as
 * `Unrecognised network (<id>)`, so the raw id is always visibly marked as unknown rather than
 * silently presented as a name.
 *
 * **Solana is planned but not advertised.** The label exists so a mandate that names a Solana
 * network renders honestly, not so a surface can add Solana on its own. No default list lives here:
 * a pass prints only the networks the signed object carried.
 */

/** CAIP-2 ids the policy evaluator can match: EVM chains, Solana networks, and `@x402/svm`'s wildcard. */
export const NETWORK_ID = /^(eip155:\d+|solana:\*|solana:[1-9A-HJ-NP-Za-km-z]{32,44})$/;

/**
 * The named chains, by CAIP-2 id: the four in the #1037 decision. Deliberately small — anything else
 * stays visibly unknown. Solana is here so a mandate that names it renders honestly; no surface
 * advertises it before a settlement we have seen exists.
 */
export const NETWORK_LABELS: Readonly<Record<string, string>> = Object.freeze({
  "eip155:8453": "Base",
  "eip155:42161": "Arbitrum One",
  "eip155:137": "Polygon PoS",
});

/** Every Solana CAIP-2 id names the same chain; the cluster suffix is not part of the display name. */
const SOLANA_PREFIX = "solana:";

/**
 * The display name for a CAIP-2 id, or `null` when the id is not one this module names.
 *
 * An unknown id is never echoed as a label: a caller that wants to show it must say it is unknown
 * (see `networkLine()`), so a reader is never told a raw id is the chain's name.
 */
export function networkLabel(id: string): string | null {
  if (typeof id !== "string" || id === "") return null;
  if (Object.hasOwn(NETWORK_LABELS, id)) return NETWORK_LABELS[id];
  if (id.startsWith(SOLANA_PREFIX)) return "Solana";
  return null;
}

/**
 * One line for a stored network list, or `null` when there is nothing to say.
 *
 * `undefined`, `null` and `[]` all return `null` — the caller prints no line and no default. A
 * non-empty list returns its labels joined by ` · `; an id the label table does not name is shown as
 * `Unrecognised network (<id>)`, never as a bare id.
 */
export function networkLine(ids: readonly string[] | undefined | null): string | null {
  if (!Array.isArray(ids)) return null;
  const labels = ids
    .filter((id): id is string => typeof id === "string" && id !== "")
    .map((id) => networkLabel(id) ?? `Unrecognised network (${id})`);
  return labels.length === 0 ? null : labels.join(" · ");
}
