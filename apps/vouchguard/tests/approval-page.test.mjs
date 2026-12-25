import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import {
  APPROVED_MESSAGE,
  REVOKED_MESSAGE,
  approveButtonLabel,
  createApprovalClient,
  fixtureApprovalView,
  formatPeriod,
  formatUsd,
  formatUtc,
  grantSentence,
  isApprovalView,
  statusBadgeVariant,
  statusTitle,
} from "../src/lib/approval.ts";

/**
 * The one-tap standing approval card (#1179).
 *
 * VouchGuard's tests are static plus pure functions: no DOM renderer, no server process. The wire
 * client is exercised with a fake fetch (paths, method, no-store, named failures), the copy and
 * state branches are checked directly, and the page source is checked for the pieces a render would
 * otherwise be trusted to show: the visible cap and period, the seller board row, one approve form
 * and one revoke form, and the noindex capability-page robots directive.
 */
const SITE = join(import.meta.dirname, "..");
const read = (...parts) => readFileSync(join(SITE, ...parts), "utf8");

const PAGE = read("src/app/approve/[id]/page.tsx");
const ACTIONS = read("src/app/approve/[id]/actions.ts");
const SERVER = read("src/lib/approval-server.ts");
const LLMS = read("src/app/llms.txt/route.ts");

test("the card's copy states the cap and the period visibly", () => {
  assert.equal(formatUsd("0.02"), "$0.02");
  assert.equal(formatUsd("1.99"), "$1.99");
  assert.equal(formatUsd("2"), "$2.00");
  assert.equal(formatUsd("2.00"), "$2.00");
  assert.equal(formatPeriod(86_400), "24 hours");
  assert.equal(formatPeriod(3_600), "1 hour");
  assert.equal(formatPeriod(60), "1 minute");
  assert.equal(formatPeriod(90), "90 seconds");
  assert.equal(formatPeriod(31_536_000), "365 days");
  assert.equal(approveButtonLabel({ cap: "1.99", period_seconds: 86_400 }), "Approve $1.99 for 24 hours");
  assert.equal(formatUtc("2026-12-14T09:05:00.000Z"), "2026-12-14 09:05 UTC");
  assert.equal(formatUtc("not-a-date"), "not-a-date");
});

test("the grant sentence names the cap, the period and the per-purchase amount", () => {
  const sentence = grantSentence({
    cap: "1.99",
    period_seconds: 86_400,
    amount: "0.02",
    seller: { host: "api.nansen.ai" },
  });
  assert.match(sentence, /\$1\.99/);
  assert.match(sentence, /24 hours/);
  assert.match(sentence, /\$0\.02/);
});

test("every status has a title, a badge tone and the right availability branch", () => {
  assert.equal(statusTitle("pending"), "Waiting for your approval");
  assert.equal(statusTitle("approved"), "Approved");
  assert.equal(statusTitle("revoked"), "Revoked");
  assert.equal(statusTitle("expired"), "Expired");
  assert.equal(statusTitle("denied"), "Denied");
  assert.equal(statusBadgeVariant("pending"), "gold");
  assert.equal(statusBadgeVariant("approved"), "active");
  assert.equal(statusBadgeVariant("revoked"), "revoked");

  const pending = fixtureApprovalView("fixture-pending");
  assert.ok(pending);
  assert.equal(pending.approve_available, true);
  assert.equal(pending.revoke_available, false);
  assert.equal(pending.seller.verified_payee, true);
  assert.equal(pending.seller.deny_list.state, "no_match");

  const approved = fixtureApprovalView("fixture-approved");
  assert.ok(approved);
  assert.equal(approved.status, "approved");
  assert.equal(approved.status_message, APPROVED_MESSAGE);
  assert.equal(approved.approve_available, false);
  assert.equal(approved.revoke_available, true);
  assert.ok(approved.mandate?.serial);

  const revoked = fixtureApprovalView("fixture-revoked");
  assert.ok(revoked);
  assert.equal(revoked.status, "revoked");
  assert.equal(revoked.status_message, REVOKED_MESSAGE);
  assert.equal(revoked.status_message, "Revoked — this mandate can no longer pay.");
  assert.equal(revoked.revoke_available, false);

  const denied = fixtureApprovalView("fixture-denied-seller");
  assert.ok(denied);
  assert.equal(denied.seller.deny_list.hard_deny, true);
  assert.equal(denied.approve_available, false);
  assert.match(denied.status_message, /blocked/);

  const unverified = fixtureApprovalView("fixture-unverified-seller");
  assert.ok(unverified);
  assert.equal(unverified.seller.verified_payee, false);
  assert.equal(unverified.approve_available, true);
});

