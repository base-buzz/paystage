import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const db = vi.hoisted(() => ({
  configured: true,
  accounts: [] as Array<Record<string, unknown>>,
  usage: [] as Array<Record<string, unknown>>,
}));

const supa = vi.hoisted(() => ({
  isSupabaseConfigured: vi.fn(() => db.configured),
  selectRowsStrict: vi.fn(async (table: string, query: string) => {
    if (table !== "developer_accounts") return { ok: true, rows: [] };
    const match = /key_hash=eq\.([0-9a-f]+)/.exec(query);
    const row = db.accounts.find((candidate) => candidate.key_hash === match?.[1]);
    return { ok: true, rows: row ? [{ ...row }] : [] };
  }),
  insertRow: vi.fn(async (table: string, row: Record<string, unknown>) => {
    if (table !== "developer_usage") return { ok: false, reason: "unreachable" };
    db.usage.push({ ...row });
    return { ok: true, row: { ...row } };
  }),
  updateRows: vi.fn(),
  upsertRow: vi.fn(),
}));
vi.mock("@/lib/supabase", () => supa);

import { GET as directoryGet } from "@/app/directory.json/route";
import { GET as listsGet } from "@/app/lists.json/route";
import { GET as changesGet } from "@/app/api/board/changes/route";
import { directoryPayload } from "@/lib/directory";
import { listsPayload } from "@/lib/lists-api";
import {
  BOARD_CHANGES_SCHEMA,
  BOARD_FEED_ANONYMOUS_RATE,
  BOARD_FEED_KEYED_RATE,
  buildBoardChangesDoc,
  consumeBoardFeedRate,
  currentBoardFeedSummaries,
  etagForBody,
  handleBoardChanges,
  handleBoardFeed,
  handleBoardUsage,
  ifNoneMatchMatches,
  parseBoardFeedCursor,
  resetBoardFeedRateLimit,
  type BoardFeedAccount,
  type BoardFeedDeps,
  type BoardFeedUsageRecord,
} from "@/lib/board-feed";

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
const KEY_A = `psk_${"a".repeat(48)}`;
const KEY_B = `psk_${"b".repeat(48)}`;
const KEY_REVOKED = `psk_${"c".repeat(48)}`;

const accountA: BoardFeedAccount = {
  id: "a".repeat(24),
  owner_address: null,
  property: "402board.com",
  name: "agent-a",
  key_prefix: KEY_A.slice(0, 12),
  revoked_at: null,
};

const accountB: BoardFeedAccount = {
  id: "b".repeat(24),
  owner_address: `0x${"1".repeat(40)}`,
  property: "402board.com",
  name: "agent-b",
  key_prefix: KEY_B.slice(0, 12),
  revoked_at: null,
};

const accountRevoked: BoardFeedAccount = {
  id: "c".repeat(24),
  owner_address: null,
  property: "402board.com",
  name: "revoked",
  key_prefix: KEY_REVOKED.slice(0, 12),
  revoked_at: "2026-12-18T00:00:00.000Z",
};

function hashFor(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

function makeDeps(): { deps: BoardFeedDeps; usage: BoardFeedUsageRecord[] } {
  const usage: BoardFeedUsageRecord[] = [];
  const deps: BoardFeedDeps = {
    async findAccountByKeyHash(hash) {
      const rows: Array<[string, BoardFeedAccount]> = [
        [hashFor(KEY_A), accountA],
        [hashFor(KEY_B), accountB],
        [hashFor(KEY_REVOKED), accountRevoked],
      ];
      const found = rows.find(([candidate]) => candidate === hash)?.[1] ?? null;
      return { ok: true, account: found };
    },
    async recordUsage(record) {
      usage.push(record);
    },
    async listUsage(accountId) {
      return { ok: true, rows: usage.filter((row) => row.account_id === accountId) };
    },
    now: () => NOW,
  };
  return { deps, usage };
}

function feedRequest(path: string, options: { key?: string; headers?: Record<string, string> } = {}): Request {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.key) headers.authorization = `Bearer ${options.key}`;
  return new Request(`https://402board.com${path}`, { headers });
}

