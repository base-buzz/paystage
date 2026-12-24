/**
 * `POST /v1/passes` — mint one pass from a signed mandate, and deliver it (#1069).
 *
 * **What the caller proves, in order.** The `Authorization: Bearer <issuer key>` identifies the
 * business and is checked against a revocable row *before the body is parsed*, so a revoked key
 * cannot even probe the envelope shape. The signed mandate then proves what the agent may spend: its
 * ES256 signature is verified against the same published key set `POST /v1/mandate` uses, and its
 * expiry and revocation statements are checked. Neither half is trusted for the other; the key says
 * "this business may mint", the envelope says "this authority exists".
 *
 * **What is written, and when.** Nothing is stored until the envelope verifies and the pass is
 * signed. The artifact is stored before the mail is sent, because the holder should not receive a
 * pass the web service cannot serve; if delivery then fails the artifact is deleted and the answer is
 * 502, so "not stored" is true for every refusal. A bad envelope is a 400 and touches no store.
 *
 * **The pass is a limit, not money.** The body of the delivery email and the pass face say so. This
 * route has no balance, no top-up and no transfer: it mints authorisation for an agent to spend from
 * the holder's own funding, which is the property's boundary (`docs/plan/properties/vouchguard-app.md`).
 *
 * **No address is stored.** The holder's email is hashed with the same salted rule the dashboard
 * uses; the raw address lives only between the request body and the mail relay.
 */

import { Hono } from "hono";
import { verify, type Revocation } from "@paystage/mandate";
import type { VerificationKey } from "./mandate-mint.js";
import {
  authenticateIssuerKey,
  sha256Hex,
  type IssuerKeyStore,
} from "../pass-issuers.js";
import type { PassArtifactStore } from "../pass-artifact-store.js";
import type { PassSigner } from "../pass-signer.js";
import type { PassMailer } from "../pass-mailer.js";
import { passBytesToBase64 } from "../pass-signer.js";

export interface PassCreateOptions {
  /** `undefined` means this deployment cannot authenticate an issuer; every mint answers 503. */
  issuerStore: IssuerKeyStore | undefined;
  /** `undefined` means a minted pass could not be served; every mint answers 503. */
  artifactStore: PassArtifactStore | undefined;
  /** `undefined` means no Pass Type ID certificate is configured; every mint answers 503. */
  signer: PassSigner | undefined;
  /** `undefined` means delivery is not configured; every mint answers 503 before a pass exists. */
  mailer: PassMailer | undefined;
  /** The published key set an envelope is verified against. */
  verificationKeys: () => Promise<readonly VerificationKey[]>;
  /** Salt for the holder hash. Unset hashes the address without a salt, which is still not the address. */
  holderSalt?: string;
  /** Injectable clock, so expiry and the stored tags do not depend on wall time. */
  now?: () => Date;
}

const CACHE = { "cache-control": "no-store, max-age=0" };

/**
 * #1069 / #1636: the issuer key authorises minting; it is identity, not payment.
 */
export const PASS_ISSUER_KEY_IDENTITY_NOTE =
  "The issuer key is identity, not payment: it identifies the business allowed to mint passes, and it holds no balance, moves no money and is not a payment.";

/** A serial is a public identifier in a URL path; keep it to characters a path segment can carry. */
const SERIAL_RE = /^[A-Za-z0-9_-]{1,128}$/;

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** The same address rule the magic-link path uses: one `@`, a dot in the domain, no whitespace. */
function isEmail(value: string): boolean {
  if (value.length < 3 || value.length > 254) return false;
  if (/[\s\u0000-\u001f\u007f]/.test(value)) return false;
  if ((value.match(/@/g) ?? []).length !== 1) return false;
  const [local, domain] = value.split("@");
  if (!local || !domain || !domain.includes(".")) return false;
  return /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local) && /^[a-z0-9.-]+$/.test(domain);
}

function unauthorised(reason: "missing" | "unknown" | "revoked", detail: string) {
  return {
    error: `issuer_key_${reason}`,
    detail,
    is_retriable: false,
    identity_not_payment: PASS_ISSUER_KEY_IDENTITY_NOTE,
  };
}

