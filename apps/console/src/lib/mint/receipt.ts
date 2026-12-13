/**
 * The receipt, and the refusal that has to be possible.
 *
 * A receipt is not a record that the mint row exists — the row always exists. It is the record that the endpoint
 * answered a live call with an x402 challenge. So this module calls the endpoint at read time and returns either the
 * challenge it saw or an explicit reason it could not see one. The page renders a receipt **only** from `ok: true`;
 * `no_challenge` is a complete answer, not a partial receipt with blanks.
 */
import { parseChallenge, type ChallengeFacts } from "./challenge";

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
  endpoint_slug: string;
  endpoint_url: string;
  listing_url: string;
  price_micro_usd: number;
  price_basis: string;
  pay_to: string;
  network: string;
  first_challenge_status: number | null;
  first_challenge_header: string | null;
  first_challenge_at: string | null;
}

export type ReceiptFailureReason = "unreachable" | "no_challenge" | "unreadable_challenge";

export type ReceiptOutcome =
  | {
      ok: true;
      /** The challenge from the call made while this page rendered. */
      live: ChallengeFacts;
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
    };

export interface ReceiptDeps {
  fetch: typeof fetch;
  timeoutMs?: number;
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

  if (response.status !== 402) {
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

  return { ok: true, live, first: storedFirstChallenge(row), checkedAt };
}
