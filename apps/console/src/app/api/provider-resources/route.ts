import { PROVIDER_RESOURCES, PROVIDER_VERIFICATION } from "@/lib/provider-resources";

/**
 * The whole provider record, with its provenance in the headers (#774).
 *
 * The page shows twelve linked sellers and the distribution; this serves every row so a reader can
 * re-derive the numbers and call any path. A static artefact, not a query: the record is the committed
 * observation, and the date travels in the body and in `x-provider-capture` so a saved copy keeps it.
 */
export const dynamic = "force-static";

export function GET(): Response {
  if (!Array.isArray(PROVIDER_RESOURCES.providers) || PROVIDER_RESOURCES.providers.length === 0) {
    return new Response("# the provider record is empty or unreadable\n", {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }
  return new Response(JSON.stringify({ ...PROVIDER_RESOURCES, verification: PROVIDER_VERIFICATION }, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=3600",
      "x-provider-source": PROVIDER_RESOURCES.source.name,
      "x-provider-capture": PROVIDER_RESOURCES.source.capturedOn ?? "unknown",
      "x-provider-detail-read": PROVIDER_RESOURCES.source.detailReadOn ?? "unknown",
    },
  });
}
