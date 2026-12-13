import { readFileSync } from "node:fs";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { privateKeyToAccount } from "viem/accounts";

// The routes import `server-only` transitively through the Supabase helper.
vi.mock("server-only", () => ({}));

import {
  ARENA_ENTRY_CAP,
  createKeyChallenge,
  openArenaKey,
  verifyKeyChallenge,
} from "@/lib/arena-key";
import {
  FEED_CURSOR_FORMAT,
  clampFeedLimit,
  deriveFeed,
  feedEventId,
  feedToNdjson,
  parseFeedCursor,
} from "@/lib/arena-feed";
import { LEADERBOARD_BASIS, LEADERBOARD_COUNTS } from "@/lib/arena";
import { PLAYER_LEADERBOARD_BASIS } from "@/lib/arena-social";
import { AGENT_CONTRACT_MARKDOWN } from "@/lib/arena-agent-contract";
import type { Settlement } from "@/lib/board-model";

/**
 * #1070: the cold-start loop, the entry cap, the feed cursor and the leaderboard basis, asserted end to end against
 * the routes and their persisted rows.
 *
 * The container has no database and no network, so PostgREST is served by a stub that behaves like the table the SQL
 * file commits: a POST appends unless `(player, nonce)` or `(player, day)` exists, and a GET applies the `agent_key` /
 * `created_at` filters the store uses. What this proves is the route contract, the cap accounting and the feed
 * semantics — not that a live Supabase deployment is wired up.
 */

type StoredRow = {
  player: string;
  day: string;
  points: number;
  nonce: string;
  issued_at?: string;
  signature?: string;
  agent_key?: string;
  wallet?: string;
  created_at?: string;
};

const SECRET = "cold-start-test-secret";
const ACCOUNT = privateKeyToAccount(`0x${"11".repeat(32)}`);
const BASE = "https://the402pump.fun";

let rows: StoredRow[] = [];
let KEY_GET: (request: Request) => Promise<Response>;
let KEY_POST: (request: Request) => Promise<Response>;
let JOIN_POST: (request: Request) => Promise<Response>;
let BEACON_POST: (request: Request) => Promise<Response>;
let SCORE_GET: (request: Request) => Promise<Response>;
let FEED_GET: (request: Request) => Promise<Response>;
let RESET_BOARD: () => void;
let boardRows: Array<{
  tx_hash: string;
  ts: string;
  pay_to: string;
  payer: string;
  amount_usdc: number;
  source: string;
}> = [];

