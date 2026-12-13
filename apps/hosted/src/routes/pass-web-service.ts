/**
 * Apple Wallet's pass web service (#1038, on the #719 routes). The **status code is the contract**: Wallet
 * re-registers on anything it does not recognise, so a "helpful" 200 where Apple specifies 201 is a loop,
 * and a 404 where Apple specifies 204 is a re-download on every wake.
 *
 * | Call | Code | Meaning |
 * |---|---|---|
 * | `POST /v1/passes/register` | 201 | registration created |
 * | `POST /v1/passes/register` | 200 | already registered (push token refreshed) |
 * | `DELETE /v1/passes/register` | 200 | unregistered (also when there was nothing to delete) |
 * | `POST /v1/passes/log` | 200 | log messages accepted |
 * | `GET /v1/passes/:passTypeId/:serial` | 200 | the pass, and `Last-Modified` |
 * | `GET /v1/passes/:passTypeId/:serial` | 204 | unchanged since `If-Modified-Since` |
 * | `GET /v1/passes/:passTypeId/:serial` | 404 | serial exists but no signed pass is stored yet |
 * | `GET /v1/passes` | 200 | `{ lastUpdated, serialNumbers }` |
 * | `GET /v1/passes` | 204 | no matching serials (or none newer than `passesUpdatedSince`) |
 * | any | 401 | unknown serial, or missing/wrong `Authorization: ApplePass <token>` |
 * | any | 400 | malformed body/parameters |
 * | any | 503 | this deployment has no registration store, pass store or pass records |
 *
 * Apple's canonical path is `/v1/devices/{device}/registrations/{passType}/{serial}`; this deployment uses
 * the flatter paths the row names, with the device and pass type in the body/query. Apple's log call also has
 * no serial in its path, while this deployment's token is per pass; `POST /v1/passes/log` therefore requires
 * `serialNumber` (query or body) so the token can be checked against the pass it belongs to. That is the one
 * deviation, and it fails closed: a log call with no serial is a 401.
 *
 * **Auth is per pass, from the pass row (#1038).** `authenticationToken` is minted at issue time and stored in
 * `vouchguard_passes.authentication_token`; the web service reads it through `PassRecordSource` and compares
 * it in constant time (`pass-auth.ts`). A token for serial A is refused on serial B. An unknown serial is
 * **401**, not 404: the route must not reveal which serials exist. A row with no/short token refuses every
 * caller until it is reissued (fail closed).
 *
 * **The fetch honours revocation.** A `revoked_at` on the pass row is passed to the artifact source as
 * `{ revoked: true }`; the signer emits Apple's `voided` pass. The route never invents pass bytes: with no
 * artifact source the fetch answers 404 `pass_not_stored`, which is the truth until the signer is wired
 * (#432). It never returns a pass that was never issued.
 */

import { Hono } from "hono";
import { authenticatePassToken } from "../pass-auth.js";
import type { PassCredential, PassRecordSource } from "../pass-record-store.js";
import type { PassRegistration, PassRegistrationStore } from "../pass-registration-store.js";

/** The signed `.pkpass` for one serial, and the tag that becomes `Last-Modified`. */
export interface PassArtifact {
  bytes: Uint8Array;
  /** ISO 8601 in this implementation; Apple treats `Last-Modified` as an HTTP date. */
  lastModified: string;
  contentType?: string;
}

/** What the signer needs to know besides the serial. `revoked` becomes Apple's `voided` in `pass.json`. */
export interface PassArtifactState {
  revoked: boolean;
}

/** The seam the issue path fills once a signer exists. */
export interface PassArtifactSource {
  get(
    passTypeIdentifier: string,
    serialNumber: string,
    state: PassArtifactState,
  ): Promise<PassArtifact | null> | PassArtifact | null;
}

