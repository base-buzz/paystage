/**
 * `/.well-known/paystage.json` on the API host.
 *
 * The canonical manifest is the apex copy (`apps/console/src/lib/agent-manifest.ts`), rendered at
 * `https://paystage.xyz/.well-known/paystage.json`. A crawler that only ever meets the API host —
 * because that is where `/mcp` and the paid x402 routes live — had no manifest at all: it answered 404
 * while the same path was one subdomain away.
 *
 * This is deliberately a smaller document, not a second hand-written copy of the whole manifest. The
 * tool list is read from `TOOL_NAMES`, the one list the server registers, so this host and the apex
 * cannot disagree about which tools exist; everything the API does not know (policy, dependency
 * statement, reliability measurements) stays on the canonical copy and is linked from `canonical`.
 *
 * A tool list that drifts is the exact failure `check-agent-tool-parity` exists for, and the
 * discovery check asserts this file's tool names against the apex manifest's on every run.
 */
import { Hono } from "hono";
import { TOOL_NAMES } from "@paystage/mcp/tools";

export const wellKnownManifestRoutes = new Hono();

const BASE = "https://api.paystage.xyz";

wellKnownManifestRoutes.get("/.well-known/paystage.json", (c) => {
  const body = {
    name: "PayStage",
    description:
      "Pre-payment checks for x402 agents: payee safety plus the caller's own policy. Read-only — holds no keys, never signs.",
    homepage: "https://paystage.xyz",
    repository: "https://github.com/base-buzz/paystage",
    /** The full document (versions, dependencies, reliability, access) lives on the apex. */
    canonical: "https://paystage.xyz/.well-known/paystage.json",
    holds_keys: false,
    signs_transactions: false,
    tools: TOOL_NAMES.map((name) => ({ name })),
    tool_count: TOOL_NAMES.length,
    machine_surfaces: {
      manifest: `${BASE}/.well-known/paystage.json`,
      x402: `${BASE}/.well-known/x402`,
      mcp_card: `${BASE}/.well-known/mcp.json`,
      agent_registration: `${BASE}/.well-known/agent-registration.json`,
      openapi: `${BASE}/openapi.json`,
      llms: `${BASE}/llms.txt`,
      sitemap: `${BASE}/sitemap.xml`,
      health: `${BASE}/health`,
    },
    note: "The tool list is derived from the server's TOOL_NAMES. The canonical manifest is the apex copy; this host names the same tools rather than copying the prose.",
  };
  return c.json(body, 200, {
    "cache-control": "public, max-age=3600",
    "access-control-allow-origin": "*",
  });
});
