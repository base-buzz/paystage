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

export async function handlePkpassRequest(
  serial: string,
  deps: PkpassRouteDeps = DEFAULT_DEPS,
): Promise<Response> {
  const session = await deps.session();
  if (!session) return text(401, "Sign in to download this pass.");

  const result = await deps.getPass(session, serial);
  if (!result.ok) {
    // Ownership and existence are one answer on purpose.
    if (result.reason === "not-found") return text(404, "No such pass belongs to this session.");
    return text(503, result.message);
  }

  const built = await deps.build(result.pass);
  if (!built.ok) return text(503, built.reason);

  const bytes = built.bytes instanceof Uint8Array ? built.bytes : new Uint8Array(built.bytes);
  return new Response(bytes, {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.apple.pkpass",
      "Content-Disposition": `attachment; filename="${safeFilename(built.filename)}"`,
      "Content-Length": String(bytes.byteLength),
      "Cache-Control": NO_STORE,
    },
  });
}
