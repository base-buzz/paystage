import { NextResponse, type NextRequest } from "next/server";

import { SESSION_COOKIE } from "@/lib/auth";
import { planSessionRefresh, shouldRefreshSession, withCookieValue } from "@/lib/session-refresh";

/**
 * Keep a signed-in holder signed in for the cookie's life (#1256).
 *
 * This is deliberately the whole middleware: decide whether `vg_session` needs a refresh, then write the rotated
 * session back to the browser **and** to the request the page is about to render. `lib/session-refresh.ts` holds the
 * rules and the tests; this file is the adapter that makes them reachable from a Server Component, which cannot set a
 * cookie. A route handler or a server action could persist too, but only after a page has already read a stale session
 * and, worse, only on some routes — middleware runs before every render, so there is one refresh path instead of many.
 *
 * Runs on the Edge runtime. `auth.ts` and `session-refresh.ts` use only Web APIs (base64, `crypto.subtle`, `fetch`), so
 * nothing here needs a Node binding.
 */
export async function middleware(request: NextRequest) {
  // The auth routes set the session cookie themselves; see `shouldRefreshSession` for why that is not this file's job.
  if (!shouldRefreshSession(request.nextUrl.pathname)) return NextResponse.next();

  const cookieHeader = request.headers.get("cookie");

  let env: Record<string, string | undefined> | undefined;
  try {
    const { runtimeEnv } = await import("@/lib/runtime-env");
    env = await runtimeEnv();
  } catch {
    // Plain Node without the OpenNext context: process.env inside auth.ts is all there is.
  }

  let plan;
  try {
    plan = await planSessionRefresh(cookieHeader, env ? { env } : {});
  } catch {
    // A refresh must never turn a page into a 500. A failure here leaves the request exactly as it arrived.
    return NextResponse.next();
  }

  if (!plan.changed) return NextResponse.next();

  const headers = new Headers(request.headers);
  headers.set("cookie", withCookieValue(cookieHeader, SESSION_COOKIE, plan.cookieValue));
  const response = NextResponse.next({ request: { headers } });
  if (plan.setCookie) response.headers.append("set-cookie", plan.setCookie);
  return response;
}

export const config = {
  /**
   * Every page and API route, but not the boot assets. Refreshing on `/_next/static` would be a network call per
   * JavaScript chunk for no session at all.
   */
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