beforeEach(() => {
  resetBoardFeedRateLimit();
  db.configured = true;
  db.accounts = [
    { ...accountA, key_hash: hashFor(KEY_A) },
    { ...accountB, key_hash: hashFor(KEY_B) },
    { ...accountRevoked, key_hash: hashFor(KEY_REVOKED) },
  ];
  db.usage = [];
});

describe("402board public feed works without a key", () => {
  it("serves directory.json and lists.json anonymously with the same payloads and an anonymous rate tier", async () => {
    const { deps } = makeDeps();
    const directory = await directoryGet(feedRequest("/directory.json"));
    expect(directory.status).toBe(200);
    expect(directory.headers.get("x-board-feed-tier")).toBe("anonymous");
    expect(directory.headers.get("x-board-feed-limit")).toBe(String(BOARD_FEED_ANONYMOUS_RATE.limit));
    expect(directory.headers.get("x-board-feed-key-prefix")).toBeNull();
    expect(directory.headers.get("etag")).toMatch(/^"sha256-[0-9a-f]{64}"$/);
    expect(await directory.json()).toEqual(JSON.parse(JSON.stringify(directoryPayload())));

    const lists = await listsGet(feedRequest("/lists.json"));
    expect(lists.status).toBe(200);
    expect(lists.headers.get("x-board-feed-tier")).toBe("anonymous");
    expect(lists.headers.get("vary")).toBe("Accept, Authorization");
    expect(await lists.json()).toEqual(JSON.parse(JSON.stringify(listsPayload())));

    // Handler-level anonymous requests never need the account store.
    const direct = await handleBoardFeed(
      feedRequest("/directory.json", { headers: { "x-forwarded-for": "203.0.113.10" } }),
      { resource: "directory", payload: { rows: [] } },
      deps,
    );
    expect(direct.status).toBe(200);
  });
});

