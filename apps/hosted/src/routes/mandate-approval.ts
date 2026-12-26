/**
 * The one-tap standing approval (#1179): the moment a 2¢ purchase becomes a mandate, and the spend
 * path that lets the agent's next hundred purchases settle without a prompt.
 *
 * The mandate machinery already existed (#412, #455, #503): a per-transaction cap, a rolling window,
 * expiry that fails closed, and a signed revocation that outranks expiry. What was missing was the
 * moment between an agent and a person:
 *
 *   POST /v1/mandate/request              agent describes the purchase (counterparty, amount, purpose)
 *   GET  /v1/mandate/request/:id          the approval card's data: cap, period, seller board row
 *   POST /v1/mandate/request/:id/approve  one tap: sign and store a mandate with that cap and period
 *   POST /v1/mandate/request/:id/revoke   revoke the mandate immediately, signed, and say so
 *   POST /v1/mandate/:serial/spend        settle the next identical purchase, refusing at the cap
 *
 * **The id is the capability.** Like a mandate serial, the request id is 128 random bits and is the
 * approval/revoke handle. A stranger with the id can read the request and act on it; a stranger
 * without one can do nothing. The screen is noindex, and the id is never listed.
 *
 * **The card is informed by what we ship.** The seller row comes from `@paystage/preflight`'s
 * verified-payee registry and deny lists (`seller-row.ts`), never from a network call at approval
 * time. A hard-deny match is refused by the server, not merely styled on the screen.
 *
 * **The spend ledger is the source of the rolling cap.** `POST /v1/mandate/:serial/spend` re-reads
 * the stored envelope and the spend rows after the window cutoff on every call, checks revocation
 * before expiry, then runs `evaluateMandate` with the same rules a seller would. A revoked mandate
 * refuses on the very next call; the cap is inclusive, so the purchase that would push the window
 * over the ceiling is the one refused.
 *
 * **No balance, no float (#1180).** This route issues and checks permissions; it never holds or moves
 * funds and never creates a wallet.
 */

import { Hono } from "hono";
import { evaluateMandate, issue, revoke, type Mandate } from "@paystage/mandate";
import { PROBLEMS } from "../problem.js";
import { writeMandate, revokeStoredMandate, type MandateStore } from "../mandate-store.js";
import {
  MANDATE_REQUEST_ID_RE,
  generateRequestId,
  type MandateRequestRecord,
  type MandateRequestStore,
  type MandateSpendEntry,
  type MandateSpendStore,
} from "../mandate-approval-store.js";
import { buildSellerRow, resolveCounterparty, type SellerBoardRow } from "../seller-row.js";
import { MANDATE_SERIAL_RE } from "./mandate.js";
import type { VerificationKey } from "./mandate-mint.js";

const CACHE = { "cache-control": "no-store, max-age=0" };
const USDC_DECIMALS = 6;
const USDC_ATOMIC = 1_000_000n;
const DEFAULT_CAP_MULTIPLIER = 100n;
const DEFAULT_PERIOD_SECONDS = 86_400;
const MAX_PERIOD_SECONDS = 366 * 86_400;
const REQUEST_TTL_SECONDS = 86_400;
const PURPOSE_MAX = 500;
const IDENTITY_MAX = 200;

export const REVOKED_MESSAGE = "Revoked — this mandate can no longer pay.";
export const APPROVED_MESSAGE = "Approved. Your agent's next identical purchase settles with no prompt.";

export interface MandateApprovalOptions {
  /** The mandate store the signed envelope and revocation are written to. */
  store: MandateStore | undefined;
  /** Pending/approved requests, indexed by their capability id. */
  requestStore: MandateRequestStore | undefined;
  /** Append-only spend ledger used for the rolling window. */
  spendStore: MandateSpendStore | undefined;
  /** The tenant every approved mandate belongs to. Never a request field. */
  tenantId: string | undefined;
  /** PKCS#8 base64 P-256 key, or `privateKey` in tests. */
  signingKeyPkcs8B64?: string | undefined;
  privateKey?: CryptoKey | undefined;
  /** The key id the approval signs under; defaults to `@paystage/mandate`'s receipt kid. */
  kid?: string | undefined;
  /** The published key set the signed mandate/revocation verifies against. */
  verificationKeys: () => Promise<readonly VerificationKey[]>;
  /** Where the approval card lives, e.g. `https://vouchguard.app`. */
  approvalBase: string;
  /** Injectable clock, so expiry and the rolling window are testable. */
  now?: (() => Date) | undefined;
}

