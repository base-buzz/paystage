/**
 * `GET /dashboard/passes/<serial>/pkpass` — the card, for the owner of that pass.
 *
 * The route is deliberately thin and this module holds the contract, so the app's `node --test` runner can
 * exercise the real status codes, headers and bytes without a Next request context. Authentication is the
 * same session/owner check the dashboard uses: `getPass` reuses `listPasses`, which asks PostgREST for
 * `owner_id=eq.<session user>` *and* filters the rows again.
 *
 * A stranger gets 401 (no session) or 404 (not this session's pass) — never someone else's card and never a
 * body that distinguishes "does not exist" from "belongs to another account". A deployment missing the
 * signing secrets gets 503 with the exact variable names, not a fabricated file.
 */

import { getSession, type Session } from "./auth.ts";
import { buildPkpass, getPass, type GetPassResult, type PkpassResult } from "./passes.ts";

export interface PkpassRouteDeps {
  session: () => Promise<Session | null>;
  getPass: (session: Session, serial: string) => Promise<GetPassResult>;
  build: (pass: Extract<GetPassResult, { ok: true }>["pass"]) => Promise<PkpassResult>;
}

const DEFAULT_DEPS: PkpassRouteDeps = {
  session: getSession,
  getPass: (session, serial) => getPass(session, serial),
  build: (pass) => buildPkpass(pass),
};

const NO_STORE = "private, no-store";

function text(status: number, body: string): Response {
  return new Response(`${body}\n`, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": NO_STORE,
    },
  });
}

/** A serial goes into a header, so only Apple-safe filename characters survive. */
function safeFilename(filename: string): string {
  const cleaned = filename.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, "_");
  return cleaned || "pass.pkpass";
}

/**
 * **A refused download is a page, not a broken file (2026-12-13).** The operator clicked the pass link, Safari opened its download list, and the card failed with "Unknown server
 * error" — because this route answered a *browser navigation* with `401 text/plain`, and iOS turns any non-2xx attachment into a generic failed download with no cause. The refusal
 * was correct; the shape was not. A request that says it can render HTML now gets a 303 to the sign-in page carrying `next`, so a stale session is a sign-in prompt. An API client
 * (no `Accept: text/html`) still gets the machine-readable status it can assert on.
 */
function wantsHtml(request?: Request): boolean {
  const accept = request?.headers.get("accept") ?? "";
  return accept.includes("text/html");
}

export async function handlePkpassRequest(
  serial: string,
  deps: PkpassRouteDeps = DEFAULT_DEPS,
  request?: Request,
): Promise<Response> {
  const session = await deps.session();
  if (!session) {
    if (wantsHtml(request)) {
      const next = `/dashboard/passes/${encodeURIComponent(serial)}`;
      return new Response(null, { status: 303, headers: { Location: `/signin?next=${encodeURIComponent(next)}`, "Cache-Control": NO_STORE } });
    }
    return text(401, "Sign in to download this pass.");
  }

  const result = await deps.getPass(session, serial);
  if (!result.ok) {
    // Ownership and existence are one answer on purpose.
    if (result.reason === "not-found") {
      if (wantsHtml(request)) return new Response(null, { status: 303, headers: { Location: "/dashboard?reason=no-such-pass", "Cache-Control": NO_STORE } });
      return text(404, "No such pass belongs to this session.");
    }
    if (wantsHtml(request)) return new Response(null, { status: 303, headers: { Location: `/dashboard?reason=${encodeURIComponent(result.reason ?? "unavailable")}`, "Cache-Control": NO_STORE } });
    return text(503, result.message);
  }

  const built = await deps.build(result.pass);
  if (!built.ok) {
    // The signing secrets are the deployment's, not the visitor's: say so on a page rather than failing an invisible download.
    if (wantsHtml(request)) return new Response(null, { status: 303, headers: { Location: `/dashboard/passes/${encodeURIComponent(serial)}?card=unavailable`, "Cache-Control": NO_STORE } });
    return text(503, built.reason);
  }

  const bytes = built.bytes instanceof Uint8Array ? built.bytes : new Uint8Array(built.bytes);
  // A TS lib can type `Buffer`'s backing store wider than `BodyInit` accepts; the bytes are the same.
  const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.apple.pkpass",
      "Content-Disposition": `attachment; filename="${safeFilename(built.filename)}"`,
      "Content-Length": String(bytes.byteLength),
      "Cache-Control": NO_STORE,
    },
  });
}
