import { proxyCreateKey } from "@/lib/key-service";

/**
 * `POST /api/keys` — the vouchguard.app side of `+ Create Key` (#1632).
 *
 * Proxies to the console's `POST /api/developers/apps` with `property: "vouchguard.app"` and
 * returns the one-time `psk_…` key. No body is read from the browser, so the property cannot be
 * pointed at another site and nothing the caller sends is reflected. `no-store` because the
 * response carries a secret that is shown once.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(): Promise<Response> {
  const result = await proxyCreateKey();
  return new Response(JSON.stringify(result.body), {
    status: result.status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