export type MandateApprovalStatus = "pending" | "approved" | "revoked" | "expired" | "denied";

export interface MandateApprovalView {
  id: string;
  status: MandateApprovalStatus;
  status_message: string;
  approval_url: string;
  created_at: string;
  expires_at: string;
  purpose: string;
  counterparty: string;
  counterparty_host: string | null;
  payee: string;
  amount: string;
  cap: string;
  period_seconds: number;
  agent: string;
  principal: string;
  seller: SellerBoardRow;
  mandate: {
    serial: string;
    issued_at: string;
    expires_at: string;
    revoked_at: string | null;
  } | null;
  approve_available: boolean;
  revoke_available: boolean;
}

function nonEmpty(value: string | undefined | null): value is string {
  return typeof value === "string" && value.length > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Whole USDC decimal string (max 6 decimals) → atomic units, or null when malformed. */
function parseUsdc(value: unknown): bigint | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!/^\d+(?:\.\d{1,6})?$/.test(trimmed)) return null;
  const [whole, fraction = ""] = trimmed.split(".");
  if (whole === undefined) return null;
  const padded = (fraction + "000000").slice(0, USDC_DECIMALS);
  return BigInt(whole) * USDC_ATOMIC + BigInt(padded);
}

/** Atomic units → canonical whole-USDC string, at least two decimals (e.g. "0.02", "2.00"). */
function formatUsdc(atomic: bigint): string {
  if (atomic < 0n) return `-${formatUsdc(-atomic)}`;
  const whole = atomic / USDC_ATOMIC;
  const fraction = (atomic % USDC_ATOMIC).toString().padStart(USDC_DECIMALS, "0").replace(/0+$/, "");
  return `${whole.toString()}.${fraction.padEnd(2, "0")}`;
}

function trimIdentity(value: unknown, fallback: string): string | null {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "" || trimmed.length > IDENTITY_MAX) return null;
  return trimmed;
}

function approvalUrl(base: string, id: string): string {
  return `${base.replace(/\/+$/, "")}/approve/${id}`;
}

export function buildApprovalView(
  record: MandateRequestRecord,
  approvalBase: string,
  now: Date,
): MandateApprovalView {
  const nowMs = now.getTime();
  const requestExpired = nowMs >= Date.parse(record.expires_at);
  const mandate =
    record.mandate_serial !== null &&
    record.mandate_issued_at !== null &&
    record.mandate_expires_at !== null
      ? {
          serial: record.mandate_serial,
          issued_at: record.mandate_issued_at,
          expires_at: record.mandate_expires_at,
          revoked_at: record.revoked_at,
        }
      : null;

  let status: MandateApprovalStatus;
  let statusMessage: string;
  if (record.status === "revoked") {
    status = "revoked";
    statusMessage = REVOKED_MESSAGE;
  } else if (record.status === "denied") {
    status = "denied";
    statusMessage = "Denied — no mandate was issued.";
  } else if (record.status === "approved") {
    const mandateExpired =
      record.mandate_expires_at !== null && nowMs >= Date.parse(record.mandate_expires_at);
    if (mandateExpired) {
      status = "expired";
      statusMessage = "Expired. This mandate can no longer pay.";
    } else {
      status = "approved";
      statusMessage = APPROVED_MESSAGE;
    }
  } else if (record.seller.deny_list.hard_deny) {
    status = "pending";
    statusMessage = `Approval is blocked: ${record.seller.deny_list.label}.`;
  } else if (requestExpired) {
    status = "expired";
    statusMessage = "This approval request expired before it was approved. Nothing was issued.";
  } else {
    status = "pending";
    statusMessage =
      "Waiting for one tap. Your agent can spend up to this cap with this seller without asking again.";
  }

  const approveAvailable =
    status === "pending" && !requestExpired && !record.seller.deny_list.hard_deny;
  const revokeAvailable = record.status === "approved" && status === "approved";

  return {
    id: record.id,
    status,
    status_message: statusMessage,
    approval_url: approvalUrl(approvalBase, record.id),
    created_at: record.created_at,
    expires_at: record.expires_at,
    purpose: record.purpose,
    counterparty: record.counterparty,
    counterparty_host: record.counterparty_host,
    payee: record.payee,
    amount: record.amount,
    cap: record.cap,
    period_seconds: record.period_seconds,
    agent: record.agent,
    principal: record.principal,
    seller: record.seller,
    mandate,
    approve_available: approveAvailable,
    revoke_available: revokeAvailable,
  };
}

