/**
 * The one-tap standing approval screen's data and copy (#1179).
 *
 * Pure functions only: the page renders exactly what this module computes, and the tests can check
 * the formatting and state branches without a DOM. The server half that fetches the request lives in
 * `approval-server.ts`; the card never talks to Supabase or holds a key.
 */

export type ApprovalStatus = "pending" | "approved" | "revoked" | "expired" | "denied";

export type DenyListState = "known_drainer" | "non_receivable" | "sanctioned" | "no_match";

export interface DenyListRow {
  state: DenyListState;
  hard_deny: boolean;
  label: string;
  detail: string;
}

export interface SellerBoardRow {
  host: string | null;
  service: string | null;
  payee: string;
  verified_payee: boolean;
  verified_payee_note: string;
  verified_at: string | null;
  deny_list: DenyListRow;
  board_url: string | null;
  checked_at: string;
}

export interface ApprovalView {
  id: string;
  status: ApprovalStatus;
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

export const REVOKED_MESSAGE = "Revoked — this mandate can no longer pay.";
export const APPROVED_MESSAGE = "Approved. Your agent's next identical purchase settles with no prompt.";

export type ApprovalResult =
  | { ok: true; view: ApprovalView }
  | { ok: false; error: string; status?: number };

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const APPROVAL_STATUSES: readonly ApprovalStatus[] = ["pending", "approved", "revoked", "expired", "denied"];

export function isApprovalView(value: unknown): value is ApprovalView {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === "string" &&
    typeof value.status === "string" &&
    (APPROVAL_STATUSES as readonly string[]).includes(value.status) &&
    typeof value.purpose === "string" &&
    typeof value.amount === "string" &&
    typeof value.cap === "string" &&
    typeof value.period_seconds === "number" &&
    typeof value.status_message === "string" &&
    isRecord(value.seller) &&
    isRecord(value.seller.deny_list)
  );
}

