import {
  PROVENANCE_COLORS,
  PROVENANCE_LABELS,
  PROVENANCE_TITLES,
} from "@/lib/provenance";
import type { ProvenanceLabel } from "@/lib/provenance";

/**
 * The four labels, side by side, with their counts and the sentence that says what each one means.
 *
 * The event feed carries the same numbers in its heading, but the trust page prints them once as a ledger so a reader
 * can see the whole population before scrolling a single row. A zero is printed, not omitted: an absent label would
 * read as "we did not count" rather than "nobody with that label called".
 */
export function ProvenanceLedger({ counts }: { counts: Record<ProvenanceLabel, number> }) {
  return (
    <ul className="provenance-ledger" aria-label="Calls per source, last 24 hours">
      {PROVENANCE_LABELS.map((label) => (
        <li key={label} title={PROVENANCE_TITLES[label]}>
          <span aria-hidden style={{ color: PROVENANCE_COLORS[label] }}>
            ●
          </span>
          <strong>{counts[label]}</strong>
          <code>{label}</code>
        </li>
      ))}
    </ul>
  );
}
