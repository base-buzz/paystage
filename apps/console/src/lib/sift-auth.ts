/**
 * The gate in front of the private Sift dashboard (#668).
 *
 * There is no second identity system here. The operator signs one SIWE message through the existing
 * `/api/siwe` routes and receives the existing `paystage_siwe_session` cookie
 * (`apps/console/src/lib/siwe/session.ts`). This module only answers the two questions the private
 * pages need:
 *
 *   1. is that cookie a live, signed session? and
 *   2. is the recovered address on the operator allowlist?
 *
 * Both the middleware and the score-write endpoint call `authorizeSiftRequest`, so a page and the
 * write behind it cannot drift into two different gates.
 *
 * **Fails closed.** A missing `SIWE_SESSION_SECRET` or a missing/empty `SIFT_OPERATOR_ADDRESSES`
 * refuses the request. A deployment that forgot the allowlist gets a closed dashboard, not an open
 * one.
 */
import { SIWE_SESSION_COOKIE, open } from "@/lib/siwe/session";

export const SIFT_PREFIX = "/prospects";
export const SIFT_PROSPECTS_PATH = "/prospects";
export const SIFT_COSTS_PATH = "/sift/costs";
export const SIFT_SIGN_IN_PATH = "/signin";

export type SiftAuth =
  | { ok: true; address: string }
  | {
      ok: false;
      reason: "no_session" | "invalid_session" | "not_allowlisted" | "gate_unconfigured";
      /** The sentence a refused caller sees. It names the next step, not the secret. */
      message: string;
    };

function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    if (part.slice(0, index).trim() !== name) continue;
    return decodeURIComponent(part.slice(index + 1).trim());
  }
  return null;
}

/** The operator allowlist. Comma-separated addresses; trimmed and lower-cased. */
export function operatorAddresses(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.SIFT_OPERATOR_ADDRESSES ?? "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter((value) => value !== "");
}

/** True for the two dashboard routes. `startsWith` would also catch `/siftish`, so the boundary is explicit. */
/** The dashboard's own pages: every one of them is operator-only. Named without the old `sift` prefix (2026-12-11). */
export const DASHBOARD_PATHS = ["/prospects", "/properties", "/sellers", "/costs", "/admin/packages"] as const;

export function isSiftPath(pathname: string): boolean {
  return DASHBOARD_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/**
 * Gate one request. Reads nothing else from the request: the address comes **only** from the sealed
 * cookie, never from a header or a body.
 */
export async function authorizeSiftRequest(request: Request): Promise<SiftAuth> {
  const allowlist = operatorAddresses();
  if (allowlist.length === 0) {
    return {
      ok: false,
      reason: "gate_unconfigured",
      message:
        "This surface has no operator allowlist configured (SIFT_OPERATOR_ADDRESSES is missing), so it is closed.",
    };
  }

  const token = readCookie(request.headers.get("cookie"), SIWE_SESSION_COOKIE);
  if (!token) {
    return {
      ok: false,
      reason: "no_session",
      message: `Sign in with an operator wallet at ${SIFT_SIGN_IN_PATH} first.`,
    };
  }

  let address: string | null = null;
  try {
    const opened = await open(token);
    address = opened ? opened.payload.trim().toLowerCase() : null;
  } catch {
    // A missing SIWE_SESSION_SECRET throws in `open`. That is a deployment fact, not a bad user.
    return {
      ok: false,
      reason: "gate_unconfigured",
      message:
        "This surface cannot verify a session because SIWE_SESSION_SECRET is not configured, so it is closed.",
    };
  }

  if (!address || !/^0x[0-9a-f]{40}$/.test(address)) {
    return {
      ok: false,
      reason: "invalid_session",
      message: `That sign-in is missing or has expired. Sign in at ${SIFT_SIGN_IN_PATH} again.`,
    };
  }

  if (!allowlist.includes(address)) {
    return {
      ok: false,
      reason: "not_allowlisted",
      message:
        "That wallet is signed in but is not on this surface's operator allowlist (SIFT_OPERATOR_ADDRESSES).",
    };
  }

  return { ok: true, address };
}

/**
 * The 401 every refused dashboard request gets. `x-robots-tag` is not the access control — the 401
 * is — but a crawler that reaches the URL should not index the refusal either.
 */
export function siftUnauthorized(auth: Extract<SiftAuth, { ok: false }>): {
  status: 401;
  headers: Record<string, string>;
  body: string;
} {
  return {
    status: 401,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      "x-robots-tag": "noindex, nofollow",
    },
    body: `Sift is private.\n\n${auth.message}\n`,
  };
}

/** Where a successful write returns to: the clean URL on the Sift host, the app path everywhere else. */
/**
 * Where a saved score sends the operator back to.
 *
 * The score lives on the market view (it is a judgement about a seller), and the researched targets page does not show scores — so the return
 * path is `/sellers` on every host. It used to be host-dependent when the dashboard was served from `sift402.com` as well.
 */
export function siftProspectsReturnPath(_host: string | null): string {
  return "/sellers";
}