describe("a keyed request gets a higher rate limit and is rowed per key", () => {
  it("raises the keyed limit above anonymous and refuses a malformed/unknown/revoked key", async () => {
    expect(BOARD_FEED_KEYED_RATE.limit).toBeGreaterThan(BOARD_FEED_ANONYMOUS_RATE.limit);
    expect(BOARD_FEED_KEYED_RATE.limit / BOARD_FEED_ANONYMOUS_RATE.limit).toBeGreaterThanOrEqual(2);

    const { deps, usage } = makeDeps();
    const keyed = await handleBoardFeed(
      feedRequest("/directory.json", { key: KEY_A, headers: { "x-forwarded-for": "198.51.100.7" } }),
      { resource: "directory", payload: { rows: [] } },
      deps,
    );
    expect(keyed.status).toBe(200);
    expect(keyed.headers.get("x-board-feed-tier")).toBe("keyed");
    expect(keyed.headers.get("x-board-feed-limit")).toBe(String(BOARD_FEED_KEYED_RATE.limit));
    expect(keyed.headers.get("x-paystage-key-prefix")).toBe(accountA.key_prefix);
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({
      account_id: accountA.id,
      key_prefix: accountA.key_prefix,
      path: "/directory.json",
      method: "GET",
      status: 200,
      decision: "keyed",
      occurred_at: new Date(NOW).toISOString(),
    });
    expect(Object.keys(usage[0]!).sort()).toEqual([
      "account_id",
      "decision",
      "key_prefix",
      "method",
      "occurred_at",
      "path",
      "status",
    ]);
    expect(JSON.stringify(usage[0])).not.toContain("198.51.100.7");

    const malformed = await handleBoardFeed(
      feedRequest("/directory.json", { headers: { authorization: "Bearer psk_not-a-key" } }),
      { resource: "directory", payload: { rows: [] } },
      deps,
    );
    expect(malformed.status).toBe(401);
    expect(await malformed.json()).toMatchObject({ error: "invalid_api_key" });

    const unknown = await handleBoardFeed(
      feedRequest("/directory.json", { key: `psk_${"f".repeat(48)}` }),
      { resource: "directory", payload: { rows: [] } },
      deps,
    );
    expect(unknown.status).toBe(401);
    expect(await unknown.json()).toMatchObject({ error: "invalid_api_key" });

    const revoked = await handleBoardFeed(
      feedRequest("/directory.json", { key: KEY_REVOKED }),
      { resource: "directory", payload: { rows: [] } },
      deps,
    );
    expect(revoked.status).toBe(401);
    expect(await revoked.json()).toMatchObject({ error: "revoked_api_key" });
    expect(usage).toHaveLength(1);
  });

  it("fails closed with 503 when the key store is unavailable", async () => {
    const { deps } = makeDeps();
    const unavailable: BoardFeedDeps = {
      ...deps,
      findAccountByKeyHash: async () => ({ ok: false, reason: "not_configured" }),
    };
    const res = await handleBoardFeed(
      feedRequest("/directory.json", { key: KEY_A }),
      { resource: "directory", payload: { rows: [] } },
      unavailable,
    );
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: "api_key_store_unavailable" });
  });

  it("lets a keyed request through after the anonymous bucket is exhausted, and returns 429 with retry-after", async () => {
    const { deps, usage } = makeDeps();
    const ip = "203.0.113.42";
    for (let i = 0; i < BOARD_FEED_ANONYMOUS_RATE.limit; i += 1) {
      const call = consumeBoardFeedRate(`ip:${ip}`, "anonymous", NOW);
      expect(call.ok).toBe(true);
    }
    const blocked = await handleBoardFeed(
      feedRequest("/directory.json", { headers: { "x-forwarded-for": ip } }),
      { resource: "directory", payload: { rows: [] } },
      deps,
    );
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toMatch(/^\d+$/);
    expect(blocked.headers.get("x-board-feed-tier")).toBe("anonymous");
    const blockedBody = await blocked.json();
    expect(blockedBody).toMatchObject({
      error: "rate_limited",
      limit: BOARD_FEED_ANONYMOUS_RATE.limit,
      windowSeconds: BOARD_FEED_ANONYMOUS_RATE.windowSeconds,
      tier: "anonymous",
    });
    expect(String(blockedBody.hint)).toContain("Authorization: Bearer psk_");

    const keyed = await handleBoardFeed(
      feedRequest("/directory.json", { key: KEY_A, headers: { "x-forwarded-for": ip } }),
      { resource: "directory", payload: { rows: [] } },
      deps,
    );
    expect(keyed.status).toBe(200);
    expect(keyed.headers.get("x-board-feed-tier")).toBe("keyed");
    expect(usage).toHaveLength(1);
  });

  it("enforces the keyed per-window limit and rows a 429 against the key", async () => {
    const { deps, usage } = makeDeps();
    for (let i = 0; i < BOARD_FEED_KEYED_RATE.limit; i += 1) {
      const call = consumeBoardFeedRate(`acct:${accountA.id}`, "keyed", NOW);
      expect(call.ok).toBe(true);
    }
    const over = consumeBoardFeedRate(`acct:${accountA.id}`, "keyed", NOW);
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.retryAfterSeconds).toBe(60);

    const res = await handleBoardFeed(
      feedRequest("/directory.json", { key: KEY_A }),
      { resource: "directory", payload: { rows: [] } },
      deps,
    );
    expect(res.status).toBe(429);
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({ status: 429, decision: "rate_limited", key_prefix: accountA.key_prefix });
  });

  it("routes the live directory route through the #1631 account store and developer_usage table", async () => {
    const row = await directoryGet(feedRequest("/directory.json", { key: KEY_A }));
    expect(row.status).toBe(200);
    expect(row.headers.get("x-paystage-key-prefix")).toBe(accountA.key_prefix);
    expect(db.usage).toHaveLength(1);
    expect(db.usage[0]).toMatchObject({
      account_id: accountA.id,
      key_prefix: accountA.key_prefix,
      path: "/directory.json",
      method: "GET",
      status: 200,
      decision: "keyed",
    });

    db.configured = false;
    const missingStore = await directoryGet(feedRequest("/directory.json", { key: KEY_A }));
    expect(missingStore.status).toBe(503);
    expect(await missingStore.json()).toMatchObject({ error: "api_key_store_unavailable" });

    db.configured = true;
    const anonymousStillWorks = await directoryGet(feedRequest("/directory.json"));
    expect(anonymousStillWorks.status).toBe(200);
  });
});

