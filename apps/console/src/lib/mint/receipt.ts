/**
 * The receipt, and the refusal that has to be possible.
 *
 * A receipt is not a record that the mint row exists — the row always exists. It is the record that the endpoint
 * answered a live call with an x402 challenge. So this module calls the endpoint at read time and returns either the
 * challenge it saw or an explicit reason it could not see one. The page renders a receipt **only** from `ok: true`;
 * `no_challenge` is a complete answer, not a partial receipt with blanks.
 */
import { parseChallenge, type ChallengeFacts } from "./challenge";
import type { PrivateRail } from "../hosted-endpoints";
import type { MintKind } from "./kind";
import {
  composeSuspensionNotice,
  isActiveTakedown,
  publicSuspension,
  suspensionFromResponseBody,
  type PublicSuspension,
  type TakedownRecord,
} from "./takedown";

/** The row persisted by `POST /api/mint`, as the receipt page reads it. */
export interface MintRequestRow {
  id: string;
  created_at: string;
  source_url: string;
  final_url: string;
  status_code: number;
  content_type: string | null;
  title: string | null;
  bytes: number;
  /** Recorded at mint (#1258): the accepting wallet, terms version/hash and acceptance time. Null on legacy rows. */
  wallet_address?: string | null;
  terms_hash?: string | null;
  terms_version?: string | null;
  terms_accepted_at?: string | null;
  endpoint_slug: string;
  endpoint_url: string;
  listing_url: string;
  price_micro_usd: number;
  price_basis: string;
  /** `current` or `history` when the seller marked the dataset; null for rows minted before the mark existed. */
  data_kind?: MintKind | null;
  pay_to: string;
  /** Whether `pay_to` was supplied by the seller or came from the deployment default (#1295). */
  pay_to_source?: "seller" | "default" | null;
  /** The private rail selected at mint (#1287): `blind-pack`; null/absent means the standard x402 rail. */
  private_rail?: PrivateRail | null;
  network: string;
  first_challenge_status: number | null;
  first_challenge_header: string | null;
  first_challenge_at: string | null;
}

export type ReceiptFailureReason =
  | "unreachable"
  | "no_challenge"
  | "unreadable_challenge"
  | "suspended"
  | "suspension_unreadable";

/** The takedown lookup as the receipt page sees it. Omitted in tests that exercise the wire path only. */
export type TakedownLookup =
  | { ok: true; takedown: TakedownRecord | null }
  | { ok: false; reason: "not_configured" | "unreadable" };

export type ReceiptOutcome =
  | {
      ok: true;
      /** The challenge this page is prepared to print (over the wire, or rebuilt from the live registry). */
      live: ChallengeFacts;
      /**
       * How the challenge was obtained. `http` is a real call to the public endpoint URL. `registry` is the
       * same-worker fallback: the page read the endpoint's row and rebuilt the challenge with the endpoint's own
       * code, because Cloudflare answers 522/523 for a Worker fetching its own public hostname.
       */
      via: "http" | "registry";
      /** The challenge captured when the endpoint was minted, when one was stored. */
      first: ChallengeFacts | null;
      checkedAt: string;
    }
  | {
      ok: false;
      reason: ReceiptFailureReason;
      detail: string;
      status: number | null;
      checkedAt: string;
      /** Present when the endpoint is suspended (#1243): the public projection shown to the seller. */
      suspension?: PublicSuspension;
    };

export interface ReceiptDeps {
  fetch: typeof fetch;
  timeoutMs?: number;
  /**
   * Rebuild the challenge from the endpoint's registry row when the HTTP call cannot cross the edge. The receipt
   * page supplies this in production; tests omit it when they are exercising the wire path only.
   */
  rebuild?: (row: MintRequestRow) => Promise<ChallengeFacts | null>;
  /**
   * The active takedown lookup for this endpoint (#1243). Supplied by the receipt page; omitted in tests that
   * exercise the wire path only. A suspension stops the live check and the registry rebuild alike, and an unreadable
   * register refuses the receipt rather than risking a challenge for a suspended endpoint.
   */
  takedown?: TakedownLookup;
}

/** Cloudflare's own connection failures for a same-worker subrequest (522/523/530) and origin timeouts (524). */
const SELF_FETCH_FAILURES = new Set([520, 521, 522, 523, 524, 530]);

