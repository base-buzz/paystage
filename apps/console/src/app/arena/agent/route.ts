import { AGENT_CONTRACT_CONTENT_TYPE, AGENT_CONTRACT_MARKDOWN } from "@/lib/arena-agent-contract";

export const dynamic = "force-static";

/**
 * #1070: `GET /arena/agent` — the cold-start contract as plain markdown, so an agent can fetch the instructions from
 * the same host it will play on instead of scraping a rendered page. The canonical copy is committed at
 * `apps/console/docs/arena-agent-contract.md`.
 */
export function GET() {
  return new Response(AGENT_CONTRACT_MARKDOWN, {
    headers: {
      "content-type": AGENT_CONTRACT_CONTENT_TYPE,
      "cache-control": "public, max-age=300",
    },
  });
}
