/**
 * Headless resolution — the same three outcomes a person can tap, usable from a Node agent or a
 * serverless handler with no DOM.
 *
 * `approve` proceeds once without a mandate; `deny` stops and tells the agent; `approve-for-period`
 * issues (or obtains) a **real signed mandate** against the ask's cap, period, expiry and payee.
 * There is no fourth outcome and no silent success: if a period approval cannot obtain a mandate, it
 * throws rather than returning something that looks approved.
 */
import {
  AskError,
  parseAsk,
  type Ask,
  type AskDecision,
  type AskInput,
  type AskResolution,
  type MandateIssuanceOptions,
  type Period,
} from "./types.js";
import {
  issueMandateForAsk,
  verifyMandateForAsk,
  type JwkLike,
  type Mandate,
  type Revocation,
} from "./mandate.js";

export interface ResolveAskOptions {
  /** Where to POST the decision. Defaults to `ask.decisionEndpoint`, then `ask.issuer.mandateEndpoint`. */
  decisionEndpoint?: string;
  fetchImpl?: typeof fetch;
  now?: Date;
  /** Optional denial reason passed to the endpoint and returned in the resolution. */
  reason?: string;
  /** Local mandate issuance: principal and agent are required when signing in-process. */
  principal?: string;
  agent?: string;
  signingKeyPkcs8B64?: string;
  privateKey?: CryptoKey;
  kid?: string;
  serial?: string;
  revocable?: boolean;
  /** When supplied, a mandate returned by an endpoint is verified against this key set before use. */
  keys?: readonly JwkLike[];
  revocations?: readonly Revocation[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function looksLikeMandate(value: unknown): value is Mandate {
  return (
    isRecord(value) &&
    typeof value.serial === "string" &&
    typeof value.signature === "string" &&
    typeof value.principal === "string" &&
    typeof value.agent === "string" &&
    isRecord(value.scope)
  );
}

function endpointOf(ask: Ask, options: ResolveAskOptions): string | null {
  return options.decisionEndpoint ?? ask.decisionEndpoint ?? ask.issuer.mandateEndpoint ?? null;
}

async function postDecision(
  endpoint: string,
  payload: Record<string, unknown>,
  fetchImpl: typeof fetch | undefined,
): Promise<unknown> {
  const doFetch = fetchImpl ?? globalThis.fetch;
  let response: Response;
  try {
    response = await doFetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      credentials: "omit",
      cache: "no-store",
      body: JSON.stringify(payload),
    });
  } catch {
    throw new AskError("endpoint-unreachable", "the decision endpoint could not be reached — nothing was approved");
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    if (response.ok) {
      throw new AskError("endpoint-not-json", "the decision endpoint answered with something that is not JSON — nothing was approved");
    }
  }
  if (!response.ok) {
    const detail =
      isRecord(body) && typeof body.error === "string"
        ? `: ${body.error}`
        : isRecord(body) && typeof body.reason === "string"
          ? `: ${body.reason}`
          : "";
    throw new AskError("endpoint-refused", `the decision endpoint answered ${response.status}${detail} — nothing was approved`);
  }
  return body;
}

/**
 * Resolve one ask headlessly.
 *
 * - `approve`: returns `{ decision: "approve", askId }`, POSTing to the configured endpoint when one exists.
 * - `deny`: returns `{ decision: "deny", askId, reason? }`, POSTing to the configured endpoint when one exists.
 * - `approve-for-period`: issues a signed mandate locally when a signing key is supplied, or POSTs
 *   the grant to the issuer endpoint and requires a signed mandate back. A period approval without a
 *   mandate is an error, not a silent pass.
 */