async function rebuiltChallenge(row: MintRequestRow, deps: ReceiptDeps): Promise<ChallengeFacts | null> {
  if (!deps.rebuild) return null;
  try {
    const rebuilt = await deps.rebuild(row);
    return rebuilt?.challenged ? rebuilt : null;
  } catch {
    return null;
  }
}

const RECEIPT_TIMEOUT_MS = 5_000;

/** Rebuild the stored first challenge from the header the mint saved. There is no body to re-read. */
function storedFirstChallenge(row: MintRequestRow): ChallengeFacts | null {
  if (!row.first_challenge_header || row.first_challenge_at === null) return null;
  const headers = new Headers({ "payment-required": row.first_challenge_header });
  const parsed = parseChallenge(row.first_challenge_status ?? 402, headers, "", row.first_challenge_at);
  return parsed.challenged ? parsed : null;
}

/**
 * Call the endpoint once and decide whether a receipt exists.
 *
 * Redirects are not followed: a challenge fetched through a redirect is a challenge from a different URL. A 402 with
 * no readable terms is `unreadable_challenge`, never a receipt with empty fields.
 */
export async function evaluateReceipt(row: MintRequestRow, deps: ReceiptDeps): Promise<ReceiptOutcome> {
  const checkedAt = new Date().toISOString();

  if (deps.takedown) {
    if (!deps.takedown.ok) {
      return {
        ok: false,
        reason: "suspension_unreadable",
        detail:
          "the takedown register could not be read, so this page cannot say whether the endpoint is suspended — no receipt is issued",
        status: null,
        checkedAt,
      };
    }
    if (deps.takedown.takedown && isActiveTakedown(deps.takedown.takedown)) {
      const takedown = deps.takedown.takedown;
      return {
        ok: false,
        reason: "suspended",
        detail: composeSuspensionNotice(takedown),
        status: 451,
        checkedAt,
        suspension: publicSuspension(takedown),
      };
    }
  }

  let response: Response;
  try {
    response = await deps.fetch(row.endpoint_url, {
      method: "GET",
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(deps.timeoutMs ?? RECEIPT_TIMEOUT_MS),
      headers: { accept: "application/json, */*" },
    });
  } catch {
    const rebuilt = await rebuiltChallenge(row, deps);
    if (rebuilt) return { ok: true, live: rebuilt, via: "registry", first: storedFirstChallenge(row), checkedAt };
    return {
      ok: false,
      reason: "unreachable",
      detail: "the endpoint did not answer, so there is no challenge to print",
      status: null,
      checkedAt,
    };
  }

  let body = "";
  try {
    body = (await response.text()).slice(0, 16_384);
  } catch {
    body = "";
  }
  const live = parseChallenge(response.status, response.headers, body, checkedAt);

  if (response.status === 451) {
    let suspended: ReturnType<typeof suspensionFromResponseBody> = null;
    try {
      suspended = suspensionFromResponseBody(JSON.parse(body), checkedAt);
    } catch {
      suspended = null;
    }
    if (suspended) {
      const { detail, ...projection } = suspended;
      return {
        ok: false,
        reason: "suspended",
        detail,
        status: 451,
        checkedAt,
        suspension: projection,
      };
    }
  }

  if (response.status !== 402) {
    /**
     * A Cloudflare connection failure is not the endpoint's answer: the Worker cannot fetch its own public host,
     * and 522 is the edge saying so. Rebuild from the registry only for those; a 200/404 from the endpoint is the
     * endpoint's real answer and must still print no receipt.
     */
    if (SELF_FETCH_FAILURES.has(response.status)) {
      const rebuilt = await rebuiltChallenge(row, deps);
      if (rebuilt) return { ok: true, live: rebuilt, via: "registry", first: storedFirstChallenge(row), checkedAt };
    }
    return {
      ok: false,
      reason: "no_challenge",
      detail: `the endpoint answered ${response.status}, not 402 — no receipt is issued`,
      status: response.status,
      checkedAt,
    };
  }
  if (!live.challenged) {
    return {
      ok: false,
      reason: "unreadable_challenge",
      detail: "the endpoint answered 402 but carried no readable payment terms — no receipt is issued",
      status: response.status,
      checkedAt,
    };
  }

  return { ok: true, live, via: "http", first: storedFirstChallenge(row), checkedAt };
}
