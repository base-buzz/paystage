import { NextResponse } from "next/server";

import { TOKEN_TYPES } from "@cloudflare/privacypass-ts";

import { getPrivacyPassIssuer } from "@/lib/private-rail/keys";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `/.well-known/private-token-issuer-directory` — RFC 9578 §4.3 issuer configuration for the mint402 issuer.
 *
 * Middleware rewrites the well-known path here because the App Router ignores dot-prefixed segments. `issuer-request-uri`
 * is relative so the same document works on mint402.xyz and on localhost; the Privacy Pass client resolves it against
 * the issuer name.
 */
export async function GET(): Promise<Response> {
  try {
    const { publicKeyBytes } = await getPrivacyPassIssuer();
    return NextResponse.json(
      {
        "issuer-request-uri": "/api/private-token/issue",
        "token-keys": [
          {
            "token-type": TOKEN_TYPES.BLIND_RSA.value,
            "token-key": Buffer.from(publicKeyBytes).toString("base64url"),
            "not-before": 0,
          },
        ],
      },
      {
        status: 200,
        headers: {
          "content-type": "application/private-token-issuer-directory",
          "cache-control": "public, max-age=300",
          "access-control-allow-origin": "*",
        },
      },
    );
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: "issuer_key_unavailable",
        detail: error instanceof Error ? error.message : "the Privacy Pass issuer key could not be loaded",
      },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
}
