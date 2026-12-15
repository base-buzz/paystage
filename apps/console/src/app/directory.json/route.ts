import { DIRECTORY, directorySearchPayload } from "@/lib/directory";

/**
 * `/directory.json` — the same directory the page renders, for agents, and the free search over it (#1268).
 *
 * It serves the committed snapshot unchanged when there are no query parameters. A query filters that
 * same snapshot over HTTP: `?q=weather`, `?host=`, `?category=`, `?method=`, `?minPrice=`, `?maxPrice=`.
 * There is no payment challenge and no meter on this route: the discovery step stays free.
 *
 * `/directory` reads the same module, and `apps/console/tests/directory.test.ts` asserts the two carry
 * the same rows, so this endpoint cannot drift into a second, more flattering copy.
 */
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const payload = directorySearchPayload(DIRECTORY, params);
  return new Response(JSON.stringify(payload, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=300, s-maxage=300",
      "access-control-allow-origin": "*",
    },
  });
}