export interface PassWebServiceOptions {
  /** `undefined` means this deployment cannot store registrations; every route answers 503. */
  store: PassRegistrationStore | undefined;
  /** `undefined` means this deployment cannot authenticate a pass; every route answers 503. */
  passes: PassRecordSource | undefined;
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

/** Apple sends a handful of lines; cap what is accepted so one device cannot fill the log. */
const MAX_LOGS = 20;
const MAX_LOG_LENGTH = 2_000;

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

/** A refused credential. The body never says whether the serial exists. */
function unauthorizedBody() {
  return { error: "unauthorized", detail: "Missing or wrong ApplePass token for this pass.", is_retriable: false };
}

export function createPassWebServiceRoutes(options: PassWebServiceOptions): Hono {
  const routes = new Hono();

  const ready = (): boolean => options.store !== undefined && options.passes !== undefined;

  /** Every route does the same two checks first, in the same order, so a 401 never reveals a store shape. */
  const refuse = (c: { json: (body: unknown, status: number, headers: Record<string, string>) => Response }, detail: string) =>
    c.json(notConfigured(detail), 503, CACHE);

  const unauthorized = (c: { json: (body: unknown, status: number, headers: Record<string, string>) => Response }) =>
    c.json(unauthorizedBody(), 401, CACHE);

  /**
   * The pass row for a serial. A store failure is a 503 (this deployment cannot answer), a missing row is
   * `credential: null` and becomes a 401 at the call site — never 404, per the row's contract.
   */
  const loadPass = async (
    serialNumber: string,
  ): Promise<{ ok: true; credential: PassCredential | null } | { ok: false }> => {
    try {
      return { ok: true, credential: await options.passes!.get(serialNumber) };
    } catch (error) {
      console.log(
        JSON.stringify({
          level: "error",
          msg: "pass_record_read_failed",
          error: String((error as Error)?.message ?? error).slice(0, 160),
        }),
      );
      return { ok: false };
    }
  };

  /** True only for the stored token on this serial; unknown, empty and short tokens all read false. */
  const authorised = async (authorization: string | undefined, credential: PassCredential): Promise<boolean> =>
    authenticatePassToken(authorization, credential.authenticationToken);

  routes.post("/v1/passes/register", async (c) => {
    if (!ready()) return refuse(c, "This deployment has no pass registration store or pass record store.");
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

    const loaded = await loadPass(registration.serialNumber);
    if (!loaded.ok) {
      return c.json({ error: "store_unavailable", detail: "The pass store did not answer.", is_retriable: true }, 503, CACHE);
    }
    // Unknown serial is 401: a device learns nothing about which serials exist.
    if (loaded.credential === null) return unauthorized(c);
    if (!(await authorised(c.req.header("authorization"), loaded.credential))) return unauthorized(c);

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
    if (!ready()) return refuse(c, "This deployment has no pass registration store or pass record store.");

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

    const loaded = await loadPass(key.serialNumber);
    if (!loaded.ok) {
      return c.json({ error: "store_unavailable", detail: "The pass store did not answer.", is_retriable: true }, 503, CACHE);
    }
    if (loaded.credential === null) return unauthorized(c);
    if (!(await authorised(c.req.header("authorization"), loaded.credential))) return unauthorized(c);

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

  /**
   * Apple's log call. The messages are operational telemetry from the device, not a credential channel: they
   * are truncated, capped and logged without the token (any accidental echo is replaced with `[redacted]`).
   * The response is empty, as Wallet expects.
   */
  routes.post("/v1/passes/log", async (c) => {
    if (!ready()) return refuse(c, "This deployment has no pass registration store or pass record store.");
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "invalid_json", detail: "The body must be JSON.", is_retriable: false }, 400, CACHE);
    }
    if (!isRecord(body) || !Array.isArray(body.logs)) {
      return c.json({ error: "invalid_log", detail: "The body must be `{ \"logs\": [\"…\"] }`.", is_retriable: false }, 400, CACHE);
    }
    const querySerial = c.req.query("serialNumber");
    const bodySerial = body.serialNumber;
    const serialNumber: string | null = nonEmpty(querySerial)
      ? querySerial
      : nonEmpty(bodySerial)
        ? bodySerial
        : null;
    // The token is per pass, and Apple's log path carries no serial; without one there is nothing to check it
    // against, so this fails closed as a 401 rather than accepting any well-formed token.
    if (serialNumber === null) return unauthorized(c);

    const loaded = await loadPass(serialNumber);
    if (!loaded.ok) {
      return c.json({ error: "store_unavailable", detail: "The pass store did not answer.", is_retriable: true }, 503, CACHE);
    }
    if (loaded.credential === null) return unauthorized(c);
    if (!(await authorised(c.req.header("authorization"), loaded.credential))) return unauthorized(c);

    const token = loaded.credential.authenticationToken;
    const messages = body.logs
      .slice(0, MAX_LOGS)
      .map((entry) => String(entry).slice(0, MAX_LOG_LENGTH))
      .map((message) => (token !== null && message.includes(token) ? message.split(token).join("[redacted]") : message));
    for (const message of messages) {
      console.log(JSON.stringify({ level: "info", msg: "pass_device_log", serial: serialNumber, message }));
    }
    return c.body(null, 200, CACHE);
  });

  routes.get("/v1/passes/:passTypeId/:serial", async (c) => {
    if (!ready()) return refuse(c, "This deployment has no pass registration store or pass record store.");
    const passTypeIdentifier = c.req.param("passTypeId");
    const serialNumber = c.req.param("serial");

    const loaded = await loadPass(serialNumber);
    if (!loaded.ok) {
      return c.json({ error: "store_unavailable", detail: "The pass store did not answer.", is_retriable: true }, 503, CACHE);
    }
    // 401 for an unknown serial (the row's contract), before the token is even considered.
    if (loaded.credential === null) return unauthorized(c);
    if (!(await authorised(c.req.header("authorization"), loaded.credential))) return unauthorized(c);

    const state: PassArtifactState = { revoked: loaded.credential.revokedAt !== null };
    const artifact = options.artifacts === undefined
      ? null
      : await Promise.resolve(options.artifacts.get(passTypeIdentifier, serialNumber, state));
    if (artifact === null) {
      // 404 only for a serial that exists but has no signed card yet; the body says why so an operator can
      // tell the signer gap from a typo. Wallet sees only the code.
      return c.json({ error: "pass_not_stored", detail: "This deployment has no signed pass for that serial.", is_retriable: false }, 404, CACHE);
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
    if (!ready()) return refuse(c, "This deployment has no pass registration store or pass record store.");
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
     * The list has no serial in its path, so the token is checked against the pass rows this device holds.
     * A token for another device's pass matches nothing here and is refused. A registration whose pass row is
     * gone cannot authenticate anything and is skipped rather than widening the check.
     */
    let authorisedCaller = false;
    for (const registration of registrations) {
      const loaded = await loadPass(registration.serialNumber);
      if (!loaded.ok) {
        return c.json({ error: "store_unavailable", detail: "The pass store did not answer.", is_retriable: true }, 503, CACHE);
      }
      if (loaded.credential !== null && (await authorised(c.req.header("authorization"), loaded.credential))) {
        authorisedCaller = true;
        break;
      }
    }
    if (!authorisedCaller) return unauthorized(c);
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
