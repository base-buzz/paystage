import { Hono } from "hono";
import type { MiddlewareHandler } from "hono";
import { PROBLEMS } from "../problem.js";
import { amountKindForScheme, buildReceipt } from "../receipt.js";
import {
  buildEvidenceBundle,
  evaluateWithChallengeIdempotency,
  normalizePaymentRequired,
  buildReviewPacket,
  type MandateEvaluationInput,
} from "@paystage/preflight";
import { BUNDLE_STORE_VAR, type BundleStore } from "../bundle-store.js";
import { MANDATE_SERIAL_VAR } from "../telemetry.js";
import type { MandateSource } from "./mandate.js";
import type { VouchguardPassSource } from "../vouchguard-pass-store.js";
import { parsePolicyCached } from "../policy-cache.js";
import { checkAddressRisk } from "../address-risk.js";
import { checkHostReputation, youngestSignal, YOUNG_DOMAIN_DAYS } from "../host-reputation.js";
import {
  listOutstandingAuths,
  evaluateOutstandingAuths,
  createRpcClient,
  resolveRpcUrl,
} from "@paystage/auth-watch";

/**
 * Parse the optional `mandate` field (#473).
 *
 * A mandate is an *additional* restriction: it can only narrow what the policy already allows, so a
 * malformed one fails closed (the evaluator names `mandate.malformed`) rather than falling back to the
 * looser policy. This function only rejects shapes that cannot be read at all; the rule-level validation
 * — including the revocation check — stays in the evaluator so the rule names cannot drift.
 *
 * The caller supplies the envelope and any revocation statements it has seen, exactly as the evaluator's
 * contract says: signatures are verified before this point (`@paystage/mandate`'s `verify`), because this
 * synchronous evaluator holds no keys. The hosted route does not invent a revocation from a claim; it
 * will only refuse a payment when the caller passes a statement naming that serial.
 */
function parseMandateInput(
  raw: unknown,
): { ok: true; value: MandateEvaluationInput | undefined } | { ok: false; detail: string } {
  if (raw === undefined) return { ok: true, value: undefined };
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, detail: "`mandate` must be an object, not a scalar or an array." };
  }
  const input = raw as Record<string, unknown>;
  if (input.mandate === null || typeof input.mandate !== "object" || Array.isArray(input.mandate)) {
    return { ok: false, detail: "`mandate.mandate` must be the signed mandate envelope object." };
  }
  if (input.history !== undefined && !Array.isArray(input.history)) {
    return { ok: false, detail: "`mandate.history` must be an array of settled payments." };
  }
  if (input.revocations !== undefined && !Array.isArray(input.revocations)) {
    return { ok: false, detail: "`mandate.revocations` must be an array of verified revocation statements." };
  }
  return {
    ok: true,
    value: {
      mandate: input.mandate as MandateEvaluationInput["mandate"],
      ...(input.history === undefined ? {} : { history: input.history as MandateEvaluationInput["history"] }),
      ...(input.revocations === undefined
        ? {}
        : { revocations: input.revocations as MandateEvaluationInput["revocations"] }),
    },
  };
}

type EvaluateRequest = {
  normalized: ReturnType<typeof normalizePaymentRequired>;
  policy: ReturnType<typeof parsePolicyCached>;
  agentId: string | undefined;
  mandate: MandateEvaluationInput | undefined;
  /** #1079: optional VouchGuard pass id the payment attempts to spend under. */
  vouchguardPass: unknown;
};

type EvaluateBodyResult =
  | { ok: true; value: EvaluateRequest }
  | { ok: false; problem: unknown };

/**
 * Parse and validate the JSON body shared by `/v1/evaluate_mcp_payment` and its paid alias.
 *
 * The same validation runs before the payment gate (#1525), because the route settles before
 * the handler executes; without it a malformed body would be charged before the 400 could be
 * returned. Keeping one function means the prepayment check and the handler cannot disagree.
 */