async function safeKeys(
  keys: () => Promise<readonly VerificationKey[]>,
): Promise<readonly VerificationKey[]> {
  try {
    return await keys();
  } catch {
    return [];
  }
}

export function createMandateApprovalRoutes(options: MandateApprovalOptions): Hono {
  const routes = new Hono();
  const clock = (): Date => options.now?.() ?? new Date();
  const hasSigning = nonEmpty(options.signingKeyPkcs8B64) || options.privateKey !== undefined;
  const signingOptions = () =>
    options.privateKey !== undefined
      ? { privateKey: options.privateKey }
      : { signingKeyPkcs8B64: options.signingKeyPkcs8B64 as string };

  routes.post("/v1/mandate/request", async (c) => {
    const now = clock();
    if (options.requestStore === undefined) {
      return c.json(PROBLEMS.mandateApprovalNotConfigured(), 503, CACHE);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json(PROBLEMS.invalidJson(), 400, CACHE);
    }
    if (!isRecord(body)) return c.json(PROBLEMS.invalidJson(), 400, CACHE);

    const purposeRaw = body.purpose;
    if (typeof purposeRaw !== "string" || purposeRaw.trim() === "") {
      return c.json(
        PROBLEMS.mandateRequestInvalid(
          "purpose must be a non-empty sentence describing what the agent is buying.",
          "purpose",
          "Send purpose as a short plain-language string, e.g. \"Company registry lookup for the Q4 supplier review\".",
        ),
        400,
        CACHE,
      );
    }
    const purpose = purposeRaw.trim();
    if (purpose.length > PURPOSE_MAX) {
      return c.json(
        PROBLEMS.mandateRequestInvalid(
          `purpose is ${purpose.length} characters; the limit is ${PURPOSE_MAX}.`,
          "purpose",
          "Keep purpose to one short sentence a person can read on the approval card.",
        ),
        400,
        CACHE,
      );
    }

    const amountAtomic = parseUsdc(body.amount);
    if (amountAtomic === null || amountAtomic <= 0n) {
      return c.json(
        PROBLEMS.mandateRequestInvalid(
          "amount must be a positive USDC decimal string with at most 6 decimals (e.g. \"0.02\").",
          "amount",
          "Send amount as a decimal string in whole USDC, e.g. \"0.02\".",
        ),
        400,
        CACHE,
      );
    }

    let capAtomic: bigint;
    if (body.cap === undefined || body.cap === null) {
      capAtomic = amountAtomic * DEFAULT_CAP_MULTIPLIER;
    } else {
      const parsedCap = parseUsdc(body.cap);
      if (parsedCap === null || parsedCap <= 0n) {
        return c.json(
          PROBLEMS.mandateRequestInvalid(
            "cap must be a positive USDC decimal string with at most 6 decimals.",
            "cap",
            "Send cap as a decimal string in whole USDC, or omit it to default to 100 × amount.",
          ),
          400,
          CACHE,
        );
      }
      capAtomic = parsedCap;
    }
    if (capAtomic < amountAtomic) {
      return c.json(
        PROBLEMS.mandateRequestInvalid(
          `cap ${formatUsdc(capAtomic)} is below one purchase (${formatUsdc(amountAtomic)}), so the mandate could never pay.`,
          "cap",
          "Set cap at least as high as amount.",
        ),
        400,
        CACHE,
      );
    }

    let periodSeconds = DEFAULT_PERIOD_SECONDS;
    if (body.period_seconds !== undefined && body.period_seconds !== null) {
      if (
        typeof body.period_seconds !== "number" ||
        !Number.isInteger(body.period_seconds) ||
        body.period_seconds <= 0 ||
        body.period_seconds > MAX_PERIOD_SECONDS
      ) {
        return c.json(
          PROBLEMS.mandateRequestInvalid(
            `period_seconds must be a positive integer no greater than ${MAX_PERIOD_SECONDS}.`,
            "period_seconds",
            "Send the period in seconds, e.g. 86400 for 24 hours.",
          ),
          400,
          CACHE,
        );
      }
      periodSeconds = body.period_seconds;
    }

    const agent = trimIdentity(body.agent, "agent");
    if (agent === null) {
      return c.json(
        PROBLEMS.mandateRequestInvalid(
          "agent must be a non-empty string of at most 200 characters, or omitted.",
          "agent",
          "Send the agent's self-asserted name, e.g. \"research-teammate\".",
        ),
        400,
        CACHE,
      );
    }
    const principal = trimIdentity(body.principal, "the person who approved");
    if (principal === null) {
      return c.json(
        PROBLEMS.mandateRequestInvalid(
          "principal must be a non-empty string of at most 200 characters, or omitted.",
          "principal",
          "Omit principal to use \"the person who approved\", or send the principal's display name.",
        ),
        400,
        CACHE,
      );
    }
    if (agent.toLowerCase() === principal.toLowerCase()) {
      return c.json(
        PROBLEMS.mandateRequestInvalid(
          "agent and principal are the same identity: a mandate must be granted by someone other than the agent.",
          "agent",
          "Use a different agent name from the principal; the approval screen is the other party.",
        ),
        400,
        CACHE,
      );
    }

    const resolved = resolveCounterparty(body.counterparty, body.payee);
    if (!resolved.ok) {
      return c.json(
        PROBLEMS.mandateRequestInvalid(resolved.detail, resolved.field, resolved.fix),
        400,
        CACHE,
      );
    }
    const seller = buildSellerRow({ host: resolved.host, payee: resolved.payee }, now);
    const id = generateRequestId();
    const record: MandateRequestRecord = {
      id,
      status: "pending",
      created_at: now.toISOString(),
      expires_at: new Date(now.getTime() + REQUEST_TTL_SECONDS * 1000).toISOString(),
      purpose,
      counterparty: String(body.counterparty).trim(),
      counterparty_host: resolved.host,
      payee: resolved.payee,
      amount: formatUsdc(amountAtomic),
      cap: formatUsdc(capAtomic),
      period_seconds: periodSeconds,
      agent,
      principal,
      seller,
      mandate_serial: null,
      mandate_issued_at: null,
      mandate_expires_at: null,
      approved_at: null,
      revoked_at: null,
    };

    try {
      await options.requestStore.create(record);
    } catch (error) {
      console.log(
        JSON.stringify({
          level: "error",
          msg: "mandate_request_create_failed",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json(PROBLEMS.mandateRequestStoreUnavailable(), 503, CACHE);
    }

    return c.json(buildApprovalView(record, options.approvalBase, now), 201, CACHE);
  });

  routes.get("/v1/mandate/request/:id", async (c) => {
    const now = clock();
    if (options.requestStore === undefined) {
      return c.json(PROBLEMS.mandateApprovalNotConfigured(), 503, CACHE);
    }
    const id = c.req.param("id");
    if (!MANDATE_REQUEST_ID_RE.test(id)) {
      return c.json(
        PROBLEMS.mandateRequestInvalid(
          `id ${JSON.stringify(id)} is not a request id (mreq_ followed by 22-64 URL-safe characters).`,
          "id",
          "Use the id from the approval_url returned by POST /v1/mandate/request.",
        ),
        400,
        CACHE,
      );
    }
    let record: MandateRequestRecord | null;
    try {
      record = await options.requestStore.get(id);
    } catch (error) {
      console.log(
        JSON.stringify({
          level: "error",
          msg: "mandate_request_read_failed",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json(PROBLEMS.mandateRequestStoreUnavailable(), 503, CACHE);
    }
    if (record === null) {
      return c.json(PROBLEMS.mandateRequestNotFound(id), 404, CACHE);
    }
    // Re-read the seller row from the shipped lists at view time: a host or address that gained a
    // deny-list entry (or lost its verified-payee row) after the request must not keep reading clean
    // on the person's screen. Approval recomputes it again before minting.
    const fresh: MandateRequestRecord = {
      ...record,
      seller: buildSellerRow({ host: record.counterparty_host, payee: record.payee }, now),
    };
    return c.json(buildApprovalView(fresh, options.approvalBase, now), 200, CACHE);
  });

  routes.post("/v1/mandate/request/:id/approve", async (c) => {
    const now = clock();
    if (
      options.requestStore === undefined ||
      options.store === undefined ||
      !nonEmpty(options.tenantId) ||
      !hasSigning
    ) {
      return c.json(PROBLEMS.mandateApprovalNotConfigured(), 503, CACHE);
    }
    const id = c.req.param("id");
    if (!MANDATE_REQUEST_ID_RE.test(id)) {
      return c.json(
        PROBLEMS.mandateRequestInvalid(
          `id ${JSON.stringify(id)} is not a request id.`,
          "id",
          "Use the id from the approval_url returned by POST /v1/mandate/request.",
        ),
        400,
        CACHE,
      );
    }

    let record: MandateRequestRecord | null;
    try {
      record = await options.requestStore.get(id);
    } catch (error) {
      console.log(
        JSON.stringify({
          level: "error",
          msg: "mandate_request_read_failed",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json(PROBLEMS.mandateRequestStoreUnavailable(), 503, CACHE);
    }
    if (record === null) return c.json(PROBLEMS.mandateRequestNotFound(id), 404, CACHE);

    // Approving an already-approved request is a double-tap, not an error: no second mandate is
    // minted, and the same record is returned.
    if (record.status === "approved") {
      return c.json(buildApprovalView(record, options.approvalBase, now), 200, CACHE);
    }
    if (record.status !== "pending") {
      return c.json(PROBLEMS.mandateRequestNotPending(record.status), 409, CACHE);
    }
    if (now.getTime() >= Date.parse(record.expires_at)) {
      return c.json(PROBLEMS.mandateRequestExpired(), 409, CACHE);
    }

    const seller = buildSellerRow({ host: record.counterparty_host, payee: record.payee }, now);
    if (seller.deny_list.hard_deny) {
      record.seller = seller;
      try {
        await options.requestStore.update(record);
      } catch {
        // The refusal stands even if the refreshed row could not be stored.
      }
      return c.json(
        PROBLEMS.mandateCounterpartyDenied(seller.deny_list.label, seller.deny_list.detail),
        409,
        CACHE,
      );
    }

    const keys = await safeKeys(options.verificationKeys);
    if (keys.length === 0) {
      return c.json(PROBLEMS.mandateApprovalNotConfigured(), 503, CACHE);
    }

    const expiresAt = new Date(now.getTime() + record.period_seconds * 1000);
    let mandate: Mandate;
    try {
      mandate = await issue(
        {
          principal: record.principal,
          agent: record.agent,
          scope: {
            per_payment: record.amount,
            window_amount: record.cap,
            window_seconds: record.period_seconds,
            allowed_payees: [record.payee],
          },
          issued_at: now,
          expires_at: expiresAt,
          revocable: true,
        },
        {
          ...signingOptions(),
          ...(options.kid === undefined ? {} : { kid: options.kid }),
          now,
        },
      );
    } catch (error) {
      console.log(
        JSON.stringify({
          level: "error",
          msg: "mandate_approval_sign_failed",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json(PROBLEMS.mandateApprovalSigningFailed(), 503, CACHE);
    }

    try {
      await writeMandate(options.store, mandate, {
        tenantId: options.tenantId,
        verify: { keys, now },
        now,
      });
    } catch (error) {
      console.log(
        JSON.stringify({
          level: "error",
          msg: "mandate_approval_write_failed",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json(PROBLEMS.mandateMintStoreUnavailable(), 503, CACHE);
    }

    record.status = "approved";
    record.seller = seller;
    record.mandate_serial = mandate.serial;
    record.mandate_issued_at = mandate.issued_at;
    record.mandate_expires_at = mandate.expires_at;
    record.approved_at = now.toISOString();
    try {
      await options.requestStore.update(record);
    } catch (error) {
      console.log(
        JSON.stringify({
          level: "error",
          msg: "mandate_approval_request_update_failed",
          serial: mandate.serial,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json(PROBLEMS.mandateRequestStoreUnavailable(), 503, CACHE);
    }

    return c.json(buildApprovalView(record, options.approvalBase, now), 200, CACHE);
  });

  routes.post("/v1/mandate/request/:id/revoke", async (c) => {
    const now = clock();
    if (
      options.requestStore === undefined ||
      options.store === undefined ||
      !hasSigning
    ) {
      return c.json(PROBLEMS.mandateApprovalNotConfigured(), 503, CACHE);
    }
    const id = c.req.param("id");
    if (!MANDATE_REQUEST_ID_RE.test(id)) {
      return c.json(
        PROBLEMS.mandateRequestInvalid(
          `id ${JSON.stringify(id)} is not a request id.`,
          "id",
          "Use the id from the approval_url returned by POST /v1/mandate/request.",
        ),
        400,
        CACHE,
      );
    }

    let record: MandateRequestRecord | null;
    try {
      record = await options.requestStore.get(id);
    } catch (error) {
      console.log(
        JSON.stringify({
          level: "error",
          msg: "mandate_request_read_failed",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json(PROBLEMS.mandateRequestStoreUnavailable(), 503, CACHE);
    }
    if (record === null) return c.json(PROBLEMS.mandateRequestNotFound(id), 404, CACHE);

    if (record.status === "revoked") {
      return c.json(
        { ...buildApprovalView(record, options.approvalBase, now), already_revoked: true },
        200,
        CACHE,
      );
    }
    if (record.status !== "approved" || record.mandate_serial === null) {
      return c.json(PROBLEMS.mandateRequestNotApproved(), 409, CACHE);
    }

    const serial = record.mandate_serial;
    let stored: Awaited<ReturnType<MandateStore["getEnvelope"]>>;
    try {
      stored = await options.store.getEnvelope(serial);
    } catch (error) {
      console.log(
        JSON.stringify({
          level: "error",
          msg: "mandate_approval_revoke_read_failed",
          serial,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json(PROBLEMS.mandateRevokeStoreUnavailable(), 503, CACHE);
    }
    if (stored === null) return c.json(PROBLEMS.mandateNotFound(serial), 404, CACHE);

    if (stored.state === "revoked") {
      record.status = "revoked";
      record.revoked_at = stored.revoked_at ?? now.toISOString();
      try {
        await options.requestStore.update(record);
      } catch {
        // The mandate store is already revoked; the view still reports the truth.
      }
      return c.json(
        { ...buildApprovalView(record, options.approvalBase, now), already_revoked: true },
        200,
        CACHE,
      );
    }

    const keys = await safeKeys(options.verificationKeys);
    if (keys.length === 0) {
      return c.json(PROBLEMS.mandateApprovalNotConfigured(), 503, CACHE);
    }

    let statement;
    try {
      statement = await revoke(stored.envelope, {
        ...signingOptions(),
        ...(options.kid === undefined ? {} : { kid: options.kid }),
        now,
        reason: "Revoked by the person who approved this mandate",
      });
    } catch (error) {
      console.log(
        JSON.stringify({
          level: "error",
          msg: "mandate_approval_revoke_sign_failed",
          serial,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json(PROBLEMS.mandateApprovalSigningFailed(), 503, CACHE);
    }

    try {
      await revokeStoredMandate(options.store, stored.envelope, statement, {
        verify: { keys, now },
        now,
      });
    } catch (error) {
      console.log(
        JSON.stringify({
          level: "error",
          msg: "mandate_approval_revoke_write_failed",
          serial,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json(PROBLEMS.mandateRevokeStoreUnavailable(), 503, CACHE);
    }

    record.status = "revoked";
    record.revoked_at = statement.revoked_at;
    try {
      await options.requestStore.update(record);
    } catch (error) {
      // The signed revocation is already stored on the mandate, which is what every spend checks.
      // Log the stale request row; do not report the revoke as failed when it is in force.
      console.log(
        JSON.stringify({
          level: "error",
          msg: "mandate_approval_revoke_request_update_failed",
          serial,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }

    return c.json(buildApprovalView(record, options.approvalBase, now), 200, CACHE);
  });

  routes.post("/v1/mandate/:serial/spend", async (c) => {
    const now = clock();
    const serial = c.req.param("serial");
    if (!MANDATE_SERIAL_RE.test(serial)) {
      return c.json(PROBLEMS.invalidSerial(serial), 400, CACHE);
    }
    if (options.store === undefined || options.spendStore === undefined) {
      return c.json(PROBLEMS.mandateApprovalNotConfigured(), 503, CACHE);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json(PROBLEMS.invalidJson(), 400, CACHE);
    }
    if (!isRecord(body)) return c.json(PROBLEMS.invalidJson(), 400, CACHE);

    const amountAtomic = parseUsdc(body.amount);
    if (amountAtomic === null || amountAtomic <= 0n) {
      return c.json(
        PROBLEMS.mandateSpendInvalid(
          "amount must be a positive USDC decimal string with at most 6 decimals (e.g. \"0.02\").",
          "amount",
          "Send amount as a decimal string in whole USDC, e.g. \"0.02\".",
        ),
        400,
        CACHE,
      );
    }

    let stored: Awaited<ReturnType<MandateStore["getEnvelope"]>>;
    try {
      stored = await options.store.getEnvelope(serial);
    } catch (error) {
      console.log(
        JSON.stringify({
          level: "error",
          msg: "mandate_spend_read_failed",
          serial,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json(PROBLEMS.mandateSourceUnavailable(), 503, CACHE);
    }
    if (stored === null) return c.json(PROBLEMS.mandateSpendNotFound(serial), 404, CACHE);

    // Revocation outranks expiry and the cap: the stored state is checked before anything else.
    if (stored.state === "revoked") {
      const reason = `mandate.revoked: serial ${serial} was revoked${
        stored.revoked_at === null ? " earlier" : ` at ${stored.revoked_at}`
      }; a revoked mandate cannot pay`;
      return c.json(
        { ...PROBLEMS.mandateSpendRefused("revoked", reason), ok: false, rule: "revoked", reason },
        403,
        CACHE,
      );
    }

    let payee: string;
    if (body.payee === undefined || body.payee === null || body.payee === "") {
      const allowed = stored.envelope.scope.allowed_payees;
      if (allowed === undefined || allowed.length !== 1 || allowed[0] === undefined) {
        return c.json(
          PROBLEMS.mandateSpendInvalid(
            "payee is required: this mandate does not name exactly one allowed payee to default to.",
            "payee",
            "Send payee as the 0x seller address for this purchase.",
          ),
          400,
          CACHE,
        );
      }
      payee = allowed[0];
    } else if (typeof body.payee === "string" && body.payee.trim() !== "") {
      payee = body.payee.trim();
    } else {
      return c.json(
        PROBLEMS.mandateSpendInvalid(
          "payee must be a non-empty address string when supplied.",
          "payee",
          "Send payee as the 0x seller address for this purchase.",
        ),
        400,
        CACHE,
      );
    }

    const cutoff = new Date(now.getTime() - stored.envelope.scope.window_seconds * 1000);
    let spendRows: MandateSpendEntry[];
    try {
      spendRows = await options.spendStore.list(serial, cutoff);
    } catch (error) {
      console.log(
        JSON.stringify({
          level: "error",
          msg: "mandate_spend_list_failed",
          serial,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json(PROBLEMS.mandateSpendStoreUnavailable(), 503, CACHE);
    }

    const verdict = evaluateMandate({
      mandate: stored.envelope,
      payment: {
        amount: amountAtomic.toString(),
        payee,
        decimals: USDC_DECIMALS,
        symbol: "USDC",
      },
      history: spendRows,
      now,
    });
    if (!verdict.ok) {
      return c.json(
        { ...PROBLEMS.mandateSpendRefused(verdict.rule, verdict.reason), ok: false, rule: verdict.rule, reason: verdict.reason },
        403,
        CACHE,
      );
    }

    const at = now.toISOString();
    try {
      await options.spendStore.record(serial, { amount: amountAtomic.toString(), at, payee });
    } catch (error) {
      console.log(
        JSON.stringify({
          level: "error",
          msg: "mandate_spend_record_failed",
          serial,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json(PROBLEMS.mandateSpendStoreUnavailable(), 503, CACHE);
    }

    let spent = amountAtomic;
    for (const entry of spendRows) {
      if (/^\d+$/.test(entry.amount)) spent += BigInt(entry.amount);
    }
    const windowAtomic = parseUsdc(stored.envelope.scope.window_amount) ?? 0n;
    const remaining = windowAtomic > spent ? windowAtomic - spent : 0n;

    return c.json(
      {
        ok: true,
        settled: true,
        serial,
        amount: formatUsdc(amountAtomic),
        payee,
        at,
        mandate: {
          serial,
          per_payment: stored.envelope.scope.per_payment,
          window_amount: stored.envelope.scope.window_amount,
          window_seconds: stored.envelope.scope.window_seconds,
          expires_at: stored.envelope.expires_at,
        },
        window_spent: formatUsdc(spent),
        window_remaining: formatUsdc(remaining),
      },
      200,
      CACHE,
    );
  });

  return routes;
}
