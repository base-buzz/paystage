import { NextResponse } from "next/server";

import { getCashuKeyset } from "@/lib/private-rail/cashu";

export const runtime = "nodejs";
export const dynamic = "force-static";

/** `GET /api/private-ecash/keys` — the mint402 Cashu keyset in NUT-01 shape (public keys only). */
export async function GET(): Promise<Response> {
  const keyset = getCashuKeyset();
  return NextResponse.json(
    {
      keysets: [
        {
          id: keyset.id,
          unit: keyset.unit,
          active: true,
          input_fee_ppk: 0,
          keys: keyset.keys,
          unit_scale: keyset.unit_scale,
          mint: keyset.mint,
        },
      ],
    },
    { status: 200, headers: { "cache-control": "public, max-age=300", "access-control-allow-origin": "*" } },
  );
}
