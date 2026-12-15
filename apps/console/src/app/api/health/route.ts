/**
 * `/api/health` — a free liveness document for the console Worker's hosts (#1268).
 *
 * The RFC 9727 catalogs on 402board.com, mint402.xyz and paystage.xyz point `status` here so an
 * agent can check the host is answering before it reads the spec or the free directory. It is
 * deliberately not a readiness score for the paid API: that lives at `api.paystage.xyz/health`.
 */
export const dynamic = "force-dynamic";

const BOARD_HOSTS = new Set(["402board.com", "www.402board.com", "402board.xyz", "www.402board.xyz"]);
const MINT_HOSTS = new Set(["mint402.xyz", "www.mint402.xyz"]);

function serviceForHost(host: string): string {
  if (BOARD_HOSTS.has(host)) return "402board";
  if (MINT_HOSTS.has(host)) return "mint402";
  return "paystage";
}

function headers(): Headers {
  return new Headers({
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "access-control-allow-origin": "*",
  });
}

export function GET(request: Request): Response {
  const host = (request.headers.get("host") ?? "").split(":")[0].toLowerCase();
  return new Response(JSON.stringify({ ok: true, service: serviceForHost(host), host: host || null }), {
    status: 200,
    headers: headers(),
  });
}

export function HEAD(): Response {
  return new Response(null, { status: 200, headers: headers() });
}
