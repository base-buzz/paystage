/**
 * `POST /v1/mandate/:serial/replace` (#436) — change a signed mandate by ending it and issuing its successor.
 *
 * **A mandate is signed, so its terms are immutable.** The limit, the payees and the expiry are inside
 * the signed payload; editing the row would make a record that a seller already verified mutable, and
 * would let the terms change under a QR that still points at the same serial. That is why this route
 * does not update anything: it records a **new** signed envelope under a **new** serial and revokes the
 * serial named in the path, in one request. "Edit in place" is not a missing feature; it is the thing
 * this route exists to avoid.
 *
 * **Two signed objects, both verified before anything is written.** The body is
 * `{ envelope, revocation }`:
 *   - `envelope` is the new signed mandate, the same object `issue()` returns and the same shape the
 *     mint route (#455) accepts. It is verified with `@paystage/mandate.verify` against the published
 *     key set, and a past expiry is refused exactly as the mint refuses it.
 *   - `revocation` is the signed statement that ends the old serial, the same object `revoke()` returns
 *     and the same shape the revoke route (#503) accepts. It is verified against the **stored** envelope
 *     for the path serial, so a statement for another serial, or one whose signature does not verify,
 *     fails before the new envelope is written.
 *
 * Nothing is written until both verifications pass. That order is the difference between "the old
 * authority ended and a successor exists" and "the old authority ended and nothing replaced it".
 *
 * **The write is new-first, old-second, and a half-landed write is named.** `writeMandate` inserts the
 * new envelope, then `revokeStoredMandate` flips the old row. If the second write fails, the answer is
 * `mandate_replace_partial` — a named problem code that says the new serial is on record, the old one is
 * still active, and names both serials — never a plain success and never a serialless 500. Retrying the
 * same request is safe: the new envelope is already on record, so it is not inserted twice, and only the
 * revoke is retried.
 *
 * **Duplicate behaviour is idempotent on the exact replacement.** A repeat of a completed replacement
 * finds the old serial revoked and the submitted new envelope already stored, and answers `200` with the
 * same body, writing nothing. A repeat naming a *different* new envelope is a `409` (`mandate_already_revoked`):
 * a revoked serial has no replacement left to perform. A new serial that already belongs to another
 * stored envelope is a `409` (`mandate_already_minted`) — the same rule the mint applies.
 *
 * **Who may replace.** Replacement spans both writes, so the presented bearer must clear both halves:
 * `MANDATE_MINT_TOKEN` (the mint half) and `MANDATE_REVOKE_TOKEN` (the revoke half, falling back to the
 * mint token when no separate revoke token is configured). There is no third token and no new auth
 * scheme; the comparison is `service-auth.ts` for both halves. A deployment that configures a distinct
 * revoke token therefore cannot replace, because no single bearer holds both rights — that is the
 * intended consequence of the intersection, stated rather than worked around. An unset token refuses
 * everyone, and the auth check runs before the body is read.
 *
 * **The envelope never comes back.** Success is `{ replaced, serial, verification_url }` — never the
 * envelope, the signature or the scope. The public read at `GET /v1/mandate/:serial` is the one
 * projection, and the old serial answers `revoked` on the very next request because the read is
 * `no-store` and the row is already flipped.
 *
 * **No telemetry on this route.** `toolFromPath()` does not name it, so the global request log is the
 * only trace. A replacement is not an evaluation and must not appear in the tool-call numbers.
 */

import { Hono } from "hono";
import { verify, type Revocation } from "@paystage/mandate";
import { PROBLEMS } from "../problem.js";
import { bearerToken, constantTimeEqual } from "./service-auth.js";
import {
  DuplicateMandateError,
  revokeStoredMandate,
  writeMandate,
  type MandateStore,
  type StoredMandateEnvelope,
} from "../mandate-store.js";
import { MANDATE_SERIAL_RE } from "./mandate.js";
import {
  MINT_SERIAL_RE,
  MINT_VERIFICATION_BASE,
  refusalFor,
  type VerificationKey,
} from "./mandate-mint.js";
import { parseStatement } from "./mandate-revoke.js";

export interface MandateReplaceOptions {
  /** The store's read, insert and revoke halves. `undefined` means replacement is not configured. */
  store: MandateStore | undefined;
  /** `MANDATE_MINT_TOKEN`: authorises the new envelope's insertion. Unset/empty refuses every replace. */
  mintToken: string | undefined;
  /** `MANDATE_REVOKE_TOKEN`, falling back to the mint token. Authorises ending the old serial. */
  revokeToken: string | undefined;
  /** `MANDATE_TENANT_ID`: the tenant the new row belongs to. Never a request field. */
  tenantId: string | undefined;
  /** The published key set both signed objects are checked against. */
  verificationKeys: () => Promise<readonly VerificationKey[]>;
  /** Injectable clock, so expiry and statement tests do not depend on wall time. */
  now?: () => Date;
}