describe("ETag and If-None-Match", () => {
  it("serves a strong ETag matching the exact body and answers 304 for a matching If-None-Match", async () => {
    const { deps, usage } = makeDeps();
    const first = await handleBoardFeed(
      feedRequest("/directory.json", { key: KEY_A }),
      { resource: "directory", payload: directoryPayload() },
      deps,
    );
    const etag = first.headers.get("etag");
    expect(etag).toBe(await etagForBody(JSON.stringify(directoryPayload(), null, 2)));

    const cached = await handleBoardFeed(
      feedRequest("/directory.json", { key: KEY_A, headers: { "if-none-match": etag! } }),
      { resource: "directory", payload: directoryPayload() },
      deps,
    );
    expect(cached.status).toBe(304);
    expect(cached.headers.get("etag")).toBe(etag);
    expect(await cached.text()).toBe("");
    expect(usage).toHaveLength(2);
    expect(usage[1]).toMatchObject({ status: 304, decision: "not_modified", key_prefix: accountA.key_prefix });

    const stale = await handleBoardFeed(
      feedRequest("/directory.json", { headers: { "if-none-match": '"sha256-stale"' } }),
      { resource: "directory", payload: directoryPayload() },
      deps,
    );
    expect(stale.status).toBe(200);
    expect(stale.headers.get("etag")).toBe(etag);
  });

  it("matches weak tags, comma lists and *", () => {
    const etag = '"sha256-abc123"';
    expect(ifNoneMatchMatches(etag, etag)).toBe(true);
    expect(ifNoneMatchMatches(`W/${etag}`, etag)).toBe(true);
    expect(ifNoneMatchMatches(`"other", ${etag}`, etag)).toBe(true);
    expect(ifNoneMatchMatches("*", etag)).toBe(true);
    expect(ifNoneMatchMatches('"other"', etag)).toBe(false);
    expect(ifNoneMatchMatches(null, etag)).toBe(false);
  });
});

