/**
 * The server half of `/approve/[id]` (#1179).
 *
 * The approval card reads a request from the hosted API and posts approve/revoke back; it holds no
 * key, no database credential and no client-visible token. The id in the URL is the capability the
 * hosted route issued, so the page is noindex and never cached.
 *
 * `APPROVAL_FIXTURES=1` renders the screen against fixtures for local visual checks (the same shape
 * the admin lane used): it is read from the server environment only, never from a request, and a
 * production build without it refuses to show fixture data.
 *
 * Failures are named sentences, never a fabricated approval: an unreadable request renders "could
 * not read" rather than an empty card that looks ready to tap.
 */

import brand from "../../../../brand.json";
import {
  APPROVED_MESSAGE,
  REVOKED_MESSAGE,
  createApprovalClient,
  fixtureApprovalView,
  type ApprovalResult,
  type ApprovalView,
  type FetchLike,
} from "./approval.ts";

export type { ApprovalResult };

const API_BASE = (brand as { apiBase?: string }).apiBase ?? "https://api.paystage.xyz";

function fixturesEnabled(): boolean {
  return process.env.APPROVAL_FIXTURES === "1";
}

/** Fixture state lives for the dev/visual-check process; production never enters this branch. */
const fixtureState = new Map<string, ApprovalView>();

function fixtureGet(id: string): ApprovalView | null {
  const cached = fixtureState.get(id);
  if (cached !== undefined) return structuredClone(cached);
  const base = fixtureApprovalView(id);
  if (base === null) return null;
  fixtureState.set(id, structuredClone(base));
  return structuredClone(base);
}

function fixtureApprove(id: string): ApprovalResult {
  const view = fixtureGet(id);
  if (view === null) return { ok: false, error: "No approval request with that id exists.", status: 404 };
  if (view.status === "approved" || view.status === "revoked") return { ok: true, view };
  if (view.status !== "pending" || !view.approve_available) return { ok: true, view };
  view.status = "approved";
  view.status_message = APPROVED_MESSAGE;
  view.approve_available = false;
  view.revoke_available = true;
  view.mandate = {
    serial: "vch_fixture000000000000000000000",
    issued_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + view.period_seconds * 1000).toISOString(),
    revoked_at: null,
  };
  fixtureState.set(id, structuredClone(view));
  return { ok: true, view };
}

function fixtureRevoke(id: string): ApprovalResult {
  const view = fixtureGet(id);
  if (view === null) return { ok: false, error: "No approval request with that id exists.", status: 404 };
  if (view.status === "revoked") return { ok: true, view };
  if (view.status !== "approved") {
    return {
      ok: false,
      error: "This request has not been approved, so there is no mandate to revoke.",
      status: 409,
    };
  }
  view.status = "revoked";
  view.status_message = REVOKED_MESSAGE;
  view.approve_available = false;
  view.revoke_available = false;
  if (view.mandate !== null) view.mandate.revoked_at = new Date().toISOString();
  fixtureState.set(id, structuredClone(view));
  return { ok: true, view };
}

export async function getApproval(id: string, fetchImpl: FetchLike = fetch): Promise<ApprovalResult> {
  if (fixturesEnabled()) {
    const view = fixtureGet(id);
    return view === null
      ? { ok: false, error: "No approval request with that id exists.", status: 404 }
      : { ok: true, view };
  }
  return createApprovalClient(API_BASE, fetchImpl).get(id);
}

export async function approveApproval(id: string, fetchImpl: FetchLike = fetch): Promise<ApprovalResult> {
  if (fixturesEnabled()) return fixtureApprove(id);
  return createApprovalClient(API_BASE, fetchImpl).approve(id);
}

export async function revokeApproval(id: string, fetchImpl: FetchLike = fetch): Promise<ApprovalResult> {
  if (fixturesEnabled()) return fixtureRevoke(id);
  return createApprovalClient(API_BASE, fetchImpl).revoke(id);
}
