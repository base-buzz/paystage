/**
 * The one VouchGuard call that leaves its own Worker for the account layer (#1632).
 *
 * `+ Create Key` on vouchguard.app creates the key against the console's existing
 * `POST /api/developers/apps` account layer (`#1631`) so the key is the same `psk_…` record every
 * other property uses. The browser calls this app's own `/api/keys` route, which proxies the
 * request server-side: no CORS widening, no secret in the browser, and no second account store.
 * The caller never passes a property; this route always creates on `vouchguard.app`.
 */

export const VOUCHGUARD_PROPERTY = "vouchguard.app";
export const DEFAULT_CONSOLE_ORIGIN = "https://paystage.xyz";

export interface KeyProxyResult {
  status: number;
  body: unknown;
}

export function consoleOriginFor(env: Record<string, string | undefined> = process.env): string {
  const raw = (env.PAYSTAGE_CONSOLE_ORIGIN ?? env.PAYSTAGE_CONSOLE_URL ?? DEFAULT_CONSOLE_ORIGIN).trim();
  return raw.replace(/\/+$/, "");
}

export async function proxyCreateKey(options: {
  origin?: string;
  fetchImpl?: typeof fetch;
} = {}): Promise<KeyProxyResult> {
  const base = (options.origin ?? consoleOriginFor()).replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(`${base}/api/developers/apps`, {
      method: "POST",
      cache: "no-store",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ property: VOUCHGUARD_PROPERTY }),
    });
  } catch {
    return { status: 502, body: { error: "key_service_unavailable" } };
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = { error: "key_service_unreadable" };
  }
  return { status: response.status, body };
}
