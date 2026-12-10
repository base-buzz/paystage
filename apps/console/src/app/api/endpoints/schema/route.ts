import { NextResponse } from "next/server";

import { endpointRegistrySchema } from "@/lib/endpoint-registry";

export const dynamic = "force-dynamic";

/**
 * `GET /api/endpoints/schema` (#960) — the pointer in the public registry resolves to a real document.
 *
 * The schema is built in `endpoint-registry.ts` beside the payload builder, so the served shape and the documented
 * shape are the same code path rather than two files that drift.
 */
export async function GET(): Promise<Response> {
  return NextResponse.json(endpointRegistrySchema(), {
    status: 200,
    headers: {
      "cache-control": "public, max-age=3600, s-maxage=86400",
      "access-control-allow-origin": "*",
    },
  });
}
