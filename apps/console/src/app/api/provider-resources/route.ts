import { endpointProvenance } from "@/lib/derived-provenance";
import { PROVIDER_PATHS } from "@/lib/provider-paths";
import {
  PRICED_PROVIDER_CAPTURE_DATE,
  PRICED_PROVIDER_POPULATION,
  PROVIDER_PAYEE_GROUPS,
  PROVIDER_RESOURCES,
  PROVIDER_VERIFICATION,
  sharedPayeeFigureGroups,
} from "@/lib/provider-resources";
import { PAYEE_SWEEP } from "@/lib/payee-sweep";

/**
 * The whole provider record, with its provenance in the headers (#774).
 *
 * The page shows twelve linked host listings and the distribution; this serves every row so a reader can
 * re-derive the numbers and call any path. A static artefact, not a query: the record is the committed
 * observation, and the date travels in the body and in `x-provider-capture` so a saved copy keeps it.
 *
 * #778: the same response carries the page-derived path list and its path-probe evidence, so the count the
 * observatory publishes can be replaced by the paths a reader can actually call.
 *
 * #964: the body also carries `provenance` — the artefact path, the sha256 prefix of its committed bytes and
 * the read date taken from the artefact. The headers name the source and its dates; the block is what a saved
 * copy can hash. Additive: no existing field is altered.
 * #1115: the response also carries every shared-payee figure group with its host listings, so the page can
 * render one payee total once and a reader can still inspect every host listing behind it.
 */
export const dynamic = "force-static";

export function GET(): Response {
  if (!Array.isArray(PROVIDER_RESOURCES.providers) || PROVIDER_RESOURCES.providers.length === 0) {
    return new Response("# the provider record is empty or unreadable\n", {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }
  /**
   * #962's labelled `distribution` and #964's `provenance` both ship: the row predates #962, so taking its side would have dropped a field
   * that tells a reader the count's population and capture date.
   */
  const body = {
    ...PROVIDER_RESOURCES,
    distribution: {
      ...PROVIDER_RESOURCES.distribution,
      countPopulation: PRICED_PROVIDER_POPULATION,
      captureDate: PRICED_PROVIDER_CAPTURE_DATE,
    },
    /** #1116: the payee-de-duplicated distribution beside the host-listing one, with its proxy label. */
    payeeDistribution: PROVIDER_PAYEE_GROUPS,
    verification: PROVIDER_VERIFICATION,
    pathProbe: PROVIDER_PATHS,
    provenance: endpointProvenance("/api/provider-resources"),
    sharedPayeeFigures: {
      method:
        "one group per payee address and identical transfers7d + income7dUsd; a listed figure is the payee's 7-day total, repeated on each host listing behind it, never summed per host",
      population: "host listings in this record that share a payee address and report an identical 7-day figure pair",
      payeeSweepDate: PAYEE_SWEEP.sweepDate,
      groups: sharedPayeeFigureGroups(),
    },
  };
  return new Response(JSON.stringify(body, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=3600",
      "x-provider-source": PROVIDER_RESOURCES.source.name,
      "x-provider-capture": PROVIDER_RESOURCES.source.capturedOn ?? "unknown",
      "x-provider-detail-read": PROVIDER_RESOURCES.source.detailReadOn ?? "unknown",
      "x-provider-paths-sampled": `${PROVIDER_PATHS.population.pathsRead} paths on ${PROVIDER_PATHS.population.providersSampled} pages, ${PROVIDER_PATHS.sampledOn}`,
      "x-provider-payee-snapshot": PROVIDER_PAYEE_GROUPS.source.capturedOn ?? "unknown",
    },
  });
}