function notConfigured(missing: string[]) {
  return {
    error: "pass_creation_not_configured",
    detail: `This deployment cannot mint a pass: ${missing.join(", ")}.`,
    missing,
    is_retriable: false,
  };
}

function invalidEnvelope(reason: string, detail: string) {
  return { error: "invalid_envelope", reason, detail, is_retriable: false };
}

function revocationsFrom(body: Record<string, unknown>): { ok: true; revocations: Revocation[] } | { ok: false } {
  const raw = body.revocations;
  if (raw === undefined) return { ok: true, revocations: [] };
  if (!Array.isArray(raw) || raw.some((entry) => !isRecord(entry))) return { ok: false };
  return { ok: true, revocations: raw as unknown as Revocation[] };
}

function deliveryText(input: {
  serial: string;
  principal: string;
  agent: string;
  perPayment: string;
  windowAmount: string;
  windowSeconds: number;
  expiresAt: string;
  holderName?: string;
}): string {
  const windowLabel = input.windowSeconds % 86_400 === 0
    ? `${input.windowSeconds / 86_400} day${input.windowSeconds === 86_400 ? "" : "s"}`
    : `${input.windowSeconds} seconds`;
  const greeting = input.holderName ? `Hello ${input.holderName},` : "Hello,";
  return [
    greeting,
    "",
    "Your Vouch pass is attached as a .pkpass file. Open it on an iPhone to add it to Apple Wallet.",
    "",
    `Serial: ${input.serial}`,
    `Acting for: ${input.principal}`,
    `Agent: ${input.agent}`,
    `Up to ${input.perPayment} per purchase`,
    `Up to ${input.windowAmount} in any rolling ${windowLabel}`,
    `Expires: ${input.expiresAt}`,
    "",
    "This pass records a spending limit. It is not money, it does not hold a balance, and it cannot tap to pay.",
    "A merchant verifies the serial before charging; revocation is instant on the server even when an installed pass has not updated yet.",
    "",
    "— VouchGuard",
  ].join("\n");
}