describe("change feed", () => {
  it("returns both resources and a cursor, then only changed resources for a cursor", async () => {
    const summaries = await currentBoardFeedSummaries();
    const initial = buildBoardChangesDoc(summaries);
    expect(initial.schema).toBe(BOARD_CHANGES_SCHEMA);
    expect(initial.resources.map((resource) => resource.id)).toEqual(["directory", "lists"]);
    expect(initial.cursor).toBe(
      `v1.${summaries.directory.etag.replace(/^"sha256-/, "").slice(0, 12)}.${summaries.lists.etag.replace(/^"sha256-/, "").slice(0, 12)}`,
    );
    expect(parseBoardFeedCursor(initial.cursor)).not.toBeNull();

    const unchanged = buildBoardChangesDoc({ ...summaries, since: initial.cursor });
    expect(unchanged.changed).toBe(false);
    expect(unchanged.sinceValid).toBe(true);
    expect(unchanged.resources).toEqual([]);

    const listsChanged = buildBoardChangesDoc({
      directory: summaries.directory,
      lists: { ...summaries.lists, etag: '"sha256-111122223333444455556666777788889999aaaabbbbccccddddeeeeffff0000"' },
      since: initial.cursor,
    });
    expect(listsChanged.changed).toBe(true);
    expect(listsChanged.sinceValid).toBe(true);
    expect(listsChanged.resources.map((resource) => resource.id)).toEqual(["lists"]);

    const unknown = buildBoardChangesDoc({ ...summaries, since: "v1.not-a-cursor" });
    expect(unknown.changed).toBe(true);
    expect(unknown.sinceValid).toBe(false);
    expect(unknown.resources.map((resource) => resource.id)).toEqual(["directory", "lists"]);
  });

  it("serves the change feed over HTTP, supports If-None-Match, and rows usage per key", async () => {
    const { deps, usage } = makeDeps();
    const first = await handleBoardChanges(feedRequest("/api/board/changes", { key: KEY_B }), deps);
    expect(first.status).toBe(200);
    expect(first.headers.get("x-board-feed-resource")).toBe("changes");
    const body = await first.json();
    expect(body.schema).toBe(BOARD_CHANGES_SCHEMA);
    expect(body.resources.map((resource: { id: string }) => resource.id)).toEqual(["directory", "lists"]);
    const etag = first.headers.get("etag")!;
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({ account_id: accountB.id, key_prefix: accountB.key_prefix, path: "/api/board/changes" });

    const unchanged = await handleBoardChanges(
      feedRequest(`/api/board/changes?since=${encodeURIComponent(body.cursor)}`, { key: KEY_B }),
      deps,
    );
    expect(unchanged.status).toBe(200);
    const unchangedBody = await unchanged.json();
    expect(unchangedBody.changed).toBe(false);
    expect(unchangedBody.resources).toEqual([]);

    const notModified = await handleBoardChanges(
      feedRequest("/api/board/changes", { headers: { "if-none-match": etag } }),
      deps,
    );
    expect(notModified.status).toBe(304);

    const route = await changesGet(feedRequest("/api/board/changes"));
    expect(route.status).toBe(200);
  });

  it("the change-feed ETags equal the ETags the directory and lists routes serve", async () => {
    const summaries = await currentBoardFeedSummaries();
    const directory = await directoryGet(feedRequest("/directory.json"));
    const lists = await listsGet(feedRequest("/lists.json"));
    expect(directory.headers.get("etag")).toBe(summaries.directory.etag);
    expect(lists.headers.get("etag")).toBe(summaries.lists.etag);
  });
});

describe("per-key usage endpoint", () => {
  it("requires a key, scopes rows to the account, and records the usage read per key", async () => {
    const { deps, usage } = makeDeps();
    const anonymous = await handleBoardUsage(feedRequest("/api/board/usage"), deps);
    expect(anonymous.status).toBe(401);
    expect(await anonymous.json()).toMatchObject({ error: "api_key_required" });

    const seeded: BoardFeedUsageRecord = {
      account_id: accountA.id,
      key_prefix: accountA.key_prefix,
      path: "/directory.json",
      method: "GET",
      status: 200,
      decision: "keyed",
      occurred_at: new Date(NOW - 1000).toISOString(),
    };
    usage.push(seeded);

    const res = await handleBoardUsage(feedRequest("/api/board/usage", { key: KEY_A }), deps);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.schema).toBe("x402-board-usage/v1");
    expect(body.account).toMatchObject({ id: accountA.id, key_prefix: accountA.key_prefix, claimed: false });
    expect(body.rows).toEqual([seeded]);
    expect(body.count).toBe(1);
    expect(usage).toHaveLength(2);
    expect(usage[1]).toMatchObject({ account_id: accountA.id, key_prefix: accountA.key_prefix, path: "/api/board/usage" });

    const otherKey = await handleBoardUsage(feedRequest("/api/board/usage", { key: KEY_B }), deps);
    const otherBody = await otherKey.json();
    expect(otherBody.rows).toEqual([]);
  });
});
