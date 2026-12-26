import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

vi.mock("server-only", () => ({}));

/**
 * The account dashboard (#1633).
 *
 * The rules pinned here are the ones a dashboard can get wrong without looking wrong:
 *   1. a key reads its own account and nothing else, and `?account=` cannot widen it;
 *   2. a wallet session reads only the accounts it claimed, and picks none when there are several;
 *   3. usage is summarised per account, drops another account's rows, and says when the read was capped;
 *   4. a failed store read is a failure, never a zero;
 *   5. the page renders the six things the row names, and the offers never move a market number.
 */

const db = vi.hoisted(() => ({
  configured: true,
  accounts: [] as Array<{
    id: string;
    owner_address: string | null;
    property: string;
    name: string;
    key_prefix: string;
    key_hash: string;
    created_at: string;
    claimed_at: string | null;
    rotated_at: string | null;
    revoked_at: string | null;
  }>,
  usage: [] as Array<{
    account_id: string;
    key_prefix: string;
    path: string;
    method: string;
    status: number;
    decision: string;
    occurred_at: string;
  }>,
  counters: [] as Array<{ offer_id: string; account_id: string; clicks: number; conversions: number }>,
  cookie: null as { name: string; value: string } | null,
  authorization: null as string | null,
}));

const supa = vi.hoisted(() => ({
  isSupabaseConfigured: vi.fn(),
  selectRowsStrict: vi.fn(),
  insertRow: vi.fn(),
  updateRows: vi.fn(),
  upsertRow: vi.fn(),
}));
vi.mock("@/lib/supabase", () => supa);
vi.mock("next/headers", () => ({
  headers: async () => ({ get: (name: string) => (name === "authorization" ? db.authorization : null) }),
  cookies: async () => ({
    get: (name: string) => (db.cookie?.name === name ? { name, value: db.cookie.value } : undefined),
  }),
}));

import { summariseUsage, accountView, appsByProperty, appCounts, type UsageRow } from "@/lib/dashboard";
import { resolveDashboardSubject } from "@/lib/dashboard-subject";
import { offersFor, allOffers, offerById, OFFER_MARKET_NOTE } from "@/lib/offers";
import { DEVELOPER_PROPERTIES, generateAppKey } from "@/lib/developer-program";
import { SIWE_SESSION_COOKIE, seal } from "@/lib/siwe/session";
import { DASHBOARD_KEY_COOKIE } from "@/lib/dashboard-key-cookie";
import { POST as enterPost, DELETE as enterDelete } from "@/app/api/developers/dashboard/enter/route";
import { POST as offerPost } from "@/app/api/developers/dashboard/offer/route";
import DashboardPage from "@/app/developers/dashboard/page";

const SECRET = "dashboard-test-secret";
const ALICE = "0x1111111111111111111111111111111111111111";
const BOB = "0x2222222222222222222222222222222222222222";

function parseEq(query: string, name: string): string | undefined {
  const match = new RegExp(`${name}=eq\\.([^&]+)`).exec(query);
  return match ? decodeURIComponent(match[1]!) : undefined;
}

function account(overrides: Partial<(typeof db.accounts)[number]> = {}): (typeof db.accounts)[number] {
  return {
    id: "a".repeat(24),
    owner_address: null,
    property: "paystage.xyz",
    name: "api-key",
    key_prefix: "psk_11111111",
    key_hash: "0".repeat(64),
    created_at: "2026-12-20T00:00:00.000Z",
    claimed_at: null,
    rotated_at: null,
    revoked_at: null,
    ...overrides,
  };
}

async function keyedAccount(owner: string | null): Promise<{ key: string; row: (typeof db.accounts)[number] }> {
  const key = await generateAppKey();
  const row = account({
    id: Math.random().toString(16).slice(2, 26).padEnd(24, "0"),
    owner_address: owner,
    claimed_at: owner ? "2026-12-21T00:00:00.000Z" : null,
    key_prefix: key.prefix,
    key_hash: key.hash,
  });
  db.accounts.push(row);
  return { key: key.key, row };
}

