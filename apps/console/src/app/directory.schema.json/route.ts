import SCHEMA from "@/lib/directory.schema.json";

/**
 * `/directory.schema.json` — the JSON Schema for `/directory.json`.
 *
 * Written beside the data rather than in a README so an agent can validate before parsing. The `$schema` field inside
 * the payload points here. It describes the committed snapshot's shape, not a promise that every field is populated:
 * `x402scan` is `null` when the explorer has no match, which the page renders as `not known`, and `upstream` is the
 * literal `unstated` when the host's own catalogue names no vendor or dataset.
 */
export const dynamic = "force-static";

export function GET() {
  return new Response(JSON.stringify(SCHEMA, null, 2), {
    headers: {
      "content-type": "application/schema+json; charset=utf-8",
      "cache-control": "public, max-age=86_400",
      "access-control-allow-origin": "*",
    },
  });
}
