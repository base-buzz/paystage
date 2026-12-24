/**
 * Apple Wallet's pass web service (#719), the minimal contract Wallet actually calls.
 *
 * Three surfaces, and the **status code is the contract**: Wallet re-registers on anything it does not
 * recognise, so a "helpful" 200 where Apple specifies 201 is a loop, and a 404 where Apple specifies 204
 * is a re-download on every wake. The codes implemented here are Apple's:
 *
 * | Call | Code | Meaning |
 * |---|---|---|
 * | `POST /v1/passes/register` | 201 | registration created |
 * | `POST /v1/passes/register` | 200 | already registered (push token refreshed) |
 * | `DELETE /v1/passes/register` | 200 | unregistered (also when there was nothing to delete) |
 * | `GET /v1/passes/:passTypeId/:serial` | 200 | the pass, and `Last-Modified` |
 * | `GET /v1/passes/:passTypeId/:serial` | 204 | unchanged since `If-Modified-Since` |
 * | `GET /v1/passes/:passTypeId/:serial` | 404 | no pass with that serial |
 * | `GET /v1/passes` | 200 | `{ lastUpdated, serialNumbers }` |
 * | `GET /v1/passes` | 204 | no matching serials (or none newer than `passesUpdatedSince`) |
 * | any | 401 | missing/wrong `Authorization: ApplePass <token>` |
 * | any | 400 | malformed body/parameters |
 * | any | 503 | this deployment has no store or no auth secret |
 *
 * Apple's canonical path is `/v1/devices/{device}/registrations/{passType}/{serial}`; this deployment
 * uses the flatter paths the row names, with the device and pass type in the body/query. The semantics
 * are the same and the codes are the ones Wallet branches on.
 *
 * **Auth is per pass serial.** The token is derived (`pass-auth.ts`) from the pass type and serial, so a
 * token minted for serial A is rejected on serial B. The list call has no serial in its path, so it is
 * accepted only when the token matches one of the registrations the named device holds for the named
 * pass type — a token for another device's pass does not open the list.
 *
 * **No pass bytes are invented.** `GET /v1/passes/:passTypeId/:serial` serves from an injected
 * `PassArtifactSource` (the signer's output). With none configured the route answers 404
 * `pass_not_stored`, which is the same code Apple specifies for a serial the service does not know and is
 * the truth until the signer is wired (#432). It never returns a pass that was never issued.
 */

import { Hono } from "hono";
import { authenticatePassRequest } from "../pass-auth.js";
import type { PassRegistration, PassRegistrationStore } from "../pass-registration-store.js";
import { recordConversion } from "../../../console/src/lib/property-conversions.js";

/** The signed `.pkpass` for one serial, and the tag that becomes `Last-Modified`. */
export interface PassArtifact {
  bytes: Uint8Array;
  /** ISO 8601 in this implementation; Apple treats `Last-Modified` as an HTTP date. */
  lastModified: string;
  contentType?: string;
  /** 1 when the pass is voided (revoked/expired pass or its linked mandate); 0 otherwise. */
  voided?: 1 | 0;
}

/** The seam the issue path fills once a signer exists. */
export interface PassArtifactSource {
  get(passTypeIdentifier: string, serialNumber: string): Promise<PassArtifact | null> | PassArtifact | null;
}

export interface PassWebServiceOptions {
  /** `undefined` means this deployment cannot store registrations; every route answers 503. */
  store: PassRegistrationStore | undefined;
  /** `PASS_AUTH_SECRET`. Unset/empty means tokens cannot be verified; every route answers 503. */
  secret: string | undefined;
  /** Where the signed pass bytes come from. Unset means the fetch answers 404 `pass_not_stored`. */
  artifacts?: PassArtifactSource;
  /** Injectable clock, so a stale-tag comparison does not depend on wall time. */
  now?: () => Date;
}

interface RegistrationBody {
  deviceLibraryIdentifier: string;
  passTypeIdentifier: string;
  serialNumber: string;
  pushToken: string;
}

const CACHE = { "cache-control": "no-store, max-age=0" };

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** A missing field is a 400 naming the field; the body never echoes a push token. */
function parseRegistration(value: unknown): { ok: true; registration: RegistrationBody } | { ok: false; field: string } {
  if (!isRecord(value)) return { ok: false, field: "body" };
  for (const field of ["deviceLibraryIdentifier", "passTypeIdentifier", "serialNumber", "pushToken"] as const) {
    if (!nonEmpty(value[field])) return { ok: false, field };
  }
  return {
    ok: true,
    registration: {
      deviceLibraryIdentifier: value.deviceLibraryIdentifier as string,
      passTypeIdentifier: value.passTypeIdentifier as string,
      serialNumber: value.serialNumber as string,
      pushToken: value.pushToken as string,
    },
  };
}

function notConfigured(detail: string) {
  return { error: "pass_web_service_not_configured", detail, is_retriable: false };
}