const CACHE = { "cache-control": "no-store, max-age=0" };

function nonEmpty(value: string | undefined): value is string {
  return typeof value === "string" && value.length > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** The serial an unverified envelope names, for the refusal wording only. Never used to decide anything. */
function claimedSerial(envelope: unknown): string {
  return isRecord(envelope) && typeof envelope.serial === "string" ? envelope.serial : "unknown";
}

export function createMandateReplaceRoutes(options: MandateReplaceOptions): Hono {
  const routes = new Hono();

  routes.post("/v1/mandate/:serial/replace", async (c) => {
    const now = options.now?.() ?? new Date();
    const serial = c.req.param("serial");

    // The revoke half falls back to the mint token exactly as the revoke route does, so a deployment
    // with one service token gains replacement without a second secret.
    const revokeToken = nonEmpty(options.revokeToken) ? options.revokeToken : options.mintToken;

    // 1. Can this deployment replace at all? A replacement needs both write halves, a tenant and a key
    //    set; with any of those missing it would be a half-capability, so it refuses everyone.
    let keys: readonly VerificationKey[];
    try {
      keys = await options.verificationKeys();
    } catch {
      keys = [];
    }
    if (
      options.store === undefined ||
      !nonEmpty(options.mintToken) ||
      !nonEmpty(revokeToken) ||
      !nonEmpty(options.tenantId) ||
      keys.length === 0
    ) {
      return c.json(PROBLEMS.mandateReplaceNotConfigured(), 503, CACHE);
    }

    // 2. Auth before body: one bearer must clear both halves. Telling an unauthenticated caller which
    //    half failed would describe the token layout of the deployment, so the answer is one 403 that
    //    names the half only in its fix text.
    const presented = bearerToken(c.req.header("authorization"));
    const mintAuthorized = presented === null ? false : await constantTimeEqual(presented, options.mintToken);
    const revokeAuthorized =
      presented === null ? false : await constantTimeEqual(presented, revokeToken);
    if (!mintAuthorized || !revokeAuthorized) {
      return c.json(
        PROBLEMS.mandateReplaceForbidden(!mintAuthorized && !revokeAuthorized ? "both" : mintAuthorized ? "revoke" : "mint"),
        403,
        CACHE,
      );
    }

    if (!MANDATE_SERIAL_RE.test(serial)) {
      return c.json(PROBLEMS.invalidSerial(serial), 400, CACHE);
    }

    // 3. The body is `{ envelope, revocation }`. Both are signed objects; neither is optional, because a
    //    replacement that ended the old authority without a successor (or the reverse) is worse than a
    //    refusal.
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json(PROBLEMS.invalidJson(), 400, CACHE);
    }
    if (!isRecord(body) || !isRecord(body.envelope)) {
      return c.json(PROBLEMS.mandateEnvelopeRequired(), 400, CACHE);
    }
    const parsedStatement = parseStatement(body.revocation);
    if (!parsedStatement.ok) {
      return c.json(PROBLEMS.mandateRevocationMalformed(parsedStatement.reason), 400, CACHE);
    }
    const statement: Revocation = parsedStatement.statement;
    // The statement must end the serial in the path, not some other one. A copy-paste error would
    // otherwise replace one mandate and leave the named one active.
    if (statement.serial !== serial) {
      return c.json(
        PROBLEMS.mandateRevocationRejected(
          `The statement names serial ${JSON.stringify(statement.serial)}, but the path names ${JSON.stringify(serial)}.`,
        ),
        400,
        CACHE,
      );
    }

    // 4. The old envelope has to exist before there is anything to replace.
    let old: StoredMandateEnvelope | null;
    try {
      old = await options.store.getEnvelope(serial);
    } catch (error) {
      console.log(
        JSON.stringify({
          level: "error",
          msg: "mandate_replace_read_failed",
          serial,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json(PROBLEMS.mandateReplaceStoreUnavailable(), 503, CACHE);
    }
    if (old === null) {
      return c.json(PROBLEMS.mandateNotFound(serial), 404, CACHE);
    }

    // 5. Verify the new envelope. It is checked before the revoke statement so a bad replacement gets
    //    the fix for the envelope rather than for the statement it was sent with.
    const newVerdict = await verify(body.envelope, { keys, now });
    if (!newVerdict.ok) {
      return c.json(
        refusalFor(newVerdict.status, newVerdict.reason, claimedSerial(body.envelope)),
        newVerdict.status === "revoked" ? 409 : 400,
        CACHE,
      );
    }
    const newMandate = newVerdict.mandate;
    const newSerial = newMandate.serial;
    if (!MINT_SERIAL_RE.test(newSerial)) {
      return c.json(PROBLEMS.mandateSerialNotMintable(newSerial), 400, CACHE);
    }
    // A "replacement" that reuses the old serial is an edit attempt. The serial is the immutable name of
    // the signed record, so the terms cannot change under it; refuse rather than let an insert collide.
    if (newSerial === serial) {
      return c.json(PROBLEMS.mandateReplaceSameSerial(serial), 400, CACHE);
    }

    // 6. Verify the revocation statement against the stored envelope, not against anything the caller
    //    sent. `verify` returns `revoked` only for a matching, validly signed statement; a malformed or
    //    unverifiable one is `tampered` and must not end the old authority.
    const oldVerdict = await verify(old.envelope, {
      keys,
      revocations: [statement],
      now,
    });
    if (oldVerdict.ok || oldVerdict.status !== "revoked") {
      const reason = oldVerdict.ok
        ? "The statement does not end the stored mandate."
        : `${oldVerdict.status}: ${oldVerdict.reason}`;
      return c.json(PROBLEMS.mandateRevocationRejected(reason), 400, CACHE);
    }

    // 7. Has the new envelope already landed? It can only be from an earlier attempt at this same
    //    replacement (the serial is new and unguessable), so it is the first half of a retry rather than
    //    a second write. Compare the signature so a *different* mandate that happens to own the serial is
    //    still refused as already-minted.
    let newOnRecord: StoredMandateEnvelope | null;
    try {
      newOnRecord = await options.store.getEnvelope(newSerial);
    } catch (error) {
      console.log(
        JSON.stringify({
          level: "error",
          msg: "mandate_replace_read_failed",
          serial: newSerial,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json(PROBLEMS.mandateReplaceStoreUnavailable(), 503, CACHE);
    }
    const exactEnvelope =
      newOnRecord !== null && newOnRecord.envelope.signature === newMandate.signature;

    // 8. The old row already ended. The replacement is complete only if the exact new envelope is on
    //    record too; otherwise the old serial is gone and this request cannot perform a replacement.
    if (old.state === "revoked") {
      if (exactEnvelope) {
        return c.json(
          { replaced: serial, serial: newSerial, verification_url: `${MINT_VERIFICATION_BASE}${newSerial}` },
          200,
          CACHE,
        );
      }
      return c.json(PROBLEMS.mandateAlreadyRevoked(serial, old.revoked_at ?? statement.revoked_at), 409, CACHE);
    }

    if (newOnRecord !== null && !exactEnvelope) {
      return c.json(PROBLEMS.mandateAlreadyMinted(newSerial), 409, CACHE);
    }

    // 9. Write the new envelope first. If this fails, nothing landed and the old authority is untouched.
    if (!exactEnvelope) {
      try {
        await writeMandate(options.store, newMandate, {
          tenantId: options.tenantId,
          verify: { keys },
          now,
        });
      } catch (error) {
        if (error instanceof DuplicateMandateError) {
          return c.json(PROBLEMS.mandateAlreadyMinted(newSerial), 409, CACHE);
        }
        console.log(
          JSON.stringify({
            level: "error",
            msg: "mandate_replace_write_failed",
            serial: newSerial,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
        return c.json(PROBLEMS.mandateReplaceStoreUnavailable(), 503, CACHE);
      }
    }

    // 10. Then end the old serial. A failure here is the one half-landed state, and it is reported with
    //     both serials so the caller can finish the job rather than guess which half exists.
    try {
      await revokeStoredMandate(options.store, old.envelope, statement, {
        verify: { keys },
        now,
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      console.log(
        JSON.stringify({
          level: "error",
          msg: "mandate_replace_partial",
          replaced: serial,
          serial: newSerial,
          error: reason,
        }),
      );
      return c.json(
        PROBLEMS.mandateReplacePartial({ replaced: serial, serial: newSerial, reason }),
        500,
        CACHE,
      );
    }

    return c.json(
      { replaced: serial, serial: newSerial, verification_url: `${MINT_VERIFICATION_BASE}${newSerial}` },
      200,
      CACHE,
    );
  });

  return routes;
}