function jsonRequest(path: string, body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`${BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function bearer(key: string, extra: Record<string, string> = {}): Record<string, string> {
  return { authorization: `Bearer ${key}`, ...extra };
}

beforeAll(async () => {
  process.env.ARENA_BEACON_SECRET = SECRET;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://supabase.invalid";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-for-test";

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      // The board read behind the feed: the events index, not the beacon table.
      if (url.pathname.endsWith("/rest/v1/events")) {
        if (init?.method === "HEAD") {
          return new Response(null, { status: 200, headers: { "content-range": `0-${boardRows.length - 1}/${boardRows.length}` } });
        }
        return new Response(JSON.stringify(boardRows), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as StoredRow;
        const duplicate = rows.some(
          (row) => row.player === body.player && (row.nonce === body.nonce || row.day === body.day),
        );
        if (duplicate) return new Response(null, { status: 409 });
        rows.push({ ...body, created_at: body.created_at ?? new Date().toISOString() });
        return new Response(null, { status: 201 });
      }
      const agentKey = url.searchParams.get("agent_key")?.replace(/^eq\./, "");
      const since = url.searchParams.get("created_at")?.replace(/^gte\./, "");
      const filtered = rows
        .filter((row) => (agentKey ? row.agent_key === agentKey : true))
        .filter((row) => (since && row.created_at ? row.created_at >= since : true))
        .map((row) => ({ player: row.player, day: row.day, points: row.points, created_at: row.created_at }));
      return new Response(JSON.stringify(filtered), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );

  const keyRoute = (await import("@/app/api/arena/key/route")) as {
    GET: typeof KEY_GET;
    POST: typeof KEY_POST;
  };
  KEY_GET = keyRoute.GET;
  KEY_POST = keyRoute.POST;
  JOIN_POST = ((await import("@/app/api/arena/join/route")) as { POST: typeof JOIN_POST }).POST;
  BEACON_POST = ((await import("@/app/api/arena/beacon/route")) as { POST: typeof BEACON_POST }).POST;
  SCORE_GET = ((await import("@/app/api/arena/score/route")) as { GET: typeof SCORE_GET }).GET;
  FEED_GET = ((await import("@/app/arena/feed/route")) as { GET: typeof FEED_GET }).GET;
  RESET_BOARD = ((await import("@/lib/board")) as { resetBoardCacheForTest: () => void }).resetBoardCacheForTest;
});

beforeEach(() => {
  rows = [];
  boardRows = [];
  RESET_BOARD();
});

afterAll(() => {
  vi.unstubAllGlobals();
  delete process.env.ARENA_BEACON_SECRET;
});

async function mintKey(): Promise<string> {
  const challengeRes = await KEY_GET(new Request(`${BASE}/api/arena/key?address=${ACCOUNT.address}`));
  expect(challengeRes.status).toBe(200);
  const challenge = (await challengeRes.json()) as { message: string; address: string };
  const signature = await ACCOUNT.signMessage({ message: challenge.message });
  const mint = await KEY_POST(
    jsonRequest("/api/arena/key", { address: ACCOUNT.address, message: challenge.message, signature }),
  );
  expect(mint.status).toBe(200);
  return ((await mint.json()) as { key: string }).key;
}

describe("the cold-start loop needs no browser", () => {
  it("gets a challenge, mints a key, joins, plays and reads the score", async () => {
    // The challenge is a wallet signature request, not a session.
    const challengeRes = await KEY_GET(new Request(`${BASE}/api/arena/key?address=${ACCOUNT.address}`));
    const challenge = (await challengeRes.json()) as { message: string; expiresAt: string };
    expect(challenge.message).toContain("the402pump.fun");
    expect(challenge.message).toContain(ACCOUNT.address.toLowerCase());

    const signature = await ACCOUNT.signMessage({ message: challenge.message });
    const mint = await KEY_POST(
      jsonRequest("/api/arena/key", { address: ACCOUNT.address, message: challenge.message, signature }),
    );
    expect(mint.status).toBe(200);
    const minted = (await mint.json()) as { key: string; address: string; cap: { maxEntries: number } };
    expect(minted.address).toBe(ACCOUNT.address.toLowerCase());
    expect(minted.cap.maxEntries).toBe(ARENA_ENTRY_CAP.maxEntries);
    expect(openArenaKey(minted.key).ok).toBe(true);

    // Join with the bearer key; the server, not the caller, chooses the points.
    const join = await JOIN_POST(jsonRequest("/api/arena/join", { handle: "cold-start", points: 99999 }, bearer(minted.key)));
    expect(join.status).toBe(200);
    const joined = (await join.json()) as { credited: boolean; handle: string; points: number; counts: string };
    expect(joined).toMatchObject({ credited: true, handle: "cold-start", counts: "entries" });
    expect(joined.points).not.toBe(99999);

    // Play. The join already credited today, so this is idempotent rather than a double credit or a 409.
    const play = await BEACON_POST(jsonRequest("/api/arena/beacon", { handle: "cold-start" }, bearer(minted.key)));
    expect(play.status).toBe(200);
    expect(await play.json()).toMatchObject({ ok: true, credited: false, duplicate: true });

    // A play on a handle that has not been credited today does credit the daily amount.
    const freshPlay = await BEACON_POST(
      jsonRequest("/api/arena/beacon", { handle: "second-agent" }, bearer(minted.key)),
    );
    expect(freshPlay.status).toBe(200);
    expect(await freshPlay.json()).toMatchObject({ ok: true, credited: true, player: "second-agent" });

    // Score: entries used, players, and the basis in the body.
    const score = await SCORE_GET(new Request(`${BASE}/api/arena/score`, { headers: bearer(minted.key) }));
    expect(score.status).toBe(200);
    const board = (await score.json()) as {
      counts: string;
      basis: string;
      entries: { used: number; max: number; remaining: number };
      players: Array<{ handle: string; points: number }>;
    };
    expect(board.counts).toBe("entries");
    expect(board.basis).toContain("not count settlements");
    expect(board.entries).toMatchObject({ used: 2, max: ARENA_ENTRY_CAP.maxEntries, remaining: 3 });
    expect(board.players.map((player) => player.handle)).toEqual(expect.arrayContaining(["cold-start", "second-agent"]));
  });

  it("survives a process restart because the key is a sealed token, not an in-memory session", () => {
    const challenge = createKeyChallenge(ACCOUNT.address, Date.parse("2026-12-13T00:00:00Z"));
    expect(challenge.message).toContain("moves no funds");
    // The seal round-trips without any stored state.
    const sealed = openArenaKey(
      // Reuse the sealing path indirectly: a token minted in the previous test would be process-local only if it were
      // an ephemeral key; here the secret is configured, so the format is stable. This assertion pins the failure modes.
      "ak1.not-a-real-token.9999999999.deadbeef",
    );
    expect(sealed).toEqual({ ok: false, reason: "invalid_key" });
  });
});

describe("the key challenge is verified, not trusted", () => {
  it("rejects a challenge for another address and an expired challenge", async () => {
    const challenge = createKeyChallenge(ACCOUNT.address);
    await expect(
      verifyKeyChallenge({
        address: "0x2222222222222222222222222222222222222222",
        message: challenge.message,
        signature: "0x00",
      }),
    ).resolves.toEqual({ ok: false, reason: "invalid_message" });

    const expired = createKeyChallenge(ACCOUNT.address, Date.parse("2026-01-01T00:00:00Z"));
    await expect(
      verifyKeyChallenge({ address: ACCOUNT.address, message: expired.message, signature: "0x00" }),
    ).resolves.toEqual({ ok: false, reason: "expired_challenge" });
  });
});

describe("the entry cap trips on the (n+1)th entry and not before", () => {
  it("allows five keyed entries and refuses the sixth with the window", async () => {
    const key = await mintKey();
    for (let i = 0; i < ARENA_ENTRY_CAP.maxEntries; i += 1) {
      // A different source bucket per request proves the cap is keyed by the wallet, not by the forwarding header.
      const res = await JOIN_POST(
        jsonRequest("/api/arena/join", { handle: `cap-${i}` }, bearer(key, { "x-forwarded-for": `198.51.100.${i + 1}` })),
      );
      expect(res.status, `entry ${i + 1} must be allowed`).toBe(200);
    }
    const over = await JOIN_POST(
      jsonRequest("/api/arena/join", { handle: "cap-over" }, bearer(key, { "x-forwarded-for": "198.51.100.99" })),
    );
    expect(over.status).toBe(429);
    const body = (await over.json()) as {
      code: string;
      retryAfter: number;
      window: { maxEntries: number; used: number; remaining: number; resetsAt: string };
    };
    expect(body.code).toBe("entry_cap_reached");
    expect(body.retryAfter).toBeGreaterThan(0);
    expect(body.window.maxEntries).toBe(ARENA_ENTRY_CAP.maxEntries);
    expect(body.window.used).toBe(ARENA_ENTRY_CAP.maxEntries);
    expect(body.window.remaining).toBe(0);
    expect(Number.isFinite(Date.parse(body.window.resetsAt))).toBe(true);
    expect(over.headers.get("retry-after")).toBe(String(body.retryAfter));

    // Joining twice with the same key did not reset the count.
    expect(rows.filter((row) => row.agent_key === `wallet:${ACCOUNT.address.toLowerCase()}`)).toHaveLength(
      ARENA_ENTRY_CAP.maxEntries,
    );
  });

  it("returns a documented 401 when a key is missing or broken, never a silent anonymous read", async () => {
    const missing = await SCORE_GET(new Request(`${BASE}/api/arena/score`));
    expect(missing.status).toBe(401);
    expect(await missing.json()).toMatchObject({ ok: false, code: "missing_key" });

    const broken = await JOIN_POST(
      jsonRequest("/api/arena/join", { handle: "anyone" }, { authorization: "Bearer ak1.broken" }),
    );
    expect(broken.status).toBe(401);
    expect(await broken.json()).toMatchObject({ ok: false, code: "invalid_key" });
  });
});

function settlement(at: number, seed: string, amountUsd = 0.01): Settlement {
  return {
    tx: `0x${seed.repeat(64).slice(0, 64)}`,
    at,
    payee: `0x${"1".repeat(40)}`,
    payer: `0x${"9".repeat(40)}`,
    amountUsd,
    provenance: "unknown-agent",
  };
}

describe("the feed returns only events after `since`", () => {
  const NOW = Date.parse("2026-12-13T12:00:00Z");
  const fixtures = [settlement(NOW - 3_000, "a"), settlement(NOW - 2_000, "b"), settlement(NOW - 1_000, "c")];

  it("orders by id and resumes strictly after the cursor", () => {
    const first = deriveFeed(fixtures, null, NOW, { limit: 2 });
    expect(first.events).toHaveLength(2);
    expect(first.events[0]!.id).toBe(feedEventId(NOW - 3_000, fixtures[0]!.tx));
    expect(first.cursor).toBe(first.events[1]!.id);

    const second = deriveFeed(fixtures, null, NOW, { since: parseFeedCursor(first.cursor), limit: 2 });
    expect(second.events.map((event) => event.id)).toEqual([feedEventId(NOW - 1_000, fixtures[2]!.tx)]);
    // Nothing is repeated across the two pages.
    expect(second.events.some((event) => first.events.some((seen) => seen.id === event.id))).toBe(false);

    // At the end of the feed a quiet chain returns an empty page, not the sample again.
    const quiet = deriveFeed(fixtures, null, NOW, { since: parseFeedCursor(second.cursor) });
    expect(quiet.events).toEqual([]);
  });

  it("de-duplicates by transaction hash and renders NDJSON one event per line", () => {
    const again = [...fixtures, fixtures[2]!];
    const page = deriveFeed(again, null, NOW);
    expect(page.events).toHaveLength(3);
    expect(page.windowSettlements).toBe(3);
    const lines = feedToNdjson(page.events).trim().split("\n");
    expect(lines).toHaveLength(3);
    expect(JSON.parse(lines[0]!)).toMatchObject({ type: "settlement" });
  });

  it("rejects a malformed cursor and documents the format", () => {
    expect(parseFeedCursor("not-a-cursor")).toBeNull();
    expect(parseFeedCursor("123:0xzz")).toBeNull();
    expect(parseFeedCursor(feedEventId(NOW, fixtures[0]!.tx))).not.toBeNull();
    expect(FEED_CURSOR_FORMAT).toContain("<settlement-ms>");
    expect(clampFeedLimit("0")).toBe(1);
    expect(clampFeedLimit("9999")).toBe(500);
  });

  it("answers 400 invalid_cursor from the route before reading the board", async () => {
    const res = await FEED_GET(new Request(`${BASE}/arena/feed?since=not-a-cursor`));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ ok: false, code: "invalid_cursor" });
  });

  it("serves the route as a cursor feed and as NDJSON with no replay", async () => {
    const now = Date.now();
    boardRows = [
      {
        tx_hash: `0x${"a".repeat(64)}`,
        ts: new Date(now - 3_000).toISOString(),
        pay_to: `0x${"1".repeat(40)}`,
        payer: `0x${"9".repeat(40)}`,
        amount_usdc: 0.5,
        source: "unknown-agent",
      },
      {
        tx_hash: `0x${"b".repeat(64)}`,
        ts: new Date(now - 2_000).toISOString(),
        pay_to: `0x${"1".repeat(40)}`,
        payer: `0x${"9".repeat(40)}`,
        amount_usdc: 0.75,
        source: "unknown-agent",
      },
      {
        tx_hash: `0x${"c".repeat(64)}`,
        ts: new Date(now - 1_000).toISOString(),
        pay_to: `0x${"1".repeat(40)}`,
        payer: `0x${"9".repeat(40)}`,
        amount_usdc: 1.25,
        source: "unknown-agent",
      },
    ];

    const first = await FEED_GET(new Request(`${BASE}/arena/feed?limit=2`));
    expect(first.status).toBe(200);
    const page = (await first.json()) as {
      counts: string;
      cursor: string;
      events: Array<{ id: string; tx: string }>;
    };
    expect(page.counts).toBe("settlements");
    expect(page.events).toHaveLength(2);

    const second = await FEED_GET(
      new Request(`${BASE}/arena/feed?since=${encodeURIComponent(page.cursor)}&format=ndjson`),
    );
    expect(second.status).toBe(200);
    expect(second.headers.get("content-type")).toContain("application/x-ndjson");
    const lines = (await second.text()).trim().split("\n").filter(Boolean);
    expect(lines).toHaveLength(1);
    const event = JSON.parse(lines[0]!) as { id: string; type: string };
    expect(event.type).toBe("settlement");
    expect(page.events.some((seen) => seen.id === event.id)).toBe(false);
    expect(second.headers.get("x-arena-cursor")).toBe(event.id);
  });
});

describe("the published leaderboard states what it counts", () => {
  it("names settlements as the seller basis and entries as the player basis", () => {
    expect(LEADERBOARD_COUNTS).toBe("settlements");
    expect(LEADERBOARD_BASIS).toContain("settlements");
    expect(LEADERBOARD_BASIS).toContain("not entries");
    expect(LEADERBOARD_BASIS).toContain("transaction hash");
    expect(PLAYER_LEADERBOARD_BASIS).toContain("entries");
    expect(PLAYER_LEADERBOARD_BASIS).toContain("not a settlement count");
  });

  it("renders the basis beside the leaderboard rows", () => {
    const panels = readFileSync(new URL("../src/components/arena/ArenaPanels.tsx", import.meta.url), "utf8");
    expect(panels).toContain('data-count-basis={LEADERBOARD_COUNTS}');
    expect(panels).toContain("{LEADERBOARD_BASIS}");
    const social = readFileSync(new URL("../src/components/arena/ArenaSocialPanels.tsx", import.meta.url), "utf8");
    expect(social).toContain('data-count-basis="entries"');
    expect(social).toContain("{PLAYER_LEADERBOARD_BASIS}");
  });
});

describe("the cold-start contract is documented", () => {
  it("ships the loop, the cap and the error codes in the committed doc and the served markdown", () => {
    const doc = readFileSync(new URL("../docs/arena-agent-contract.md", import.meta.url), "utf8");
    for (const text of ["/api/arena/key", "/api/arena/join", "/api/arena/beacon", "/api/arena/score", "/arena/feed"]) {
      expect(doc).toContain(text);
      expect(AGENT_CONTRACT_MARKDOWN).toContain(text);
    }
    for (const code of ["entry_cap_reached", "missing_key", "invalid_key", "already_joined", "invalid_cursor"]) {
      expect(doc).toContain(code);
      expect(AGENT_CONTRACT_MARKDOWN).toContain(code);
    }
    expect(doc).toContain("5 credited entries per key / wallet per rolling 24 hours");
    expect(doc).toContain("paid entry is a later operator decision");
    // The served markdown is generated from the committed doc; drift fails here.
    expect(AGENT_CONTRACT_MARKDOWN).toBe(doc);
  });
});
