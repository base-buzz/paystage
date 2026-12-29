/**
 * The account dashboard's read model (#1633).
 *
 * One account, one page, six things to see: the keys, how much each has been used, the
 * allowance it spends against, the wallet that claimed it, the apps recorded against it, and
 * the offers its properties pitch. This module is pure: it takes rows that were already
 * fetched and turns them into the shape the page renders, so every rule below is testable
 * without a database or a browser.
 *
 * **The key is the account; SIWE is the claim.** Nothing here decides who may read an account
 * — `lib/developer-api.ts` does that (a key hash must match, or a session address must be the
 * claimed owner). This module only decides what one already-authorised account shows.
 */

import { DEVELOPER_PROPERTIES, type DeveloperAccountRow, type DeveloperApp } from "@/lib/developer-program";

export interface UsageRow {
  account_id: string;
  key_prefix: string;
  path: string;
  method: string;
  status: number;
  decision: string;
  occurred_at: string;
}

export interface UsageSummary {
  /** Rows in the window, and a warning when the read was capped before the window ended. */
  calls: number;
  truncated: boolean;
  /** Distinct paths, busiest first. */
  endpoints: Array<{ path: string; method: string; calls: number }>;
  /** Distinct key prefixes that made a call, busiest first. */
  keys: Array<{ key_prefix: string; calls: number }>;
  /** The newest row's time, or null when nothing was called. */
  lastSeen: string | null;
  /** Status bands, so a refusal is visible rather than averaged into "calls". */
  byStatus: Array<{ band: "2xx" | "3xx" | "4xx" | "5xx" | "other"; calls: number }>;
}

function statusBand(status: number): "2xx" | "3xx" | "4xx" | "5xx" | "other" {
  if (status >= 200 && status < 300) return "2xx";
  if (status >= 300 && status < 400) return "3xx";
  if (status >= 400 && status < 500) return "4xx";
  if (status >= 500 && status < 600) return "5xx";
  return "other";
}

/**
 * Summarise usage rows for one account.
 *
 * Rows for another account are dropped rather than counted: the store query already filters by
 * account id, and this is the second guard that makes "no other key can see the account" true
 * even if a caller passes a wider read. `limit` is the read's cap; when the rows reach it the
 * summary says `truncated` instead of presenting a partial window as complete.
 */
export function summariseUsage(rows: readonly UsageRow[], accountId: string, limit?: number): UsageSummary {
  const own = rows.filter((row) => row.account_id === accountId);

  const endpoints = new Map<string, { path: string; method: string; calls: number }>();
  const keys = new Map<string, number>();
  const statuses = new Map<string, number>();
  let lastSeen: string | null = null;

  for (const row of own) {
    const endpointKey = `${row.method} ${row.path}`;
    const endpoint = endpoints.get(endpointKey) ?? { path: row.path, method: row.method, calls: 0 };
    endpoint.calls += 1;
    endpoints.set(endpointKey, endpoint);

    keys.set(row.key_prefix, (keys.get(row.key_prefix) ?? 0) + 1);
    const band = statusBand(row.status);
    statuses.set(band, (statuses.get(band) ?? 0) + 1);

    if (lastSeen === null || row.occurred_at > lastSeen) lastSeen = row.occurred_at;
  }

  const order: UsageSummary["byStatus"][number]["band"][] = ["2xx", "3xx", "4xx", "5xx", "other"];
  return {
    calls: own.length,
    truncated: limit !== undefined && own.length >= limit,
    endpoints: [...endpoints.values()].sort((a, b) => b.calls - a.calls || a.path.localeCompare(b.path)),
    keys: [...keys.entries()]
      .map(([key_prefix, calls]) => ({ key_prefix, calls }))
      .sort((a, b) => b.calls - a.calls || a.key_prefix.localeCompare(b.key_prefix)),
    lastSeen,
    byStatus: order
      .filter((band) => statuses.has(band))
      .map((band) => ({ band, calls: statuses.get(band) ?? 0 })),
  };
}

/**
 * The allowance an account spends against, as sentences with their numbers.
 *
 * These are the published free allowances and their scope, not a per-account counter: the
 * counter lives in Worker isolate memory (`apps/hosted/src/free-tier.ts`), so a dashboard
 * cannot read "how many of today's 1,000 are left" and must not pretend to. It states the
 * allowance and the scope, and points at the usage rows for what was actually called.
 */
export const ALLOWANCE_LINES: ReadonlyArray<{ label: string; value: string }> = [
  { label: "Evaluation", value: "1,000 calls/day per key account per Worker instance, then x402" },
  { label: "intel402 preview", value: "20 calls/day per key account per Worker instance on the preview routes" },
  { label: "Keyed board feed", value: "1,200 requests/min per account (anonymous: 120/min per IP)" },
  { label: "Scope", value: "Counters are in-memory per Worker instance, so the ceiling is per instance, not global" },
];

/** What the page states it collects, and why. One sentence per line, the same on every property. */
export const COLLECTED: ReadonlyArray<{ what: string; why: string }> = [
  {
    what: "The key's SHA-256 hash and its displayed prefix",
    why: "To recognise the key without being able to reconstruct it; the full key is shown once and never stored",
  },
  {
    what: "One usage row per keyed call: account, key prefix, path, method, status, decision, UTC time",
    why: "So the account can see what it used; no IP, user agent or contact detail is stored",
  },
  {
    what: "The wallet address that signed a claim, and when",
    why: "Only if the holder chooses to claim; the key works without it",
  },
  {
    what: "App records: property, name, key prefix, hash, created/rotated/revoked times",
    why: "To list and revoke the apps an account holds across the properties",
  },
];

export interface AccountView {
  id: string;
  property: string;
  name: string;
  keyPrefix: string;
  owner: string | null;
  claimed: boolean;
  createdAt: string;
  claimedAt: string | null;
  rotatedAt: string | null;
  revokedAt: string | null;
  active: boolean;
}

/** The account as the dashboard shows it. Never includes the key hash. */
export function accountView(row: DeveloperAccountRow): AccountView {
  return {
    id: row.id,
    property: row.property,
    name: row.name,
    keyPrefix: row.key_prefix,
    owner: row.owner_address ? row.owner_address.toLowerCase() : null,
    claimed: Boolean(row.owner_address),
    createdAt: row.created_at,
    claimedAt: row.claimed_at ?? null,
    rotatedAt: row.rotated_at ?? null,
    revokedAt: row.revoked_at ?? null,
    active: !row.revoked_at,
  };
}

/**
 * The apps an account holds, grouped by property in the fixed property order.
 *
 * "Apps" are the account's own records across the properties (`developer_accounts` rows). The
 * account being read is itself one of them, so the page can show "one key, these apps" without
 * a second table.
 */
export function appsByProperty(apps: readonly DeveloperApp[]): Array<{
  property: (typeof DEVELOPER_PROPERTIES)[number];
  apps: DeveloperApp[];
}> {
  return DEVELOPER_PROPERTIES.map((property) => ({
    property,
    apps: apps.filter((app) => app.property === property.id),
  }));
}

/** Count the apps that are still live, and say how many are revoked rather than hiding them. */
export function appCounts(apps: readonly DeveloperApp[]): { active: number; revoked: number } {
  let active = 0;
  let revoked = 0;
  for (const app of apps) {
    if (app.revoked_at) revoked += 1;
    else active += 1;
  }
  return { active, revoked };
}