function problemMessage(body: unknown, fallback: string): string {
  if (isRecord(body) && typeof body.detail === "string" && body.detail.trim() !== "") {
    return body.detail;
  }
  return fallback;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export interface ApprovalClient {
  get(id: string): Promise<ApprovalResult>;
  approve(id: string): Promise<ApprovalResult>;
  revoke(id: string): Promise<ApprovalResult>;
}

/**
 * The HTTP client the page and actions use. Built here, with `fetch` injected, so the wire contract
 * — paths, method, no-store, and the named failures — is testable without a server or a DOM.
 */
export function createApprovalClient(apiBase: string, fetchImpl: FetchLike = fetch): ApprovalClient {
  const base = apiBase.replace(/\/+$/, "");

  async function post(id: string, action: "approve" | "revoke"): Promise<ApprovalResult> {
    let response: Response;
    try {
      response = await fetchImpl(`${base}/v1/mandate/request/${encodeURIComponent(id)}/${action}`, {
        method: "POST",
        headers: { accept: "application/json" },
        cache: "no-store",
      });
    } catch {
      return { ok: false, error: `Could not reach the approval service, so the ${action} did not complete.` };
    }
    const body = await readJson(response);
    if (!response.ok) {
      return {
        ok: false,
        error: problemMessage(body, `The approval service answered ${response.status}.`),
        status: response.status,
      };
    }
    if (!isApprovalView(body)) {
      return { ok: false, error: `The ${action} answered an unexpected shape, so its result cannot be shown.` };
    }
    return { ok: true, view: body };
  }

  return {
    async get(id: string): Promise<ApprovalResult> {
      let response: Response;
      try {
        response = await fetchImpl(`${base}/v1/mandate/request/${encodeURIComponent(id)}`, {
          headers: { accept: "application/json" },
          cache: "no-store",
        });
      } catch {
        return { ok: false, error: "Could not reach the approval service, so this request cannot be read." };
      }
      const body = await readJson(response);
      if (!response.ok) {
        const fallback =
          response.status === 404
            ? "No approval request with that id exists."
            : `The approval service answered ${response.status}.`;
        return { ok: false, error: problemMessage(body, fallback), status: response.status };
      }
      if (!isApprovalView(body)) {
        return { ok: false, error: "The approval service returned an unexpected answer, so nothing is shown." };
      }
      return { ok: true, view: body };
    },
    approve(id: string) {
      return post(id, "approve");
    },
    revoke(id: string) {
      return post(id, "revoke");
    },
  };
}

/** Whole-USDC decimal string → `$0.02`. An unexpected value is shown as returned, never invented. */
export function formatUsd(value: string): string {
  const trimmed = value.trim();
  if (!/^\d+(?:\.\d{1,6})?$/.test(trimmed)) return value;
  const [whole, fraction = ""] = trimmed.split(".");
  if (whole === undefined) return value;
  const padded = fraction.length === 0 ? "00" : fraction.length === 1 ? `${fraction}0` : fraction;
  return `$${whole}.${padded}`;
}

/** Seconds → the period a person reads beside the cap. */
export function formatPeriod(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return `${seconds} seconds`;
  // 24 hours reads better than 1 day beside a "per-24h" cap; a week or more reads in days.
  if (seconds % 86_400 === 0 && seconds >= 7 * 86_400) {
    const days = seconds / 86_400;
    return `${days} ${days === 1 ? "day" : "days"}`;
  }
  if (seconds % 3_600 === 0) {
    const hours = seconds / 3_600;
    return `${hours} ${hours === 1 ? "hour" : "hours"}`;
  }
  if (seconds % 60 === 0) {
    const minutes = seconds / 60;
    return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  }
  return `${seconds} seconds`;
}

/** An ISO instant in the card's own words, explicitly UTC so no reader guesses a zone. */
export function formatUtc(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/** The single button's label states the cap and the period, so the tap is made with both visible. */
export function approveButtonLabel(view: Pick<ApprovalView, "cap" | "period_seconds">): string {
  return `Approve ${formatUsd(view.cap)} for ${formatPeriod(view.period_seconds)}`;
}

export function statusTitle(status: ApprovalStatus): string {
  switch (status) {
    case "pending":
      return "Waiting for your approval";
    case "approved":
      return "Approved";
    case "revoked":
      return "Revoked";
    case "expired":
      return "Expired";
    case "denied":
      return "Denied";
  }
}

/** A badge variant from the UI kit for each status (kept as a string so the type stays plain). */
export function statusBadgeVariant(status: ApprovalStatus): "gold" | "active" | "revoked" | "expired" | "unknown" {
  switch (status) {
    case "pending":
      return "gold";
    case "approved":
      return "active";
    case "revoked":
      return "revoked";
    case "expired":
      return "expired";
    case "denied":
      return "revoked";
  }
}

export function sellerDisplayHost(view: Pick<ApprovalView, "counterparty_host" | "counterparty">): string {
  return view.counterparty_host ?? view.counterparty;
}

export function denyListLabel(view: Pick<ApprovalView, "seller">): string {
  return view.seller.deny_list.label;
}

export function isHardDenied(view: Pick<ApprovalView, "seller">): boolean {
  return view.seller.deny_list.hard_deny;
}

/** The card's one sentence about what the tap grants, before and after. */
export function grantSentence(view: Pick<ApprovalView, "cap" | "period_seconds" | "amount" | "seller">): string {
  return `Your agent may spend up to ${formatUsd(view.cap)} with this seller for ${formatPeriod(view.period_seconds)}, at ${formatUsd(view.amount)} per purchase.`;
}

/** A fixture view for the visual check and local development when APPROVAL_FIXTURES=1. */
export function fixtureApprovalView(id: string): ApprovalView | null {
  const base: ApprovalView = {
    id,
    status: "pending",
    status_message:
      "Waiting for one tap. Your agent can spend up to this cap with this seller without asking again.",
    approval_url: `https://vouchguard.app/approve/${id}`,
    created_at: "2026-12-14T09:00:00.000Z",
    expires_at: "2026-12-15T09:00:00.000Z",
    purpose: "Company registry lookup for the Q4 supplier review",
    counterparty: "api.nansen.ai",
    counterparty_host: "api.nansen.ai",
    payee: "0x93053f1e7a5efeda532fe69cbbe43cbec3a0f13f",
    amount: "0.02",
    cap: "1.99",
    period_seconds: 86_400,
    agent: "research-teammate",
    principal: "Northwind Ltd",
    seller: {
      host: "api.nansen.ai",
      service: "api.nansen.ai",
      payee: "0x93053f1e7a5efeda532fe69cbbe43cbec3a0f13f",
      verified_payee: true,
      verified_payee_note: "Verified payee for api.nansen.ai, checked 2026-11-17.",
      verified_at: "2026-11-17",
      deny_list: {
        state: "no_match",
        hard_deny: false,
        label: "No match on the shipped deny lists",
        detail:
          "Checked the shipped known-drainer, non-receivable and OFAC sanctions lists: no match. Absence from a list is not a guarantee.",
      },
      board_url: "https://402board.com/seller/0x93053f1e7a5efeda532fe69cbbe43cbec3a0f13f",
      checked_at: "2026-12-14T09:00:00.000Z",
    },
    mandate: null,
    approve_available: true,
    revoke_available: false,
  };

  if (id === "fixture-pending") return base;
  if (id === "fixture-approved" || id === "fixture-revoked") {
    const revoked = id === "fixture-revoked";
    return {
      ...base,
      status: revoked ? "revoked" : "approved",
      status_message: revoked ? REVOKED_MESSAGE : APPROVED_MESSAGE,
      approve_available: false,
      revoke_available: !revoked,
      mandate: {
        serial: "vch_fixture000000000000000000000",
        issued_at: "2026-12-14T09:01:00.000Z",
        expires_at: "2026-12-15T09:01:00.000Z",
        revoked_at: revoked ? "2026-12-14T09:02:00.000Z" : null,
      },
    };
  }
  if (id === "fixture-denied-seller") {
    const drainer = "0x09750ad360fdb7a2ee23669c4503c974d86d8694";
    return {
      ...base,
      counterparty: drainer,
      counterparty_host: null,
      payee: drainer,
      status_message: "Approval is blocked: Known-drainer list match — do not pay.",
      approve_available: false,
      seller: {
        ...base.seller,
        host: null,
        service: null,
        payee: drainer,
        verified_payee: false,
        verified_payee_note: "No host was supplied, so there is no verified-payee registry row for this address.",
        verified_at: null,
        deny_list: {
          state: "known_drainer",
          hard_deny: true,
          label: "Known-drainer list match — do not pay",
          detail: "This address is on the curated known-drainer list shipped by @paystage/preflight.",
        },
        board_url: `https://402board.com/seller/${drainer}`,
      },
    };
  }
  if (id === "fixture-unverified-seller") {
    const unverifiedPayee = "0x2222222222222222222222222222222222222222";
    return {
      ...base,
      counterparty: "unprobed.example",
      counterparty_host: "unprobed.example",
      payee: unverifiedPayee,
      seller: {
        ...base.seller,
        host: "unprobed.example",
        service: null,
        payee: unverifiedPayee,
        verified_payee: false,
        verified_payee_note: "No verified-payee registry row for unprobed.example.",
        verified_at: null,
        board_url: `https://402board.com/seller/${unverifiedPayee}`,
      },
    };
  }
  return null;
}
