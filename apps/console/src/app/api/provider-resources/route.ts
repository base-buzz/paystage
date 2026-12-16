import { PROVIDER_PATHS } from "@/lib/provider-paths";
import {
  PRICED_PROVIDER_CAPTURE_DATE,
  PRICED_PROVIDER_POPULATION,
  PROVIDER_PAYEE_GROUPS,
  PROVIDER_RESOURCES,
  PROVIDER_VERIFICATION,
} from "@/lib/provider-resources";

/**
 * The whole provider record, with its provenance in the headers (#774).
 *
 * The page shows twelve linked sellers and the distribution; this serves every row so a reader can
 * re-derive the numbers and call any path. A static artefact, not a query: the record is the committed
 * observation, and the date travels in the body and in `x-provider-capture` so a saved copy keeps it.
 *
 * #778: the same response carries the page-derived path list and its path-probe evidence, so the count the
 * observatory publishes can be replaced by the paths a reader can actually call.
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
   * #962: `distribution.pricedSellers` is a count with a population and a capture date. The two fields sit
   * beside the count in the same object so a consumer cannot read the number without them; the source
   * object keeps the list capture and detail read dates as before.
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