export function createPassWebServiceRoutes(options: PassWebServiceOptions): Hono {
  const routes = new Hono();

  const ready = (): boolean => options.store !== undefined && nonEmpty(options.secret);

  /** Every route does the same two checks first, in the same order, so a 401 never reveals a store shape. */
  const refuse = (c: { json: (body: unknown, status: number, headers: Record<string, string>) => Response }, detail: string) =>
    c.json(notConfigured(detail), 503, CACHE);

  const unauthorized = (c: { json: (body: unknown, status: number, headers: Record<string, string>) => Response }) =>
    c.json({ error: "unauthorized", detail: "Missing or wrong ApplePass token for this pass.", is_retriable: false }, 401, CACHE);

  routes.post("/v1/passes/register", async (c) => {
    if (!ready()) return refuse(c, "This deployment has no pass registration store or pass auth secret.");
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "invalid_json", detail: "The body must be JSON.", is_retriable: false }, 400, CACHE);
    }
    const parsed = parseRegistration(body);
    if (!parsed.ok) {
      return c.json(
        { error: "invalid_registration", detail: `Missing or empty \`${parsed.field}\`.`, field: parsed.field, is_retriable: false },
        400,
        CACHE,
      );
    }
    const registration = parsed.registration;
    if (!(await authenticatePassRequest(c.req.header("authorization"), options.secret ?? "", registration.passTypeIdentifier, registration.serialNumber))) {
      return unauthorized(c);
    }
    const now = options.now?.() ?? new Date();
    const stored: PassRegistration = {
      ...registration,
      updatedTag: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    try {
      const result = await options.store!.register(stored);
      // 201 for a new row, 200 for a re-registration. Apple specifies both and Wallet acts on the difference.
      return c.body(null, result === "created" ? 201 : 200, CACHE);
    } catch (error) {
      console.log(JSON.stringify({ level: "error", msg: "pass_registration_write_failed", error: String((error as Error)?.message ?? error).slice(0, 160) }));
      return c.json({ error: "store_unavailable", detail: "The registration store did not answer.", is_retriable: true }, 503, CACHE);
    }
  });

  routes.delete("/v1/passes/register", async (c) => {
    if (!ready()) return refuse(c, "This deployment has no pass registration store or pass auth secret.");

    // Query parameters are the documented form; a JSON body is accepted for callers that prefer it.
    let input: Record<string, unknown> = {
      deviceLibraryIdentifier: c.req.query("deviceLibraryIdentifier"),
      passTypeIdentifier: c.req.query("passTypeIdentifier"),
      serialNumber: c.req.query("serialNumber"),
    };
    if (!nonEmpty(input.deviceLibraryIdentifier) || !nonEmpty(input.passTypeIdentifier) || !nonEmpty(input.serialNumber)) {
      try {
        const body = await c.req.json();
        if (isRecord(body)) input = body;
      } catch {
        /* keep the query values */
      }
    }
    const parsed = parseRegistration({
      deviceLibraryIdentifier: input.deviceLibraryIdentifier,
      passTypeIdentifier: input.passTypeIdentifier,
      serialNumber: input.serialNumber,
      pushToken: "delete",
    });
    if (!parsed.ok) {
      return c.json(
        { error: "invalid_registration", detail: `Missing or empty \`${parsed.field}\`.`, field: parsed.field, is_retriable: false },
        400,
        CACHE,
      );
    }
    const key = parsed.registration;
    if (!(await authenticatePassRequest(c.req.header("authorization"), options.secret ?? "", key.passTypeIdentifier, key.serialNumber))) {
      return unauthorized(c);
    }
    try {
      await options.store!.unregister({
        deviceLibraryIdentifier: key.deviceLibraryIdentifier,
        passTypeIdentifier: key.passTypeIdentifier,
        serialNumber: key.serialNumber,
      });
      // 200 even when the row was already gone: unregistration is idempotent and Apple specifies 200.
      return c.body(null, 200, CACHE);
    } catch (error) {
      console.log(JSON.stringify({ level: "error", msg: "pass_registration_delete_failed", error: String((error as Error)?.message ?? error).slice(0, 160) }));
      return c.json({ error: "store_unavailable", detail: "The registration store did not answer.", is_retriable: true }, 503, CACHE);
    }
  });

  routes.get("/v1/passes/:passTypeId/:serial", async (c) => {
    if (!ready()) return refuse(c, "This deployment has no pass registration store or pass auth secret.");
    const passTypeIdentifier = c.req.param("passTypeId");
    const serialNumber = c.req.param("serial");
    if (!(await authenticatePassRequest(c.req.header("authorization"), options.secret ?? "", passTypeIdentifier, serialNumber))) {
      return unauthorized(c);
    }
    const artifact = options.artifacts === undefined
      ? null
      : await Promise.resolve(options.artifacts.get(passTypeIdentifier, serialNumber));
    if (artifact === null) {
      // 404 for a serial this service has no pass for; the body says why so an operator can tell the
      // signer gap from a typo. Wallet sees only the code. Nothing is counted: a pass that was not
      // served was not used, and a retry loop for a deleted serial must not inflate `passes_used`.
      return c.json({ error: "pass_not_stored", detail: "This deployment has no signed pass for that serial.", is_retriable: false }, 404, CACHE);
    }
    /**
     * A pass has authenticated and its artifact is about to be served — the one point in the pass-auth path where a
     * pass is used (#1008). The conversion is fire-and-forget with `waitUntil`: a counter must never delay or fail
     * Wallet's fetch, and the pass response is the contract. The console's writer is imported rather than copied so
     * the two apps cannot drift on the row shape; it is dependency-free for exactly that reason.
     */
    const conversion = recordConversion(
      {
        property: "vouchguard.app",
        metric: "passes_used",
        value: 1,
        at: options.now?.() ?? new Date(),
        evidence: `pass:${serialNumber}`,
      },
      (() => {
        const env = c.env as { SUPABASE_URL?: string; SUPABASE_SERVICE_ROLE_KEY?: string } | undefined;
        return { url: env?.SUPABASE_URL, key: env?.SUPABASE_SERVICE_ROLE_KEY };
      })(),
    );
    try {
      c.executionCtx?.waitUntil?.(conversion);
    } catch {
      // Not running on a Worker (tests, Node): the promise still settles and never rejects.
      void conversion;
    }

    const lastModifiedMs = Date.parse(artifact.lastModified);
    if (!Number.isFinite(lastModifiedMs)) {
      return c.json({ error: "pass_artifact_invalid", detail: "The stored pass has no parseable last-modified tag.", is_retriable: false }, 500, CACHE);
    }
    const headers: Record<string, string> = {
      ...CACHE,
      "last-modified": new Date(lastModifiedMs).toUTCString(),
      "content-type": artifact.contentType ?? "application/vnd.apple.pkpass",
    };
    const since = c.req.header("if-modified-since");
    if (since !== undefined) {
      const sinceMs = Date.parse(since);
      // Apple's 204: the pass has not changed since the device last fetched it. 304 is for HTTP caches;
      // Wallet expects 204, so do not substitute it.
      if (Number.isFinite(sinceMs) && sinceMs >= lastModifiedMs) return c.body(null, 204, headers);
    }
    return c.body(artifact.bytes as Uint8Array<ArrayBuffer>, 200, headers);
  });

  routes.get("/v1/passes", async (c) => {
    if (!ready()) return refuse(c, "This deployment has no pass registration store or pass auth secret.");
    const deviceLibraryIdentifier = c.req.query("deviceLibraryIdentifier");
    const passTypeIdentifier = c.req.query("passTypeIdentifier");
    if (!nonEmpty(deviceLibraryIdentifier) || !nonEmpty(passTypeIdentifier)) {
      return c.json(
        {
          error: "invalid_registration",
          detail: "Query parameters `deviceLibraryIdentifier` and `passTypeIdentifier` are required.",
          field: nonEmpty(deviceLibraryIdentifier) ? "passTypeIdentifier" : "deviceLibraryIdentifier",
          is_retriable: false,
        },
        400,
        CACHE,
      );
    }

    let registrations: PassRegistration[];
    try {
      registrations = await options.store!.list(deviceLibraryIdentifier, passTypeIdentifier);
    } catch (error) {
      console.log(JSON.stringify({ level: "error", msg: "pass_registration_list_failed", error: String((error as Error)?.message ?? error).slice(0, 160) }));
      return c.json({ error: "store_unavailable", detail: "The registration store did not answer.", is_retriable: true }, 503, CACHE);
    }

    /**
     * The list has no serial in its path, so the token is checked against the rows the device holds.
     * A token for another device's pass matches nothing here and is refused.
     */
    let authorised = false;
    for (const registration of registrations) {
      if (await authenticatePassRequest(c.req.header("authorization"), options.secret ?? "", registration.passTypeIdentifier, registration.serialNumber)) {
        authorised = true;
        break;
      }
    }
    if (!authorised) return unauthorized(c);
    if (registrations.length === 0) return c.body(null, 204, CACHE);

    const lastUpdated = registrations.reduce(
      (latest, registration) => (registration.updatedTag > latest ? registration.updatedTag : latest),
      registrations[0]?.updatedTag ?? "",
    );
    const since = c.req.query("passesUpdatedSince");
    const serialNumbers = [
      ...new Set(
        registrations
          .filter((registration) => since === undefined || registration.updatedTag > since)
          .map((registration) => registration.serialNumber),
      ),
    ];
    if (serialNumbers.length === 0) {
      // No pass changed since the tag the device sent. 204 is Apple's "nothing to download".
      return c.body(null, 204, { ...CACHE, "last-modified": new Date(lastUpdated).toUTCString() });
    }
    return c.json({ lastUpdated, serialNumbers }, 200, { ...CACHE, "last-modified": new Date(lastUpdated).toUTCString() });
  });

  return routes;
}
