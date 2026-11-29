/**
 * The provenance vocabulary a public aggregate may count (AGENTS.md rule 3).
 *
 * `events.source` records who caused a call. The four labels are the whole vocabulary: our load
 * generator, our own probes, an agent acting for its operator, and a caller we cannot place. No label
 * grades motive, and `operator-agent` is a claim the caller makes, not one inferred from an IP.
 *
 * Old rows keep their stored bytes (`real`, `synthetic`, `test`, `free-tier`) for one release. They are // provenance-wording: stored-value
 * mapped on read, never rewritten, so the historical counts still add up. New writes use the labels
 * below; `scripts/check-provenance-table.mjs` fails if an aggregate learns a source outside this set.
 */
export const PROVENANCE_LABELS = [
  "dev-loadgen",
  "our-probe",
  "operator-agent",
  "unknown-agent",
] as const;

export type ProvenanceLabel = (typeof PROVENANCE_LABELS)[number];

/** Stored values that predate this vocabulary. Read for one release, then a later migration can tighten. */
export const LEGACY_SOURCE_LABELS = ["real", "synthetic", "test", "free-tier"] as const; // provenance-wording: stored-value

/**
 * How a legacy stored value maps onto the new vocabulary.
 *
 * `real` was the default for an absent or invalid header, so it never proved a caller was external.
 * It maps to `unknown-agent`, not `operator-agent`: the code knew only that no label arrived.
 * `free-tier` described what a call cost, not who caused it, so it also lands in `unknown-agent`;
 * the free/paid fact survives in `events.decision`.
 */
export const LEGACY_SOURCE_ALIAS: Readonly<Record<string, ProvenanceLabel>> = {
  "synthetic": "dev-loadgen", // provenance-wording: stored-value
  "test": "our-probe",
  "real": "unknown-agent",
  "free-tier": "unknown-agent",
};

/** Labels this project caused on purpose. Used to keep our own traffic out of "not ours" counts. */
export const OWN_PROVENANCE: ReadonlySet<ProvenanceLabel> = new Set(["dev-loadgen", "our-probe"]);

export function isOwnProvenance(label: ProvenanceLabel): boolean {
  return OWN_PROVENANCE.has(label);
}

/** A short label for rendered copy. The machine value is always the four-label vocabulary above. */
export const PROVENANCE_TITLES: Readonly<Record<ProvenanceLabel, string>> = {
  "dev-loadgen": "our loadgen",
  "our-probe": "our probe",
  "operator-agent": "operator agent",
  "unknown-agent": "unknown agent",
};

export const PROVENANCE_COLORS: Readonly<Record<ProvenanceLabel, string>> = {
  "dev-loadgen": "#8bb4ff",
  "our-probe": "#9aa0b0",
  "operator-agent": "#6ee7b7",
  "unknown-agent": "#c9a86a",
};

/**
 * Normalise a stored or header value to the four-label vocabulary.
 *
 * Anything unrecognised is `unknown-agent`. That is the honest default: a missing header, a typo and
 * a value from a newer release all mean the same thing to this reader — we cannot name the agent.
 */
export function normalizeSource(raw: string | null | undefined): ProvenanceLabel {
  const value = (raw ?? "").trim().toLowerCase();
  if ((PROVENANCE_LABELS as readonly string[]).includes(value)) return value as ProvenanceLabel;
  return LEGACY_SOURCE_ALIAS[value] ?? "unknown-agent";
}

/** An empty count record, so a payload can say "zero" instead of omitting a label. */
export function emptyProvenanceCounts(): Record<ProvenanceLabel, number> {
  return {
    "dev-loadgen": 0,
    "our-probe": 0,
    "operator-agent": 0,
    "unknown-agent": 0,
  };
}