function parseEvaluateBody(body: unknown): EvaluateBodyResult {
  const b = body as {
    payment_required?: unknown;
    policy?: unknown;
    agent_id?: unknown;
    mandate?: unknown;
    /** #1079: the VouchGuard pass this payment attempts to spend under. Optional. */
    vouchguard_pass?: unknown;
  };
  if (!b || typeof b !== "object" || b.payment_required == null) {
    return { ok: false, problem: PROBLEMS.missingPaymentRequired() };
  }
  if (b.agent_id !== undefined && typeof b.agent_id !== "string") {
    return { ok: false, problem: PROBLEMS.agentIdType() };
  }
  const mandate = parseMandateInput(b.mandate);
  if (!mandate.ok) {
    return { ok: false, problem: PROBLEMS.invalidMandate(mandate.detail) };
  }
  try {
    const normalized = normalizePaymentRequired(b.payment_required as never);
    const policy = parsePolicyCached(b.policy);
    return {
      ok: true,
      value: {
        normalized,
        policy,
        agentId: typeof b.agent_id === "string" ? b.agent_id : undefined,
        mandate: mandate.value,
        vouchguardPass: b.vouchguard_pass,
      },
    };
  } catch (err) {
    return { ok: false, problem: PROBLEMS.evaluationFailed((err as Error).message) };
  }
}

/**
 * Validate a signed evaluate request before the upfront settlement runs (#1525). Unpaid
 * requests are left alone so the 402 challenge still comes before body validation, and a
 * request without a signature can still reach the free tier as before.
 */
export function evaluatePrevalidationMiddleware(): MiddlewareHandler {
  return async (c, next) => {
    if (c.req.method !== "POST") return next();
    if (c.req.path !== "/v1/evaluate_mcp_payment" && c.req.path !== "/v1/paid/evaluate_mcp_payment") {
      return next();
    }
    const hasPayment =
      c.req.header("payment-signature") ||
      c.req.header("PAYMENT-SIGNATURE") ||
      c.req.header("x-payment") ||
      c.req.header("X-PAYMENT");
    if (!hasPayment) return next();
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json(PROBLEMS.invalidJson(), 400);
    }
    const parsed = parseEvaluateBody(body);
    if (!parsed.ok) return c.json(parsed.problem, 400);
    return next();
  };
}

