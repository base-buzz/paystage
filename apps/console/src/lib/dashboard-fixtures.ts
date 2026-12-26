import "server-only";

import type { DeveloperAccountRow, DeveloperApp } from "@/lib/developer-program";
import type { UsageRowLike } from "@/lib/developer-store";

/**
 * Look at the dashboard without a database or a sign-in (#1633).
 *
 * `DASHBOARD_FIXTURES=1` renders the account state with example rows so a local build can be
 * screenshotted and read (rule 42). It is the same pattern as `ADMIN_FIXTURES`: read only by the
 * page, never set by a deployment, and a reader cannot supply it. Every fixture value is shaped
 * like the real row it stands in for, and the fixture is labelled on the page so no screenshot
 * can be mistaken for a live account.
 */
export function dashboardFixtureMode(): boolean {
  return process.env.DASHBOARD_FIXTURES === "1";
}

export const FIXTURE_ACCOUNT: DeveloperAccountRow = {
  id: "f1x7ure0a2b4c6d8e0f2a4b6",
  owner_address: "0x1111111111111111111111111111111111111111",
  property: "402board.com",
  name: "board-poller",
  key_prefix: "psk_9f3a2c1d",
  key_hash: "0".repeat(64),
  created_at: "2026-12-10T09:12:00.000Z",
  claimed_at: "2026-12-12T18:40:00.000Z",
  rotated_at: "2026-12-18T07:05:00.000Z",
  revoked_at: null,
};

export const FIXTURE_APPS: DeveloperApp[] = [
  {
    id: "a1b2c3d4e5f60718293a4b5c",
    property: "402board.com",
    name: "board-poller",
    key_prefix: "psk_9f3a2c1d",
    created_at: "2026-12-10T09:12:00.000Z",
    revoked_at: null,
    owner_address: "0x1111111111111111111111111111111111111111",
    claimed: true,
  },
  {
    id: "b2c3d4e5f60718293a4b5c6d",
    property: "paystage.xyz",
    name: "checkout-agent",
    key_prefix: "psk_4d8e7f20",
    created_at: "2026-12-08T16:40:00.000Z",
    revoked_at: "2026-12-12T11:05:00.000Z",
    owner_address: "0x1111111111111111111111111111111111111111",
    claimed: true,
  },
  {
    id: "c3d4e5f60718293a4b5c6d7e",
    property: "mint402.xyz",
    name: "seller-rank-bot",
    key_prefix: "psk_77b1e0a9",
    created_at: "2026-12-11T14:22:00.000Z",
    revoked_at: null,
    owner_address: "0x1111111111111111111111111111111111111111",
    claimed: true,
  },
];

export const FIXTURE_USAGE: UsageRowLike[] = [
  { account_id: FIXTURE_ACCOUNT.id, key_prefix: "psk_9f3a2c1d", path: "/directory.json", method: "GET", status: 200, decision: "keyed", occurred_at: "2026-12-25T22:10:00.000Z" },
  { account_id: FIXTURE_ACCOUNT.id, key_prefix: "psk_9f3a2c1d", path: "/directory.json", method: "GET", status: 304, decision: "not_modified", occurred_at: "2026-12-25T22:12:00.000Z" },
  { account_id: FIXTURE_ACCOUNT.id, key_prefix: "psk_9f3a2c1d", path: "/api/board/changes", method: "GET", status: 200, decision: "keyed", occurred_at: "2026-12-25T22:13:00.000Z" },
  { account_id: FIXTURE_ACCOUNT.id, key_prefix: "psk_9f3a2c1d", path: "/api/board/changes", method: "GET", status: 429, decision: "rate_limited", occurred_at: "2026-12-25T22:14:00.000Z" },
  { account_id: FIXTURE_ACCOUNT.id, key_prefix: "psk_4d8e7f20", path: "/lists", method: "GET", status: 200, decision: "keyed", occurred_at: "2026-12-26T01:02:00.000Z" },
  { account_id: FIXTURE_ACCOUNT.id, key_prefix: "psk_4d8e7f20", path: "/v1/intel402/ask", method: "POST", status: 200, decision: "keyed", occurred_at: "2026-12-26T01:04:00.000Z" },
  { account_id: FIXTURE_ACCOUNT.id, key_prefix: "psk_4d8e7f20", path: "/v1/intel402/ask", method: "POST", status: 500, decision: "error", occurred_at: "2026-12-26T01:05:00.000Z" },
];

export const FIXTURE_OFFER_COUNTERS: Record<string, { clicks: number; conversions: number }> = {
  "402board.com:featured-slot": { clicks: 3, conversions: 1 },
};
