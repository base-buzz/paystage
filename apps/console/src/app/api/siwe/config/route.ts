import { NextResponse } from "next/server";

import { reownProjectId, siweMobileEnabled } from "@/lib/siwe-env";

/**
 * `GET /api/siwe/config` (#1738) — what the browser wallet path needs from the server.
 *
 * The Reown project id is configuration, not a secret the browser must not see (AppKit embeds it in
 * every WalletConnect URL), but a client component must not read `process.env` in this app: Next
 * inlines `NEXT_PUBLIC_*` at build time while @opennextjs/cloudflare copies the Worker's request-time
 * environment onto `process.env`, so the two renders can disagree (React #418, `check-client-env`).
 * So the value is resolved here and fetched once by `@paystage/siwe/client`.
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
      appName: "PayStage",
      appDescription: "Sign in to PayStage with your wallet.",
      logoutPath: "/api/siwe/logout",
    },
    { headers: { "cache-control": "no-store" } },
  );
}
