/**
 * #1578 — the non-EVM payee gap, as the payee page states it.
 *
 * The figures come from `non-evm-gap.generated.json`, which `scripts/gen-non-evm-gap.mjs` derives
 * from the 2026-12-16 clean pass and the dated re-probe record. The page types none of them.
 *
 * What the reader must be able to tell from the page, in this order:
 *
 *   - the 107 non-EVM payees are **labelled `skipped_non_evm`, not collected** (106 Solana, 1 Stellar);
 *   - they sit on **127 hosts** (a payee is not a host), measured on the clean pass's date;
 *   - the hosts usually also speak EVM: the **19-of-20 sample** of 2026-12-17 and the fuller
 *     2026-12-25 read both say so, so a second collector is not what covers the hosts;
 *   - and neither misreading is allowed: not "107 sellers have no payee", not "the collector
 *     covers Solana".
 */
import record from "@/lib/non-evm-gap.generated.json";

export type NonEvmGap = typeof record;

export const NON_EVM_GAP: NonEvmGap = record;

/** The label a non-EVM payee carries in the store when the Base-EVM collector does not read it. */
export const NON_EVM_GAP_LABEL = record.label;

/** True only when the gap is labelled and no non-EVM observation was collected. */
export function isLabelledNotCollected(gap: NonEvmGap = record): boolean {
  return gap.label === "skipped_non_evm" && gap.collected === false;
}

/** The chain split as one phrase, e.g. `106 Solana, 1 Stellar`. */
export function chainSplitPhrase(gap: NonEvmGap = record): string {
  const parts: string[] = [];
  if (gap.chains.solana > 0) parts.push(`${gap.chains.solana} Solana`);
  if (gap.chains.stellar > 0) parts.push(`${gap.chains.stellar} Stellar`);
  return parts.join(", ");
}

/** The sample as one phrase, e.g. `19 of 20 sampled hosts also advertised an EVM payee`. */
export function samplePhrase(gap: NonEvmGap = record): string {
  const { sampled, alsoEvm, onlyNonEvm, onlyNonEvmHost } = gap.sample;
  if (!sampled || alsoEvm === null) return "no EVM-also sample is recorded";
  return (
    `${alsoEvm} of ${sampled} sampled hosts also advertised an EVM payee` +
    (onlyNonEvm && onlyNonEvmHost ? `; ${onlyNonEvm} (${onlyNonEvmHost}) answered the non-EVM chain only` : "")
  );
}

/** The fuller read as one phrase, or null when it was not taken. */
export function fullReadPhrase(gap: NonEvmGap = record): string | null {
  const read = gap.fullRead;
  if (!read.answered) return null;
  return `${read.alsoEvm} of ${read.answered} answering hosts also advertised an EVM payee (${read.sharePct}%) on ${read.date}`;
}