export async function resolveAsk(
  askLike: Ask | AskInput,
  decision: AskDecision,
  options: ResolveAskOptions = {},
): Promise<AskResolution> {
  if (decision !== "approve" && decision !== "deny" && decision !== "approve-for-period") {
    throw new AskError("invalid-decision", `decision must be approve, deny or approve-for-period (got ${JSON.stringify(decision)})`);
  }
  const now = options.now ?? new Date();
  const ask = parseAsk(askLike, { now });
  const at = now.toISOString();
  const recordingEndpoint = options.decisionEndpoint ?? ask.decisionEndpoint ?? null;
  const endpoint = endpointOf(ask, options);

  if (decision === "approve-for-period") {
    if (Date.parse(ask.grant.expiresAt) <= now.getTime()) {
      throw new AskError("grant-expired", `the grant expired at ${ask.grant.expiresAt}; refusing to approve an expired period`);
    }
    const canSign = options.privateKey !== undefined || (options.signingKeyPkcs8B64 ?? "") !== "";
    if (canSign) {
      if (!options.principal || !options.agent) {
        throw new AskError(
          "identity-required",
          "issuing a mandate locally needs both principal and agent: the person granting and the agent receiving it",
        );
      }
      const signingOptions: MandateIssuanceOptions = {
        principal: options.principal,
        agent: options.agent,
        signingKeyPkcs8B64: options.signingKeyPkcs8B64,
        privateKey: options.privateKey,
        kid: options.kid,
        serial: options.serial,
        now,
        revocable: options.revocable,
      };
      const mandate = await issueMandateForAsk(ask, signingOptions);
      if (recordingEndpoint) {
        const endpointResponse = await postDecision(
          recordingEndpoint,
          { askId: ask.askId, decision, grant: ask.grant, mandate, ask },
          options.fetchImpl,
        );
        return { decision, askId: ask.askId, grant: ask.grant, mandate, endpointResponse, at };
      }
      return { decision, askId: ask.askId, grant: ask.grant, mandate, at };
    }
    if (endpoint) {
      const endpointResponse = await postDecision(
        endpoint,
        { askId: ask.askId, decision, grant: ask.grant, ask },
        options.fetchImpl,
      );
      const candidate = isRecord(endpointResponse)
        ? endpointResponse.mandate !== undefined
          ? endpointResponse.mandate
          : endpointResponse
        : null;
      if (!looksLikeMandate(candidate)) {
        throw new AskError(
          "mandate-missing",
          "the issuer endpoint did not return a signed mandate — nothing was approved",
        );
      }
      const mandate = candidate;
      if (options.keys && options.keys.length > 0) {
        const verified = await verifyMandateForAsk(mandate, ask, {
          keys: options.keys,
          revocations: options.revocations,
          now,
        });
        if (!verified.ok) {
          throw new AskError("mandate-invalid", `the issuer returned a mandate that failed verification (${verified.status}): ${verified.reason}`);
        }
      }
      return { decision, askId: ask.askId, grant: ask.grant, mandate, endpointResponse, at };
    }
    throw new AskError(
      "mandate-issuer-required",
      "approve-for-period needs a signing key or a mandate endpoint; no mandate was issued, so the period is not approved",
    );
  }

  if (endpoint) {
    const endpointResponse = await postDecision(
      endpoint,
      {
        askId: ask.askId,
        decision,
        ask,
        ...(decision === "deny" && options.reason ? { reason: options.reason } : {}),
      },
      options.fetchImpl,
    );
    return {
      decision,
      askId: ask.askId,
      ...(decision === "deny" && options.reason ? { reason: options.reason } : {}),
      endpointResponse,
      at,
    };
  }
  return {
    decision,
    askId: ask.askId,
    ...(decision === "deny" && options.reason ? { reason: options.reason } : {}),
    at,
  };
}

/** Convenience: a period approval that signs locally with the supplied key and returns the mandate. */
export async function approveForPeriod(
  askLike: Ask | AskInput,
  options: ResolveAskOptions & { principal: string; agent: string } ,
): Promise<AskResolution> {
  return resolveAsk(askLike, "approve-for-period", options);
}

export type { Period };
