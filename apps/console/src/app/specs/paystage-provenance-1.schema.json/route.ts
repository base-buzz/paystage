import SCHEMA from "@/lib/paystage-provenance-1.schema.json";

/**
 * `/specs/paystage-provenance-1.schema.json` — the JSON Schema for
 * `extensions["paystage.provenance"]`, the four-field provenance object every derived-data x402
 * challenge on api.paystage.xyz carries (#1824).
 *
 * The canonical public URL is the schema's own `$id`; the API host also serves the same document
 * at `/schema/paystage-provenance-1`. Both copies are the committed schema file, checked against
 * `docs/specs/provenance-extension.md` and the snapshot bytes by
 * `scripts/check-provenance-extension.mjs`.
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
