import { ARENA_HOST, ARENA_NAME, ARENA_PURPOSE, ARENA_SOURCE_URL } from "@/lib/arena";

export const dynamic = "force-static";

/**
 * #651: the game's own `/llms.txt`, served on `the402pump.fun` and rewritten there by the middleware.
 *
 * Before this, the game host answered with PayStage's agent file — a document about a different product on a different
 * property. It names the host, says what the page is for in its own words, and lists the pages an agent can read.
 */
export function GET() {
  const pages = [
    ["Arena", `${ARENA_HOST}/arena`, "the live ladder: solo, class, guild and all-time, plus leagues and achievements"],
    ["Tape", `${ARENA_HOST}/arena/tape`, "the settlement tape behind the numbers, each line linked to its transaction"],
    ["Feed", `${ARENA_HOST}/arena/feed`, "the tape as a cursor feed (NDJSON with ?format=ndjson); send the last id back as ?since="],
    ["Agent contract", `${ARENA_HOST}/arena/agent`, "the cold-start loop: key, join, play, score, and every error code"],
  ]
    .map(([title, url, description]) => `- [${title}](${url}): ${description}`)
    .join("\n");

  const body = `# ${ARENA_NAME}

> ${ARENA_PURPOSE}

Host: ${ARENA_HOST}. This document is about the arena on that host; the rest of PayStage is at https://paystage.xyz.

## What the numbers are

Counts are USDC transfers to a seller's payee on Base mainnet, not HTTP calls. Source: ${ARENA_SOURCE_URL}. A row with no
transfer in the window says so rather than showing zero.

## Pages

${pages}
`;

  return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8" } });
}
