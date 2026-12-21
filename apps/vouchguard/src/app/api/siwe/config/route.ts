import { NextResponse } from "next/server";

import { reownProjectId, siweMobileEnabled } from "@/lib/siwe-env";

/**
 * `GET /api/siwe/config` (#1738) — what the browser wallet path needs from the server.
 *
 * The Reown project id is configuration, not a secret the browser must not see (AppKit embeds it in
 * every WalletConnect URL), but a client component must not read `process.env` in this app either: the
 * Worker sets its variables at request time, so a value a client module read could disagree with the
 * server render. So the value is resolved here and fetched once by `@paystage/siwe/client`.
 *
 * `projectId: ""` is a real answer: the mobile path is off and the sign-in sentence says to open the
 * page in a wallet browser instead. Nothing here is a credential for the app itself.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    {
      projectId: siweMobileEnabled() ? reownProjectId() : "",
      appName: "VouchGuard",
      appDescription: "Sign in to your VouchGuard passes with your wallet.",
      logoutPath: "/api/auth/sign-out",
    },
    { headers: { "cache-control": "no-store" } },
  );
}
