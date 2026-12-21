/**
 * The write half of `/m/:serial` (#436): **replacement**, not edit.
 *
 * A mandate is signed, so its terms cannot be changed in place — the signature covers the scope, the
 * expiry and the identities, and an edited envelope verifies as `tampered`. "Change the limit / the
 * payees / the expiry" is therefore a **mint with replacement**: the issuer signs a new envelope with
 * the changed terms, records it through the existing `POST /v1/mandate`, and the mint's new serial
 * supersedes the old one.
 *
 * This module is the one place that names the mint request, so the page and a test cannot drift:
 *
 *  1. **The route is the existing mint route.** No edit route is added; a replacement is an ordinary
 *     mint whose envelope happens to carry different terms.
 *  2. **The old serial is never revoked by the replacement.** Revocation is a separate signed statement
 *     sent to `POST /v1/mandate/:serial/revoke`, gated by a service token and destructive. Replacing and
 *     revoking are two acts, and the page says so.
 *  3. **The page cannot perform the mint, and this module says exactly why.** `POST /v1/mandate` needs a
 *     signed envelope (`envelope.signature`, made with the issuer's signing key) and
 *     `Authorization: Bearer <MANDATE_MINT_TOKEN>`. A public page holds neither, and the public read
 *     omits `agent`, `kid` and `scope.allowed_payees`, so it cannot even assemble the envelope. The
 *     blocker is recorded in `docs/BLOCKED.md`; `mintReplacement` below is the client the issuer backend runs,
 *     with the no-store fetch and the body shape the route documents.
 *
 * The page imports the blocker text from here rather than restating it, so "why can this not mint?" has
 * one answer in the tree.
 */

import { DEFAULT_MANDATE_API } from "./mandate";

/**
 * Only the mint route. A replacement is a mint, not a new endpoint: the route reads `{ envelope,
 * revocations?, org_unit? }` and answers `{ serial, verification_url }`.
 */
export const MINT_PATH = "/v1/mandate";

/** The mint's base URL, with the same default and trailing-slash rule as the read side. */
export function mintUrl(apiBase: string = DEFAULT_MANDATE_API): string {
  return `${apiBase.replace(/\/+$/, "")}${MINT_PATH}`;
}

/** The signed envelope the mint route verifies. Only the fields this client carries, not a second schema. */
export interface ReplacementEnvelope {
  v: number;
  serial: string;
  principal: string;
  agent: string;
  scope: {
    per_payment: string;
    window_amount: string;
    window_seconds: number;
    allowed_payees?: string[];
  };
  issued_at: string;
  expires_at: string;
  revocable: boolean;
  kid: string;
  signature: string;
}

/** The mint route's answer, as documented in `apps/hosted/src/routes/mandate-mint.ts`. */
export interface MintedReplacement {
  ok: true;
  serial: string;
  verificationUrl: string;
}

/** A refusal keeps its status and problem code: a caller acts on those, not on a sentence. */
export interface ReplacementRefusal {
  ok: false;
  status: number;
  code: string | null;
}

export type ReplacementResult = MintedReplacement | ReplacementRefusal;

/**
 * Exactly what the page cannot supply, named field by field.
 *
 * This is the record of the blocker (#436 step 4), not a shopping list: each entry is a value that
 * lives with the issuer or the hosted Worker and never with a public page. `mintReplacement` needs all
 * of them, which is why the page hands the replacement off instead of pretending to offer it.
 */
export const REPLACEMENT_BLOCKER = {
  /** Required on the request, checked before the body is parsed. Unset refuses every mint with 503. */
  serviceToken: "Authorization: Bearer <MANDATE_MINT_TOKEN>",
  /** Required inside the body's envelope: an ES256 signature over the new terms. */
  signedEnvelope: "envelope.signature",
  /** The key that produces that signature; a hosted Worker binding, never a page value. */
  signingKeyBinding: "RECEIPT_SIGNING_KEY_PKCS8",
  /** The fields the public read projection omits, so the page cannot rebuild the envelope's unchanged half. */
  omittedByPublicRead: ["agent", "kid", "scope.allowed_payees"],
  /** No field in the mandate object, the mint body, or the public read records the old serial. */
  supersessionField: "superseded_by",
} as const;

/** The one-sentence version the page renders. Kept beside the structured record so they cannot drift. */
export const REPLACEMENT_PAGE_LIMIT =
  "POST /v1/mandate needs a signed envelope (envelope.signature) and the service token MANDATE_MINT_TOKEN. This page is a public record: it holds neither the issuer's signing key nor the service token, and the read it renders omits the agent, the key id and the payee list. The issuer backend that holds them performs the replacement.";

/**
 * What "superseded by" means, in the only place it can honestly live today.
 *
 * The new serial comes back from the mint; nothing in the mandate object or the public read records the
 * old serial, so the issuer records the pair (`superseded_by`) and the page can only state the rule.
 */
export function supersessionText(oldSerial: string, newSerial: string): string {
  return `${newSerial} supersedes ${oldSerial}. ${oldSerial} is not edited and is not revoked by the mint; revoking it stays a separate, service-token-gated statement.`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Mint one replacement through the existing route.
 *
 * The body is `{ envelope }` and nothing else: the route ignores a body-level `serial` on purpose (the
 * signed envelope names the capability), so sending one would be a claim the route drops. `revocations`
 * is omitted rather than sent empty — an absent list and an empty list mean the same thing there.
 *
 * `cache: "no-store"` matches the read side: a mint is a write, and a cached refusal is worse than no
 * answer. Callers are the issuer backend (token + signing key), never a browser page.
 */
export async function mintReplacement(options: {
  token: string;
  envelope: ReplacementEnvelope;
  apiBase?: string;
  fetchImpl?: typeof fetch;
}): Promise<ReplacementResult> {
  const doFetch = options.fetchImpl ?? fetch;

  let response: Response;
  try {
    response = await doFetch(mintUrl(options.apiBase), {
      method: "POST",
      cache: "no-store",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        authorization: `Bearer ${options.token}`,
      },
      body: JSON.stringify({ envelope: options.envelope }),
    });
  } catch {
    return { ok: false, status: 0, code: null };
  }

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    // A non-JSON answer carries no problem code; the status is still the actionable part.
  }

  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      code: isRecord(body) && typeof body.code === "string" ? body.code : null,
    };
  }

  if (!isRecord(body) || typeof body.serial !== "string" || typeof body.verification_url !== "string") {
    return { ok: false, status: response.status, code: null };
  }

  return { ok: true, serial: body.serial, verificationUrl: body.verification_url };
}