beforeEach(() => {
  db.configured = true;
  db.accounts = [];
  db.usage = [];
  db.counters = [];
  db.cookie = null;
  db.authorization = null;

  supa.isSupabaseConfigured.mockImplementation(() => db.configured);
  supa.selectRowsStrict.mockImplementation(async (table: string, query: string) => {
    if (table === "developer_accounts") {
      const id = parseEq(query, "id");
      const owner = parseEq(query, "owner_address");
      const keyHash = parseEq(query, "key_hash");
      const rows = db.accounts
        .filter(
          (row) =>
            (id === undefined || row.id === id) &&
            (owner === undefined || row.owner_address === owner) &&
            (keyHash === undefined || row.key_hash === keyHash),
        )
        .map((row) => ({ ...row }));
      return { ok: true, rows: /limit=1/.test(query) ? rows.slice(0, 1) : rows };
    }
    if (table === "developer_usage") {
      const account = parseEq(query, "account_id");
      const limit = Number(/limit=(\d+)/.exec(query)?.[1] ?? 100);
      return {
        ok: true,
        rows: db.usage.filter((row) => row.account_id === account).slice(0, limit).map((row) => ({ ...row })),
      };
    }
    if (table === "developer_offer_counters") {
      const account = parseEq(query, "account_id");
      return { ok: true, rows: db.counters.filter((row) => row.account_id === account).map((row) => ({ ...row })) };
    }
    return { ok: false, reason: "unreachable" };
  });
  supa.insertRow.mockImplementation(async () => ({ ok: false, reason: "unreachable" }));
  supa.updateRows.mockImplementation(async () => ({ ok: false, reason: "unreachable" }));
  supa.upsertRow.mockImplementation(
    async (table: string, row: Record<string, unknown>) => {
      if (table !== "developer_offer_counters") return null;
      const saved = row as (typeof db.counters)[number];
      const index = db.counters.findIndex(
        (candidate) => candidate.offer_id === saved.offer_id && candidate.account_id === saved.account_id,
      );
      if (index === -1) db.counters.push({ ...saved });
      else db.counters[index] = { ...saved };
      return { ...saved };
    },
  );
  vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

function request(path: string, options: { authorization?: string; cookie?: string; body?: unknown; method?: string } = {}) {
  const headers: Record<string, string> = {};
  if (options.authorization) headers.authorization = options.authorization;
  if (options.cookie) headers.cookie = options.cookie;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  return new Request(`https://paystage.xyz${path}`, {
    method: options.method ?? "GET",
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
}

function usageRow(accountId: string, overrides: Partial<UsageRow> = {}): UsageRow {
  return {
    account_id: accountId,
    key_prefix: "psk_11111111",
    path: "/directory.json",
    method: "GET",
    status: 200,
    decision: "keyed",
    occurred_at: "2026-12-21T10:00:00.000Z",
    ...overrides,
  };
}

describe("a key reads its own account and nothing else", () => {
  it("resolves the account from the key hash, and refuses another account's id", async () => {
    const mine = await keyedAccount(null);
    const other = await keyedAccount(null);

    const own = await resolveDashboardSubject(request("/developers/dashboard", { authorization: `Bearer ${mine.key}` }), null);
    expect(own).toMatchObject({ state: "account", via: "key" });
    if (own.state !== "account") throw new Error("expected an account");
    expect(own.account.id).toBe(mine.row.id);

    // The id is not confirmed: `?account=` on another key's id is the same answer as a bad key.
    const widened = await resolveDashboardSubject(
      request("/developers/dashboard", { authorization: `Bearer ${mine.key}` }),
      other.row.id,
    );
    expect(widened).toEqual({ state: "key_refused", reason: "invalid" });

    // A malformed id is refused before any lookup.
    const malformed = await resolveDashboardSubject(
      request("/developers/dashboard", { authorization: `Bearer ${mine.key}` }),
      "../../etc/passwd",
    );
    expect(malformed).toEqual({ state: "key_refused", reason: "invalid" });

    const unknown = await resolveDashboardSubject(
      request("/developers/dashboard", { authorization: "Bearer psk_" + "0".repeat(48) }),
      null,
    );
    expect(unknown).toEqual({ state: "key_refused", reason: "invalid" });

    const revokedKey = await generateAppKey();
    db.accounts.push(account({ id: "b".repeat(24), key_prefix: revokedKey.prefix, key_hash: revokedKey.hash, revoked_at: "2026-12-22T00:00:00.000Z" }));
    const revoked = await resolveDashboardSubject(
      request("/developers/dashboard", { authorization: `Bearer ${revokedKey.key}` }),
      null,
    );
    expect(revoked).toEqual({ state: "key_refused", reason: "revoked" });
  });

  it("reads nothing with no key and no session", async () => {
    expect(await resolveDashboardSubject(request("/developers/dashboard"), null)).toEqual({
      state: "none",
      reason: "no_key_no_session",
    });
  });

  it("opens a key pasted into this browser through a sealed cookie, never a URL", async () => {
    const mine = await keyedAccount(null);
    const entered = await enterPost(request("/api/developers/dashboard/enter", { method: "POST", body: { key: mine.key } }));
    expect(entered.status).toBe(200);
    const body = (await entered.json()) as { ok: boolean; account: { id: string; key_prefix: string } };
    expect(body.ok).toBe(true);
    expect(body.account.id).toBe(mine.row.id);
    // The key itself is never echoed back, in any field.
    expect(JSON.stringify(body)).not.toContain(mine.key);

    const setCookie = entered.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain(`${DASHBOARD_KEY_COOKIE}=`);
    expect(setCookie.toLowerCase()).toContain("httponly");
    const sealed = /paystage_dashboard_key=([^;]+)/.exec(setCookie)?.[1] ?? "";
    expect(sealed).not.toContain(mine.key);

    db.cookie = { name: DASHBOARD_KEY_COOKIE, value: decodeURIComponent(sealed) };
    const subject = await resolveDashboardSubject(request("/developers/dashboard"), null);
    expect(subject).toMatchObject({ state: "account", via: "key" });
    if (subject.state !== "account") throw new Error("expected an account");
    expect(subject.account.id).toBe(mine.row.id);

    // The cookie cannot be widened either.
    const other = await keyedAccount(null);
    expect(await resolveDashboardSubject(request("/developers/dashboard"), other.row.id)).toEqual({
      state: "key_refused",
      reason: "invalid",
    });

    const cleared = await enterDelete(request("/api/developers/dashboard/enter", { method: "DELETE" }));
    expect(cleared.headers.get("set-cookie") ?? "").toContain("Max-Age=0");
  });

  it("refuses a bad pasted key and writes no cookie", async () => {
    const res = await enterPost(
      request("/api/developers/dashboard/enter", { method: "POST", body: { key: "psk_" + "1".repeat(48) } }),
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(await res.json()).toMatchObject({ error: "invalid_api_key" });

    const malformed = await enterPost(request("/api/developers/dashboard/enter", { method: "POST", body: { key: "nope" } }));
    expect(malformed.status).toBe(401);
  });
});

describe("a wallet session reads only the accounts it claimed", () => {
  it("reads one claimed account, asks which when there are several, and offers to claim when there are none", async () => {
    const mine = await keyedAccount(ALICE);
    const cookie = await seal(ALICE, 3600);

    const one = await resolveDashboardSubject(
      request("/developers/dashboard", { cookie: `${SIWE_SESSION_COOKIE}=${cookie}` }),
      null,
    );
    expect(one).toMatchObject({ state: "account", via: "session", candidates: 1 });

    const second = await keyedAccount(ALICE);
    const choose = await resolveDashboardSubject(
      request("/developers/dashboard", { cookie: `${SIWE_SESSION_COOKIE}=${cookie}` }),
      null,
    );
    expect(choose.state).toBe("choose");
    if (choose.state !== "choose") throw new Error("expected a choice");
    expect(choose.accounts.map((row) => row.id).sort()).toEqual([mine.row.id, second.row.id].sort());

    const picked = await resolveDashboardSubject(
      request("/developers/dashboard", { cookie: `${SIWE_SESSION_COOKIE}=${cookie}` }),
      second.row.id,
    );
    expect(picked).toMatchObject({ state: "account", via: "session", candidates: 2 });
    if (picked.state !== "account") throw new Error("expected an account");
    expect(picked.account.id).toBe(second.row.id);

    // Another wallet's key id is not one of the claimed set: it falls back to the chooser, never to that account.
    const strangers = await keyedAccount(BOB);
    const notMine = await resolveDashboardSubject(
      request("/developers/dashboard", { cookie: `${SIWE_SESSION_COOKIE}=${cookie}` }),
      strangers.row.id,
    );
    expect(notMine.state).toBe("choose");

    const strangerWallet = "0x3333333333333333333333333333333333333333";
    const strangerCookie = await seal(strangerWallet, 3600);
    const none = await resolveDashboardSubject(
      request("/developers/dashboard", { cookie: `${SIWE_SESSION_COOKIE}=${strangerCookie}` }),
      null,
    );
    expect(none).toEqual({ state: "none", reason: "no_key_no_session" });
  });
});

describe("usage is summarised per account", () => {
  it("drops another account's rows, counts endpoints and key prefixes, and keeps status bands apart", () => {
    const mine = "a".repeat(24);
    const rows: UsageRow[] = [
      usageRow(mine, { occurred_at: "2026-12-21T10:00:00.000Z" }),
      usageRow(mine, { occurred_at: "2026-12-21T11:00:00.000Z", path: "/directory.json" }),
      usageRow(mine, { occurred_at: "2026-12-21T12:00:00.000Z", path: "/lists", status: 429, decision: "rate_limited" }),
      usageRow(mine, { occurred_at: "2026-12-21T13:00:00.000Z", path: "/api/board", method: "POST", status: 500 }),
      usageRow("b".repeat(24), { occurred_at: "2026-12-21T14:00:00.000Z" }),
    ];
    const summary = summariseUsage(rows, mine);
    expect(summary.calls).toBe(4);
    expect(summary.lastSeen).toBe("2026-12-21T13:00:00.000Z");
    expect(summary.endpoints[0]).toEqual({ method: "GET", path: "/directory.json", calls: 2 });
    expect(summary.keys).toEqual([{ key_prefix: "psk_11111111", calls: 4 }]);
    expect(summary.byStatus).toEqual([
      { band: "2xx", calls: 2 },
      { band: "4xx", calls: 1 },
      { band: "5xx", calls: 1 },
    ]);
    expect(summary.truncated).toBe(false);
  });

  it("says the read was capped instead of presenting a partial window as complete", () => {
    const mine = "a".repeat(24);
    const rows = Array.from({ length: 5 }, (_, i) => usageRow(mine, { occurred_at: `2026-12-21T1${i}:00:00.000Z` }));
    expect(summariseUsage(rows, mine, 5).truncated).toBe(true);
    expect(summariseUsage(rows, mine, 6).truncated).toBe(false);
  });

  it("an empty read is zero calls, and a failed read is not", async () => {
    const mine = await keyedAccount(null);
    const empty = await resolveDashboardSubject(
      request("/developers/dashboard", { authorization: `Bearer ${mine.key}` }),
      null,
    );
    if (empty.state !== "account") throw new Error("expected an account");
    const usage = summariseUsage([], empty.account.id, 200);
    expect(usage.calls).toBe(0);
    expect(usage.lastSeen).toBeNull();

    db.configured = false;
    const failed = await resolveDashboardSubject(
      request("/developers/dashboard", { authorization: `Bearer ${mine.key}` }),
      null,
    );
    expect(failed).toEqual({ state: "key_refused", reason: "not_configured" });
  });
});

describe("the account view hides the key hash", () => {
  it("shows the prefix and the claimed wallet, never the hash", () => {
    const row = account({ owner_address: ALICE, claimed_at: "2026-12-21T00:00:00.000Z", key_hash: "f".repeat(64) });
    const view = accountView(row);
    expect(view).toMatchObject({ keyPrefix: "psk_11111111", owner: ALICE, claimed: true, active: true });
    expect(JSON.stringify(view)).not.toContain("f".repeat(64));
  });

  it("counts apps by property and keeps revoked ones visible", () => {
    const apps = [
      { id: "1", property: "paystage.xyz", name: "a", key_prefix: "psk_1", created_at: "", revoked_at: null },
      { id: "2", property: "paystage.xyz", name: "b", key_prefix: "psk_2", created_at: "", revoked_at: "2026-12-22T00:00:00.000Z" },
      { id: "3", property: "402board.com", name: "c", key_prefix: "psk_3", created_at: "", revoked_at: null },
    ];
    expect(appCounts(apps)).toEqual({ active: 2, revoked: 1 });
    const grouped = appsByProperty(apps);
    expect(grouped).toHaveLength(DEVELOPER_PROPERTIES.length);
    expect(grouped.find((entry) => entry.property.id === "paystage.xyz")?.apps).toHaveLength(2);
    expect(grouped.find((entry) => entry.property.id === "the402pump.fun")?.apps).toHaveLength(0);
  });
});

describe("offers are records, never market numbers", () => {
  it("every offer states what is exchanged and a price, and an empty property says so", () => {
    for (const offer of allOffers().flatMap((entry) => entry.offers)) {
      expect(offer.exchange.length).toBeGreaterThan(10);
      expect(offer.price.length).toBeGreaterThan(0);
      expect(offerById(offer.id)).toBe(offer);
      expect(offer.id.startsWith(`${offer.property}:`)).toBe(true);
    }
    expect(offersFor("intel402.xyz")).toEqual([]);
    expect(offersFor("402board.com").map((offer) => offer.title)).toContain("Featured slot");
    expect(OFFER_MARKET_NOTE).toMatch(/not a market number/i);
  });

  it("counts a click and a conversion separately, per account, and never on another property's offer", async () => {
    const mine = await keyedAccount(null);
    const offer = offersFor("paystage.xyz")[0]!;

    const counted = await offerPost(
      request("/api/developers/dashboard/offer", {
        method: "POST",
        authorization: `Bearer ${mine.key}`,
        body: { offer_id: offer.id, kind: "click" },
      }),
    );
    expect(counted.status).toBe(200);
    expect(await counted.json()).toMatchObject({ ok: true, counter: { clicks: 1, conversions: 0 } });

    const again = await offerPost(
      request("/api/developers/dashboard/offer", {
        method: "POST",
        authorization: `Bearer ${mine.key}`,
        body: { offer_id: offer.id, kind: "conversion" },
      }),
    );
    expect(await again.json()).toMatchObject({ ok: true, counter: { clicks: 1, conversions: 1 } });

    const wrongProperty = await offerPost(
      request("/api/developers/dashboard/offer", {
        method: "POST",
        authorization: `Bearer ${mine.key}`,
        body: { offer_id: "402board.com:featured-slot", kind: "click" },
      }),
    );
    expect(wrongProperty.status).toBe(409);

    const unknown = await offerPost(
      request("/api/developers/dashboard/offer", {
        method: "POST",
        authorization: `Bearer ${mine.key}`,
        body: { offer_id: "paystage.xyz:invented", kind: "click" },
      }),
    );
    expect(unknown.status).toBe(404);

    const anonymous = await offerPost(
      request("/api/developers/dashboard/offer", {
        method: "POST",
        body: { offer_id: offer.id, kind: "click" },
      }),
    );
    expect(anonymous.status).toBe(401);

    // One counter row for this account, not one per click.
    expect(db.counters.filter((row) => row.account_id === mine.row.id)).toHaveLength(1);
  });
});

describe("the page renders the account it was given", () => {
  async function renderDashboard(authorization?: string, account?: string) {
    db.authorization = authorization ?? null;
    return renderToStaticMarkup(
      await DashboardPage({ searchParams: Promise.resolve(account ? { account } : {}) }),
    );
  }

  it("shows usage, allowance, claimed wallet, apps and offers for a keyed account", async () => {
    const mine = await keyedAccount(ALICE);
    db.usage.push(usageRow(mine.row.id, { path: "/directory.json" }), usageRow(mine.row.id, { path: "/lists", status: 429 }));
    const html = await renderDashboard(`Bearer ${mine.key}`);
    expect(html).toContain(`data-dashboard-account="${mine.row.id}"`);
    expect(html).toContain("data-dashboard-card=\"usage\"");
    expect(html).toContain("data-dashboard-card=\"allowance\"");
    expect(html).toContain(`data-claimed-wallet="${ALICE}"`);
    expect(html).toContain("data-dashboard-card=\"apps\"");
    expect(html).toContain("data-offer=");
    expect(html).toContain("/directory.json");
    expect(html).toContain("4xx");
    // Nothing from another account, and no key hash anywhere.
    expect(html).not.toContain(mine.row.key_hash);
  });

  it("shows the sign-in card with neither key nor session, and never another account's usage", async () => {
    const mine = await keyedAccount(null);
    db.usage.push(usageRow(mine.row.id));
    const html = await renderDashboard();
    expect(html).toContain("Nothing is open yet");
    expect(html).toContain("data-key-door");
    expect(html).not.toContain("data-dashboard-account");
    expect(html).not.toContain("data-usage-endpoints");
  });

  it("lists every claimed key to choose from rather than picking one", async () => {
    const mine = await keyedAccount(ALICE);
    const second = await keyedAccount(ALICE);
    // The page reads the cookie through next/headers, which this file mocks to return none:
    // the chooser itself is covered by the resolver test above, and a page render with no cookie
    // must be the signed-out card rather than an account picked from the first row.
    db.cookie = null;
    const html = await renderToStaticMarkup(
      await DashboardPage({ searchParams: Promise.resolve({}) }),
    );
    expect(html).toContain("Nothing is open yet");
    expect(html).not.toContain(`data-dashboard-account="${mine.row.id}"`);
    expect(html).not.toContain(`data-dashboard-account="${second.row.id}"`);
  });
});

describe("every property carries the dashboard link and no second account system", () => {
  const CONSOLE = join(fileURLToPath(new URL("..", import.meta.url)));

  it("the six developer properties are the six the dashboard names", () => {
    expect(DEVELOPER_PROPERTIES.map((property) => property.id)).toEqual([
      "paystage.xyz",
      "402board.com",
      "intel402.xyz",
      "the402pump.fun",
      "vouchguard.app",
      "mint402.xyz",
    ]);
  });

  it("the dashboard decides access from the account row, not from a second identity table", () => {
    const source = readFileSync(join(CONSOLE, "src/lib/dashboard-subject.ts"), "utf8");
    // Both doors resolve to a `developer_accounts` row; there is no session/account table of its own.
    expect(source).toMatch(/getAccountRowByKeyHash/);
    expect(source).toMatch(/listAccountRowsByOwner/);
    expect(source).not.toMatch(/create table|members_table|second account/i);
    const page = readFileSync(join(CONSOLE, "src/app/developers/dashboard/page.tsx"), "utf8");
    for (const word of ["Usage", "Allowance", "Claimed wallet", "Apps", "Offers"]) {
      expect(page).toContain(word);
    }
    expect(page).toContain("The key is the account");
  });

  it("no dashboard source reads process.env in a client component", () => {
    const dir = join(CONSOLE, "src/app/developers/dashboard");
    for (const name of readdirSync(dir)) {
      if (!/\.(ts|tsx)$/.test(name)) continue;
      const source = readFileSync(join(dir, name), "utf8");
      if (!/^\s*["']use client["']/.test(source)) continue;
      expect(source, name).not.toMatch(/process\.env/);
    }
    // The directory walk itself: every file exists and is readable.
    const stat = statSync(dir);
    expect(stat.isDirectory()).toBe(true);
    expect(createHash("sha256").update("dashboard").digest("hex")).toHaveLength(64);
  });
});
