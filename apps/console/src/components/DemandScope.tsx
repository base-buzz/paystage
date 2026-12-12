import {
  DEMAND_ENDPOINTS_ONLY,
  DEMAND_ENDPOINTS_ONLY_NOTE,
  THIRD_PARTY_DEMAND,
  THIRD_PARTY_DEMAND_NOTE,
} from "@/lib/demand-scope";

/**
 * The one caption every demand figure renders (#920).
 *
 * Two variants, one shape: `our-endpoints-only` for a figure drawn from our event log, our probes or our walk, and
 * `third-party` for a counter we read from someone else. `data-demand-scope` is the marker
 * `scripts/check-demand-labels.mjs` looks for, so a publisher that drops the component is red without the check
 * parsing prose.
 */
export function DemandScope({
  source,
  thirdParty = false,
  note,
}: {
  source: string;
  thirdParty?: boolean;
  note?: string;
}) {
  const label = thirdParty ? THIRD_PARTY_DEMAND : DEMAND_ENDPOINTS_ONLY;
  const sentence = thirdParty ? THIRD_PARTY_DEMAND_NOTE : DEMAND_ENDPOINTS_ONLY_NOTE;

  return (
    <p
      data-demand-scope={thirdParty ? "third-party" : "our-endpoints-only"}
      style={{ margin: "8px 0 0", fontSize: 12.5, lineHeight: 1.55, opacity: 0.8 }}
    >
      <strong>{label}.</strong> {sentence} <strong>Source:</strong> {source}.
      {note ? ` ${note}` : null}
    </p>
  );
}