test("the approval client reads and posts to the hosted request routes with no-store", async () => {
  const calls = [];
  const view = fixtureApprovalView("fixture-pending");
  assert.ok(isApprovalView(view));
  const fakeFetch = async (url, init = {}) => {
    calls.push({ url, init });
    if (init.method === "POST" && url.endsWith("/approve")) {
      return Response.json({ ...view, status: "approved", approve_available: false, revoke_available: true });
    }
    if (init.method === "POST" && url.endsWith("/revoke")) {
      return Response.json({ ...view, status: "revoked", status_message: REVOKED_MESSAGE });
    }
    return Response.json(view);
  };
  const client = createApprovalClient("https://api.example.test/", fakeFetch);

  const got = await client.get("mreq_abc");
  assert.equal(got.ok, true);
  assert.equal(got.view.id, "fixture-pending");
  assert.equal(calls[0].url, "https://api.example.test/v1/mandate/request/mreq_abc");
  assert.equal(calls[0].init.cache, "no-store");

  const approved = await client.approve("mreq_abc");
  assert.equal(approved.ok, true);
  assert.equal(approved.view.status, "approved");
  assert.equal(calls[1].init.method, "POST");
  assert.equal(calls[1].url, "https://api.example.test/v1/mandate/request/mreq_abc/approve");

  const revoked = await client.revoke("mreq_abc");
  assert.equal(revoked.ok, true);
  assert.equal(revoked.view.status_message, REVOKED_MESSAGE);
  assert.equal(calls[2].url, "https://api.example.test/v1/mandate/request/mreq_abc/revoke");
});

test("the approval client turns transport and API failures into named sentences, never a fixture", async () => {
  const broken = createApprovalClient("https://api.example.test", async () => {
    throw new Error("offline");
  });
  const unreachable = await broken.get("mreq_abc");
  assert.equal(unreachable.ok, false);
  assert.match(unreachable.error, /Could not reach/);

  const notFound = createApprovalClient("https://api.example.test", async () =>
    Response.json({ detail: "Request \"mreq_abc\" has no record." }, { status: 404 }),
  );
  const missing = await notFound.get("mreq_abc");
  assert.equal(missing.ok, false);
  assert.equal(missing.status, 404);
  assert.match(missing.error, /no record/);

  const weird = createApprovalClient("https://api.example.test", async () =>
    Response.json({ hello: "world" }),
  );
  const unexpected = await weird.get("mreq_abc");
  assert.equal(unexpected.ok, false);
  assert.match(unexpected.error, /unexpected/);

  const refused = createApprovalClient("https://api.example.test", async () =>
    Response.json({ detail: "this counterparty is on a deny list" }, { status: 409 }),
  );
  const denied = await refused.approve("mreq_abc");
  assert.equal(denied.ok, false);
  assert.equal(denied.status, 409);
  assert.match(denied.error, /deny list/);
});

test("the page renders the purchase, visible cap and period, seller board row and both actions", () => {
  assert.ok(existsSync(join(SITE, "src/app/approve/[id]/page.tsx")));
  assert.match(PAGE, /export const dynamic = "force-dynamic"/);
  assert.match(PAGE, /robots: \{ index: false, follow: false, nocache: true \}/);
  assert.match(PAGE, /await getApproval\(id\)/);
  assert.match(PAGE, /What the agent is asking for/);
  assert.match(PAGE, /view\.purpose/);
  assert.match(PAGE, /sellerDisplayHost\(view\)/);
  assert.match(PAGE, /formatUsd\(view\.amount\)/);
  assert.match(PAGE, />Cap</);
  assert.match(PAGE, /formatUsd\(view\.cap\)/);
  assert.match(PAGE, />Period</);
  assert.match(PAGE, /formatPeriod\(view\.period_seconds\)/);
  assert.match(PAGE, /Seller board row/);
  assert.match(PAGE, /Verified payee/);
  assert.match(PAGE, /view\.seller\.verified_payee/);
  assert.match(PAGE, /view\.seller\.verified_payee_note/);
  assert.match(PAGE, /Deny-list state/);
  assert.match(PAGE, /view\.seller\.deny_list\.label/);
  assert.match(PAGE, /view\.seller\.deny_list\.detail/);
  assert.match(PAGE, /402board/);
  assert.match(PAGE, /action=\{approveAction\}/);
  assert.match(PAGE, /approveButtonLabel\(view\)/);
  assert.match(PAGE, /action=\{revokeAction\}/);
  assert.match(PAGE, /Revoke — effective immediately/);
  assert.match(PAGE, /REVOKED_MESSAGE|view\.status_message/);
  assert.match(PAGE, /This approves a permission only\. It is not a payment, a wallet or a balance\./);
  assert.match(PAGE, /statusTitle\(view\.status\)/);
});

test("actions post once and redirect with the failure sentence; fixture mode is server-only", () => {
  assert.match(ACTIONS, /"use server"/);
  assert.match(ACTIONS, /approveAction/);
  assert.match(ACTIONS, /revokeAction/);
  assert.match(ACTIONS, /revalidatePath/);
  assert.match(ACTIONS, /redirect/);
  assert.match(ACTIONS, /result\.error/);
  assert.match(SERVER, /process\.env\.APPROVAL_FIXTURES === "1"/);
  assert.match(SERVER, /createApprovalClient\(API_BASE, fetchImpl\)/);
  assert.doesNotMatch(SERVER, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.doesNotMatch(SERVER, /NEXT_PUBLIC_APPROVAL_FIXTURES/);
});

test("llms.txt names the approval card route", () => {
  assert.match(LLMS, /\/approve\/<id>/);
});