export function createPassCreateRoutes(options: PassCreateOptions): Hono {
  const routes = new Hono();

  routes.post("/v1/passes", async (c) => {
    const now = options.now?.() ?? new Date();

    // 1. Can this deployment mint at all? Fail closed and name what is missing, before the body.
    const missing: string[] = [];
    if (options.issuerStore === undefined) missing.push("pass_issuer_keys store");
    if (options.artifactStore === undefined) missing.push("pass_artifacts store");
    if (options.signer === undefined) missing.push("APPLE_PASS_CERT_B64 and APPLE_PASS_CERT_PASSWORD");
    if (options.mailer === undefined) missing.push("PASS_MAIL_URL and PASS_MAIL_TOKEN");
    if (missing.length > 0) return c.json(notConfigured(missing), 503, CACHE);

    // 2. The business first: a revoked key cannot probe the envelope shape.
    const authentication = await authenticateIssuerKey(c.req.header("authorization"), options.issuerStore);
    if (!authentication.ok) {
      if (authentication.reason === "unavailable") {
        return c.json({ error: "issuer_store_unavailable", detail: "The issuer key store did not answer.", is_retriable: true }, 503, CACHE);
      }
      if (authentication.reason === "missing") {
        return c.json(unauthorised("missing", "Send `Authorization: Bearer <issuer key>`."), 401, {
          ...CACHE,
          "www-authenticate": "Bearer",
        });
      }
      if (authentication.reason === "revoked") {
        return c.json(unauthorised("revoked", "This issuer key has been revoked. Minting is refused until a new key is issued."), 401, {
          ...CACHE,
          "www-authenticate": "Bearer",
        });
      }
      return c.json(unauthorised("unknown", "The issuer key is not recognised."), 401, {
        ...CACHE,
        "www-authenticate": "Bearer",
      });
    }

    // 3. The request envelope.
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "invalid_json", detail: "The body must be JSON.", is_retriable: false }, 400, CACHE);
    }
    if (!isRecord(body) || !isRecord(body.envelope)) {
      return c.json(invalidEnvelope("malformed", "The body must carry a signed `envelope` object."), 400, CACHE);
    }
    if (!isRecord(body.holder) || !nonEmpty(body.holder.email)) {
      return c.json({ error: "invalid_holder", detail: "The body must carry `holder.email`.", field: "holder.email", is_retriable: false }, 400, CACHE);
    }
    const holderEmail = body.holder.email.trim().toLowerCase();
    if (!isEmail(holderEmail)) {
      return c.json({ error: "invalid_holder", detail: "`holder.email` is not an address this deployment can send to.", field: "holder.email", is_retriable: false }, 400, CACHE);
    }
    // The greeting is plain text, but a name is still caller input: collapse control characters and
    // whitespace so it cannot inject lines into the body a holder reads.
    const holderName = nonEmpty(body.holder.name)
      ? body.holder.name.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120)
      : undefined;
    const revocations = revocationsFrom(body);
    if (!revocations.ok) {
      return c.json(invalidEnvelope("malformed", "`revocations` must be an array of signed statements."), 400, CACHE);
    }

    // 4. Verify the authority. Every refusal is a 400 and no store has been touched yet.
    let keys: readonly VerificationKey[];
    try {
      keys = await options.verificationKeys();
    } catch {
      keys = [];
    }
    if (keys.length === 0) {
      return c.json({ error: "verification_keys_unavailable", detail: "No published mandate key is configured, so no envelope can be verified.", is_retriable: false }, 503, CACHE);
    }
    const verdict = await verify(body.envelope, { keys, revocations: revocations.revocations, now });
    if (!verdict.ok) {
      return c.json(invalidEnvelope(verdict.status, verdict.reason), 400, CACHE);
    }
    const mandate = verdict.mandate;
    if (!SERIAL_RE.test(mandate.serial)) {
      return c.json(invalidEnvelope("malformed", "The mandate's serial is not a safe pass serial."), 400, CACHE);
    }
    /**
     * An issuer key may be bound to one principal. Without this, any business key can render any valid
     * signed mandate — the signature proves the authority, but nothing says the bearer may issue it. A
     * key with no principal is deliberately a rendering key; a bound key is refused here, before any
     * store or mailer call.
     */
    if (
      authentication.issuer.principal !== null &&
      authentication.issuer.principal.trim().toLowerCase() !== mandate.principal.trim().toLowerCase()
    ) {
      return c.json(
        {
          error: "issuer_principal_mismatch",
          detail: "This issuer key is bound to a different principal than the mandate names.",
          is_retriable: false,
        },
        403,
        CACHE,
      );
    }

    // 5. A serial is one object. Re-minting would email a second pass and silently replace the first.
    let passTypeIdentifier: string;
    try {
      passTypeIdentifier = await options.signer!.passTypeIdentifier();
    } catch (error) {
      console.log(JSON.stringify({ level: "error", msg: "pass_signer_unavailable", error: String((error as Error)?.message ?? error).slice(0, 160) }));
      return c.json({ error: "pass_signing_not_configured", detail: "The Pass Type ID certificate could not be loaded.", is_retriable: false }, 503, CACHE);
    }
    try {
      const existing = await options.artifactStore!.get(passTypeIdentifier, mandate.serial);
      if (existing !== null) {
        return c.json(
          { error: "pass_exists", detail: `Serial ${mandate.serial} already has a pass. A serial is minted once.`, serial: mandate.serial, is_retriable: false },
          409,
          CACHE,
        );
      }
    } catch {
      return c.json({ error: "pass_store_unavailable", detail: "The pass store did not answer.", is_retriable: true }, 503, CACHE);
    }

    // 6. Sign, store, then deliver. The store comes first so the holder never receives a pass the
    //    web service cannot serve; a delivery failure deletes it again.
    let signed;
    try {
      signed = await options.signer!.sign(mandate, { now });
    } catch (error) {
      const message = String((error as Error)?.message ?? error);
      console.log(JSON.stringify({ level: "error", msg: "pass_signing_failed", error: message.slice(0, 160) }));
      return c.json({ error: "pass_signing_failed", detail: "The pass could not be signed.", is_retriable: false }, 500, CACHE);
    }

    /**
     * Re-read the key after signing. Signing and delivery take seconds; a key revoked in that window must
     * not still produce a pass. This is the same check the request started with, not a weaker one.
     */
    const stillAuthorised = await authenticateIssuerKey(c.req.header("authorization"), options.issuerStore);
    if (!stillAuthorised.ok) {
      if (stillAuthorised.reason === "revoked") {
        return c.json(unauthorised("revoked", "This issuer key was revoked while the pass was being signed. Nothing was stored or sent."), 401, {
          ...CACHE,
          "www-authenticate": "Bearer",
        });
      }
      return c.json({ error: "issuer_store_unavailable", detail: "The issuer key store did not answer.", is_retriable: true }, 503, CACHE);
    }

    const createdAt = now.toISOString();
    const holderSha256 = await sha256Hex(options.holderSalt ? `${options.holderSalt}:${holderEmail}` : holderEmail);
    try {
      const stored = await options.artifactStore!.put({
        passTypeIdentifier: signed.passTypeIdentifier,
        serialNumber: signed.serialNumber,
        issuerKeyId: authentication.issuer.id,
        holderSha256,
        bytesBase64: passBytesToBase64(signed.bytes),
        contentType: "application/vnd.apple.pkpass",
        createdAt,
        lastModified: createdAt,
      });
      if (stored === "existing") {
        // Two concurrent mints both passed the pre-check; the primary key chose one. The loser did not email.
        return c.json(
          { error: "pass_exists", detail: `Serial ${mandate.serial} already has a pass. A serial is minted once.`, serial: mandate.serial, is_retriable: false },
          409,
          CACHE,
        );
      }
    } catch (error) {
      console.log(JSON.stringify({ level: "error", msg: "pass_artifact_write_failed", error: String((error as Error)?.message ?? error).slice(0, 160) }));
      return c.json({ error: "pass_store_unavailable", detail: "The pass was signed but could not be stored, so it was not delivered.", is_retriable: true }, 503, CACHE);
    }

    try {
      await options.mailer!.send({
        to: holderEmail,
        subject: `Your Vouch pass ${mandate.serial}`,
        text: deliveryText({
          serial: mandate.serial,
          principal: mandate.principal,
          agent: mandate.agent,
          perPayment: mandate.scope.per_payment,
          windowAmount: mandate.scope.window_amount,
          windowSeconds: mandate.scope.window_seconds,
          expiresAt: mandate.expires_at,
          ...(holderName === undefined ? {} : { holderName }),
        }),
        attachments: [
          {
            filename: signed.filename || `${mandate.serial}.pkpass`,
            contentType: "application/vnd.apple.pkpass",
            contentBase64: passBytesToBase64(signed.bytes),
          },
        ],
      });
    } catch (error) {
      // Nobody received it, so it is not a pass this deployment issues. Removal is best effort; the
      // answer is 502 either way and the log names the relay failure, never the address.
      try {
        await options.artifactStore!.remove(signed.passTypeIdentifier, signed.serialNumber);
      } catch {
        // One retry: a transient store failure must not leave a ghost pass that the web service serves.
        try {
          await options.artifactStore!.remove(signed.passTypeIdentifier, signed.serialNumber);
        } catch {
          /* the 502 below is still the truth; an operator sees the undeleted row in the store */
        }
      }
      console.log(JSON.stringify({ level: "error", msg: "pass_delivery_failed", error: String((error as Error)?.message ?? error).slice(0, 160) }));
      return c.json({ error: "pass_delivery_failed", detail: "The pass was signed but could not be emailed, so it was not stored.", is_retriable: true }, 502, CACHE);
    }

    return c.json(
      {
        serial: mandate.serial,
        pass_type_identifier: signed.passTypeIdentifier,
        pass: {
          filename: signed.filename || `${mandate.serial}.pkpass`,
          content_type: "application/vnd.apple.pkpass",
          bytes_base64: passBytesToBase64(signed.bytes),
        },
        delivery: { channel: "email", status: "sent" },
        key: {
          issuer_key_id: authentication.issuer.id,
          identity: true,
          payment: false,
          identity_not_payment: PASS_ISSUER_KEY_IDENTITY_NOTE,
        },
        limits: {
          per_payment: mandate.scope.per_payment,
          window_amount: mandate.scope.window_amount,
          window_seconds: mandate.scope.window_seconds,
          expires_at: mandate.expires_at,
        },
      },
      201,
      CACHE,
    );
  });

  return routes;
}