export function createEvaluateRoutes(
  options: { mandateSource?: MandateSource; vouchguardPassSource?: VouchguardPassSource } = {},
): Hono<{ Variables: { bundleStore: BundleStore | undefined; mandateSerial?: string | null } }> {
  const routes = new Hono<{ Variables: { bundleStore: BundleStore | undefined; mandateSerial?: string | null } }>();

/**
 * The serial a parsed mandate input names, or `null` (#1046).
 *
 * Only a mandate the route itself accepted reaches this helper, so an invalid envelope never stamps a
 * serial onto the decision. A blank serial is `null`: the column must not receive `""`.
 */
function mandateSerialOf(value: unknown): string | null {
  const mandate = (value as { mandate?: { serial?: unknown } } | undefined)?.mandate;
  const serial = mandate?.serial;
  return typeof serial === "string" && serial.trim() !== "" ? serial : null;
}

routes.post("/v1/evaluate_mcp_payment", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json(PROBLEMS.invalidJson(), 400);
  }
  const parsed = parseEvaluateBody(body);
  if (!parsed.ok) return c.json(parsed.problem, 400);
  const { normalized, policy, agentId, mandate, vouchguardPass } = parsed.value;
  /**
   * #1046: the decision row this request writes is about this mandate, not a nearby one.
   *
   * The logger and settlement middleware read this variable on the way out, so both rows carry the
   * serial the route actually parsed. No mandate leaves it unset, and the row records `null`.
   */
  const mandateSerial = mandateSerialOf(mandate);
  if (mandateSerial !== null) c.set(MANDATE_SERIAL_VAR, mandateSerial);
  try {
    // Without this the hosted API could not reach per-agent budgets at all: the policy
    // declares them, the packages enforce them, and the endpoint silently judged every
    // caller against the loosest rules in the file.
    // Capture the clock explicitly: a time-window verdict is only recomputable if the
    // bundle records the hour the evaluator saw.
    const evaluatedAt = new Date();
    /**
     * #444: the verdict carries the canonical challenge digest, and a host that owns a repeat store
     * can return the original verdict for a retry. This HTTP route deliberately passes **no** store
     * yet: its decision is not the evaluator's alone — the address-risk feed and seller-reputation
     * checks below can change it — so storing here would return the pre-network-check verdict on a
     * retry and silently skip those checks. The host that can safely own a store today is the MCP
     * tool (`@paystage/mcp`), whose handler is the evaluator plus nothing else. Until this route
     * stores the *final* decision, it says so with `repeat_check.reason = "challenge_store_absent"`
     * rather than pretending the check ran.
     */
    const decision = await evaluateWithChallengeIdempotency(normalized, policy, {
      now: evaluatedAt,
      ...(agentId === undefined ? {} : { agentId }),
      // #473: a revoked mandate must refuse the very next payment. The evaluator has supported this
      // since #412; the hosted route was the missing seam, so a caller could not exercise it here.
      ...(mandate === undefined ? {} : { mandate }),
    });

    /**
     * #473 — the server's own revocation record outranks the caller's claim.
     *
     * The evaluator can only refuse a revocation it is handed, and an offboarded agent is exactly the
     * caller with a reason not to hand one over. When a mandate is supplied, the hosted service checks
     * its own `mandates` row by serial and refuses if that row says `revoked`, whether or not the body
     * carried a statement. A store that cannot be read does not read as "clean": the verdict becomes
     * `review` rather than `pay`, because "we could not check" and "we checked, it is active" are
     * different answers. No store configured (a deployment without Supabase) skips the lookup.
     */
    if (mandate !== undefined && options.mandateSource !== undefined) {
      const serial = mandate.mandate.serial;
      if (typeof serial === "string" && serial.length > 0) {
        try {
          const stored = await options.mandateSource.get(serial);
          if (stored?.status === "revoked") {
            const detail = `hosted mandate record marks serial ${serial} revoked (checked ${evaluatedAt.toISOString()})`;
            decision.decision = "do_not_pay";
            decision.reasons = [`mandate.revoked: ${detail}`, ...decision.reasons];
            decision.steps.push({
              seq: decision.steps.length + 1,
              rule: "accept.mandate.revoked",
              scope: "accept",
              outcome: "fail",
              detail,
            });
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (decision.decision === "pay") {
            const detail = `mandate revocation state could not be read: ${message}`;
            decision.decision = "review";
            decision.reasons = [detail, ...decision.reasons];
            decision.steps.push({
              seq: decision.steps.length + 1,
              rule: "accept.mandate.revocation_unreadable",
              scope: "accept",
              outcome: "fail",
              detail,
            });
          }
        }
      }
    }

    /**
     * #1079 — the issuer's pass record, when the caller names one.
     *
     * A VouchGuard pass is not a signed mandate, so the evaluator cannot verify it offline. It can read
     * the issuer's own `vouchguard_passes` row: a revoked pass refuses the **next** payment, and the
     * reason names the revocation and when it happened. An unreadable store is `review`, never `pay`:
     * "could not check" and "checked, it is active" must not produce the same verdict.
     *
     * The check runs even when no mandate is supplied, because the pass is the authority the caller is
     * spending under. No source configured (a deployment without the VouchGuard bindings) skips it.
     */
    const passId = typeof vouchguardPass === "string" && /^[0-9a-fA-F-]{36}$/.test(vouchguardPass)
      ? vouchguardPass
      : null;
    if (passId !== null && options.vouchguardPassSource !== undefined) {
      try {
        const pass = await options.vouchguardPassSource.get(passId);
        if (pass === null) {
          if (decision.decision === "pay") {
            const detail = `vouchguard.pass.unknown: no VouchGuard pass with id ${passId}`;
            decision.decision = "review";
            decision.reasons = [detail, ...decision.reasons];
            decision.steps.push({
              seq: decision.steps.length + 1,
              rule: "accept.vouchguard_pass.unknown",
              scope: "accept",
              outcome: "fail",
              detail,
            });
          }
        } else if (pass.revokedAt !== null) {
          const detail = `vouchguard pass ${pass.id} was revoked at ${pass.revokedAt}`;
          decision.decision = "do_not_pay";
          decision.reasons = [`vouchguard.pass.revoked: ${detail}`, ...decision.reasons];
          decision.steps.push({
            seq: decision.steps.length + 1,
            rule: "accept.vouchguard_pass.revoked",
            scope: "accept",
            outcome: "fail",
            detail,
          });
        } else if (pass.expiresAt !== null && Number.isFinite(Date.parse(pass.expiresAt)) && Date.parse(pass.expiresAt) <= evaluatedAt.getTime()) {
          const detail = `vouchguard pass ${pass.id} expired at ${pass.expiresAt}`;
          decision.decision = "do_not_pay";
          decision.reasons = [`vouchguard.pass.expired: ${detail}`, ...decision.reasons];
          decision.steps.push({
            seq: decision.steps.length + 1,
            rule: "accept.vouchguard_pass.expired",
            scope: "accept",
            outcome: "fail",
            detail,
          });
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (decision.decision === "pay") {
          const detail = `vouchguard pass state could not be read: ${message}`;
          decision.decision = "review";
          decision.reasons = [detail, ...decision.reasons];
          decision.steps.push({
            seq: decision.steps.length + 1,
            rule: "accept.vouchguard_pass.unreadable",
            scope: "accept",
            outcome: "fail",
            detail,
          });
        }
      }
    }

    /**
     * A second source, consulted only when the answer is `pay`.
     *
     * The order matters: our own lists and the caller's policy decide first, and the feed only gets a vote on a payment that
     * would otherwise go through. A flag turns the verdict into `do_not_pay` naming the source; an *outage* turns it into
     * `review`, because "we could not check" and "we checked and it is clean" must never produce the same answer.
     */
    const payee = (normalized.accepts?.[0] as { payTo?: string } | undefined)?.payTo;
    if (decision.decision === "pay" && typeof payee === "string" && /^0x[a-fA-F0-9]{40}$/.test(payee)) {
      const risk = await checkAddressRisk(payee, {
        chainId: String((normalized.accepts?.[0] as { network?: string } | undefined)?.network ?? "").includes("84532")
          ? "84532"
          : "8453",
      });
      /**
       * Reputation is the *other* half of the same question (#164): the payee registry speaks only about hosts we have probed, and
       * for every other host the honest answer is silence. A domain registered last month has no history to lose, which is the
       * shape of a clone — so it turns `pay` into `review`, and it never turns anything into a refusal.
       */
      const resourceUrl = (normalized.resource as { url?: string } | undefined)?.url;
      if (resourceUrl) {
        try {
          const host = new URL(resourceUrl).host;
          const reputation = await checkHostReputation(host);
          /**
           * The observation is returned whether or not it changes the verdict.
           *
           * A check that only speaks when it fires is indistinguishable from a check that never ran — the first live test of this
           * returned `pay` and there was no way to tell whether the domain was old or the lookup had failed. Publishing the fact
           * makes the difference visible to the caller and to us.
           */
          (decision as unknown as Record<string, unknown>).seller_reputation = {
            host: reputation.host,
            registered_at: reputation.registered_at,
            domain_age_days: reputation.domain_age_days,
            first_certificate_at: reputation.first_certificate_at,
            ...(reputation.error ? { error: reputation.error } : {}),
          };
          const youngest = youngestSignal(reputation);
          if (youngest && youngest.days < YOUNG_DOMAIN_DAYS) {
            decision.decision = "review";
            decision.reasons = [
              `seller host ${reputation.host}: ${youngest.source === "domain" ? "domain" : "first certificate"} is ${youngest.days} days old — a host with no history has none to lose`,
              ...(decision.reasons ?? []),
            ];
          }
        } catch {
          // A malformed resource URL is not a reputation finding; fall through with the verdict we already had.
        }
      }

      if (risk.flagged.length > 0) {
        decision.decision = "do_not_pay";
        decision.reasons = [
          `payee flagged by the address-risk feed (gopluslabs): ${risk.flagged.join(", ")}`,
          ...(decision.reasons ?? []),
        ];
      } else if (risk.error) {
        decision.decision = "review";
        decision.reasons = [
          `address-risk check could not complete (gopluslabs): ${risk.error}`,
          ...(decision.reasons ?? []),
        ];
      }
    }
    // A review that the hosted-only network checks produced is still a review,
    // and still owes the human the same case. The evaluator's own verdict was
    // `pay`, so it could not build this packet; build it from the same helper so
    // the shape and the rule string cannot drift from the local one.
    if (decision.decision === "review" && decision.packet === undefined && decision.selectedAccept) {
      decision.packet = buildReviewPacket(
        policy,
        decision.selectedAccept,
        normalized.resource,
        decision.reasons[0] ?? "review",
        {
          networkChecks: true,
          allRulesRan: true,
          checked: ["seller reputation and address-risk feed: checked by the hosted API"],
        },
      );
    }
    // Additive: the receipt binds the verdict to these exact inputs. It never
    // changes the decision, and degrades to signed:false when no key is set.
    // Bind the receipt to the payment it is about, so a verifier holding both can tell whether the decision
    // refers to *this* payment rather than merely to a request that hashed the same.
    const chosen = normalized.accepts?.[0] as
      | {
          scheme?: string;
          network?: string;
          asset?: string;
          amount?: string;
          maxAmountRequired?: string;
          payTo?: string;
          extra?: Record<string, unknown>;
        }
      | undefined;
    const chosenExtra = chosen?.extra ?? {};
    const chosenChannel =
      typeof chosenExtra.channel === "string"
        ? chosenExtra.channel
        : typeof chosenExtra.channelContract === "string"
          ? chosenExtra.channelContract
          : typeof chosenExtra.channelId === "string"
            ? chosenExtra.channelId
            : undefined;
    const chosenDeposit =
      typeof chosenExtra.minDeposit === "string"
        ? chosenExtra.minDeposit
        : typeof chosenExtra.depositAmount === "string"
          ? chosenExtra.depositAmount
          : undefined;
    // #1026: label the amount so "authorised up to X" (upto) cannot be read as "charged X" (exact).
    const amountKind = amountKindForScheme(chosen?.scheme);
    const receipt = await buildReceipt({
      decision,
      request: normalized,
      policy,
      ...(chosen
        ? {
            payment: {
              scheme: chosen.scheme ?? "exact",
              network: chosen.network ?? "",
              asset: chosen.asset ?? "",
              amount: chosen.amount ?? chosen.maxAmountRequired ?? "",
              ...(amountKind === undefined ? {} : { amount_kind: amountKind }),
              payee: chosen.payTo ?? "",
              ...(chosen.scheme === "batch-settlement"
                ? {
                    settlement: "voucher" as const,
                    ...(chosenChannel === undefined ? {} : { channel: chosenChannel }),
                    ...(chosenDeposit === undefined ? {} : { minimum_deposit: chosenDeposit }),
                  }
                : {}),
            },
          }
        : {}),
      signingKeyPkcs8B64: (c.env as { RECEIPT_SIGNING_KEY_PKCS8?: string } | undefined)?.RECEIPT_SIGNING_KEY_PKCS8,
      // Keep the lifecycle statements on the same key id as the receipt they name.
      keyId: (c.env as { RECEIPT_SIGNING_KEY_ID?: string } | undefined)?.RECEIPT_SIGNING_KEY_ID,
      // Which build produced this verdict. Unset means the receipt says "unknown" rather
      // than advertising a placeholder version as provenance.
      serviceVersion: (c.env as { PAYSTAGE_SERVICE_VERSION?: string } | undefined)?.PAYSTAGE_SERVICE_VERSION,
    });
    /**
     * The record of this decision, built from the evaluator's own transcript. Storage is
     * best-effort: a verdict must never be withheld because accounting failed, but the
     * response says `bundle_stored: false` rather than letting the caller assume a GET
     * will find it.
     */
    let bundleId: string | undefined;
    let bundleStored = false;
    let bundleError: string | undefined;
    try {
      const bundle = await buildEvidenceBundle(
        {
          payment_required: normalized,
          policy,
          options: {
            now: evaluatedAt,
            ...(agentId === undefined ? {} : { agent_id: agentId }),
          },
          receipt,
        },
        decision,
      );
      bundleId = bundle.bundle_id;
      const store = c.get(BUNDLE_STORE_VAR);
      if (store !== undefined) {
        try {
          await store.put({
            id: bundle.bundle_id,
            decision: decision.decision,
            events: bundle.events_jsonl,
            proof: bundle.proof,
            receipt: bundle.receipt ?? null,
            summary: bundle.summary_md,
          });
          bundleStored = true;
        } catch (storageError) {
          bundleError = storageError instanceof Error ? storageError.message : String(storageError);
          console.log(
            JSON.stringify({
              level: "error",
              msg: "evidence_bundle_write_failed",
              error: bundleError,
            }),
          );
        }
      }
    } catch (bundleBuildError) {
      bundleError = bundleBuildError instanceof Error ? bundleBuildError.message : String(bundleBuildError);
      console.log(
        JSON.stringify({
          level: "error",
          msg: "evidence_bundle_build_failed",
          error: bundleError,
        }),
      );
    }

    return c.json({
      ...decision,
      /**
       * #473: the machine-readable rule names, alongside the prose `reasons`.
       *
       * This route has always returned `reasons` and `steps`, but never a `reason_codes` field — so the
       * request logger's `parseDecisionFromResponse` stored an empty array for every refusal it saw, and
       * the refusals page and the decisions export could only say `not recorded`. The codes here are not
       * a new judgement: they are the rules the transcript already marked `fail`, in the order they ran.
       * That makes the next refusal audit-able without changing any verdict.
       */
      reason_codes: decision.steps.filter((step) => step.outcome === "fail").map((step) => step.rule),
      receipt,
      ...(bundleId !== undefined ? { bundle_id: bundleId } : {}),
      bundle_stored: bundleStored,
      ...(bundleError !== undefined ? { bundle_error: bundleError } : {}),
    });
  } catch (err) {
    return c.json(
      PROBLEMS.evaluationFailed((err as Error).message),
      400,
    );
  }
});

/**
 * The paid-only alias (#150) is the same evaluation, reachable at a path the free tier never answers.
 *
 * Implemented as a forward to the canonical path rather than a second copy of the handler: two copies of a payment evaluator
 * drift, and the drift would be invisible until a caller got a different verdict from the alias.
 */
routes.post("/v1/paid/evaluate_mcp_payment", async (c) => {
  /**
   * The forward creates a fresh request, so the canonical handler's context variable would not reach
   * this route's context. Read the body from a clone (the forward still gets the untouched stream) and
   * set the same variable here, so an alias call is attributed exactly like a canonical one.
   */
  try {
    const body = (await c.req.raw.clone().json()) as { mandate?: unknown } | null;
    const serial = mandateSerialOf(body?.mandate);
    if (serial !== null) c.set(MANDATE_SERIAL_VAR, serial);
  } catch {
    // An unreadable body has no mandate to record; the forwarded handler returns the 400.
  }
  const url = new URL(c.req.url);
  url.pathname = "/v1/evaluate_mcp_payment";
  /**
   * Forward the cached body text rather than `c.req.raw`: the prepayment validation has already
   * read the body through Hono's cache, and reusing the consumed stream would forward an empty
   * request to the canonical handler.
   */
  const text = await c.req.text();
  return routes.fetch(
    new Request(url.toString(), {
      method: "POST",
      headers: c.req.raw.headers,
      body: text,
    }),
  );
});

routes.post("/v1/evaluate_outstanding_auths", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json(PROBLEMS.invalidJson(), 400);
  }
  const b = body as {
    wallet?: unknown;
    network?: unknown;
    tokens?: unknown;
    spenders?: unknown;
    policy?: unknown;
    eip3009_nonces?: unknown;
    rpc_url?: unknown;
  };
  if (!b || typeof b !== "object" || typeof b.wallet !== "string") {
    return c.json(PROBLEMS.missingWallet(), 400);
  }
  try {
    const policy = parsePolicyCached(b.policy);
    const network =
      typeof b.network === "string" ? b.network : "eip155:84532";
    const rpc = createRpcClient(
      typeof b.rpc_url === "string" ? b.rpc_url : resolveRpcUrl(network),
    );
    const tokens = Array.isArray(b.tokens)
      ? (b.tokens as string[])
      : policy.allowed_assets
          .filter((a) => a.network === network)
          .map((a) => a.address);
    const spenders = Array.isArray(b.spenders)
      ? (b.spenders as string[])
      : (policy.allowed_spenders ?? policy.allowed_pay_to);
    const eip3009Nonces = Array.isArray(b.eip3009_nonces)
      ? (b.eip3009_nonces as string[])
      : undefined;
    const listed = await listOutstandingAuths({
      wallet: b.wallet,
      network,
      tokens,
      spenders,
      rpc,
      eip3009Nonces,
    });
    const evaluated = evaluateOutstandingAuths(listed, policy);
    return c.json({ listed, evaluated });
  } catch (err) {
    return c.json(
      PROBLEMS.evaluationFailed((err as Error).message),
      400,
    );
  }
});

  return routes;
}
