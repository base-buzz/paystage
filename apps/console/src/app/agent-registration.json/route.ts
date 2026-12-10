import { NextResponse } from "next/server";

/**
 * The apex copy of `/.well-known/agent-registration.json`.
 *
 * The API host publishes the registration document for crawlers that meet it first; a crawler that
 * only looks at the apex got a 404 while the same file was one subdomain away. Both hosts now answer
 * the same schema and describe the same operator — the API host is where the paid routes answer, the
 * apex is where the project is described.
 *
 * Served at `/.well-known/agent-registration.json` through the middleware rewrite (the App Router
 * does not route dot-prefixed segments), so the body is not a static copy that can drift from the
 * JSON shape the API host returns.
 *
 * This is standards-completeness, not a discovery channel (#611): no client we could measure fetches
 * it, and nothing here should be described as getting the project found.
 */
export const dynamic = "force-static";
export const revalidate = 3600;

const BASE = "https://api.paystage.xyz";

export function GET() {
  return NextResponse.json(
    {
      schema: "agent-registration/1",
      name: "PayStage",
      description:
        "Independent pre-payment checks for x402 agents — payee safety and the buyer's own policy.",
      url: "https://paystage.xyz",
      documentation: `${BASE}/SKILL.md`,
      capabilities: `${BASE}/v1/capabilities`,
      paid_resources: `${BASE}/.well-known/x402`,
      operator: { role: "project team", contact: `${BASE}/v1/capabilities` },
      network: "eip155:8453",
      note: "A registry may list these endpoints; none of them is a claim about delivery, only about what the check answers.",
    },
    {
      headers: {
        "cache-control": "public, max-age=3600",
        "access-control-allow-origin": "*",
      },
    },
  );
}
