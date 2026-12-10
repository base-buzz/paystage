import { NextResponse } from "next/server";

import approvedFile from "../../../../data/endpoint-registry.approved.json";
import { buildPublicRegistry, ENDPOINT_PUBLIC_PATH, type RegistryEntry } from "@/lib/endpoint-registry";

export const dynamic = "force-dynamic";

/**
 * `/.well-known/paystage-endpoints.json` (#960) — the crawlable half.
 *
 * The input is one committed file, `apps/console/data/endpoint-registry.approved.json`, which a human edits. A
 * submission never reaches it: the POST route writes `pending` rows to a separate queue. `buildPublicRegistry` also
 * filters on `status === "approved"`, so even a malformed or mixed file cannot publish a pending row.
 *
 * `generatedAt` is the response time and `count` is the number of entries actually served. A directory that caches
 * this can tell a stale copy from a live one, and `schema` points at the JSON Schema next door rather than asking a
 * reader to infer the shape.
 */
export async function GET(): Promise<Response> {
  const entries = (approvedFile as { entries?: unknown }).entries;
  const body = buildPublicRegistry(Array.isArray(entries) ? (entries as RegistryEntry[]) : []);

  return NextResponse.json(body, {
    status: 200,
    headers: {
      // Short enough that a human approval is visible quickly, long enough that a crawler does not hammer the Worker.
      "cache-control": "public, max-age=60, s-maxage=300",
      "access-control-allow-origin": "*",
      // A directory should be able to find the human page and the schema from the machine document.
      link: `<https://paystage.xyz/register>; rel="describedby", <https://paystage.xyz/api/endpoints/schema>; rel="describedby"`,
      "x-paystage-registry": ENDPOINT_PUBLIC_PATH,
    },
  });
}
