import { NextResponse } from "next/server";

import { listHostedEndpoints } from "@/lib/hosted-registry";
import { MINT402_ENVELOPE_SCHEMA_ID } from "@/lib/mint/contract";
import { buildMint402Discovery } from "@/lib/mint/discovery";
import { readHostedHealth } from "@/lib/mint/hosted-health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const HEADERS = {
  "cache-control": "no-store",
  "access-control-allow-origin": "*",
  "x-mint402-schema": MINT402_ENVELOPE_SCHEMA_ID,
} as const;

/**
 * `GET /api/mint/contract` — the contract and the endpoints in one call.
 *
 * The same document answers at `/.well-known/x402` on mint402.xyz (middleware rewrite) and at
 * `/.well-known/mint402.json` on every host. It carries the schema ids, the handshake's shape, and every registered
 * endpoint with its own uptime and last-success timestamp beside it. No endpoint is ranked: registry order is kept.
 *
 * A registry that cannot be read is reported as `registry.available: false` with an empty list rather than a 503:
 * the contract itself is still true, and an agent should be able to read the schema even when there are no rows.
 */
export async function GET(request: Request): Promise<Response> {
  const origin = new URL(request.url).origin;
  const list = await listHostedEndpoints();
  const health = await readHostedHealth();

  const document = buildMint402Discovery({
    origin,
    endpoints: list.ok ? list.rows : [],
    health: health.rows,
    healthAvailable: health.ok,
    registry: list.ok
      ? { available: true, source: list.source }
      : { available: false, reason: list.reason },
  });

  return NextResponse.json(document, { status: 200, headers: HEADERS });
}
