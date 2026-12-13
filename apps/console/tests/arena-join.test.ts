import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The route imports `server-only` transitively through the Supabase helper, as the other API tests do.
vi.mock("server-only", () => ({}));

import { derivePlayerStanding, resolveArenaSigningKey, verifyArenaEntry } from "@/lib/arena-join";
import { JOIN_RATE_LIMIT, resetJoinRateLimit } from "@/lib/arena-join-rate-limit";
import {
  OPENING_ACTION_POINTS,
  OPENING_RULE,
  type BeaconRow,
  type SeasonWindow,
} from "@/lib/arena-social";

/**
 * #718: the row's done-when, asserted end to end against the route and its persisted rows.
 *
 * The container has no database and no network, so the route's PostgREST calls are served by a stub that behaves like
 * the table the SQL file commits: a POST appends a row unless `(player, nonce)` or `(player, day)` already exists
 * (409), and a GET returns the rows for one player. What that proves is the route contract, the signer, the points
 * rule and the derivation — not that a live Supabase deployment is wired up. That limitation is stated in the report.
 *
 * The three conditions the row names:
 *  1. an anonymous POST is accepted (and invalid / rate-limited POSTs are rejected);
 *  2. it credits exactly the stated opening points, with a server signature and timestamp;
 *  3. the handle and all-time rank are identical after a reload (GET again) and after the season id changes.
 */

type StoredRow = BeaconRow & {
  nonce: string;
  issued_at?: string;
  signature?: string;
  agent_key?: string;
  wallet?: string;
  created_at?: string;
};

const SECRET_URL = "https://supabase.invalid";
const RATE_HEADERS = { "x-forwarded-for": "198.51.100.7" };

const WINDOWS: readonly SeasonWindow[] = [
  { id: "season-1", name: "Season 1", startsOn: "2026-12-02", endsOn: "2026-12-31" },
  { id: "season-2", name: "Season 2", startsOn: "2027-01-01", endsOn: null },
];

let rows: StoredRow[] = [];
let insertCalls = 0;
let POST: (request: Request) => Promise<Response>;
let GET: (request: Request) => Promise<Response>;

function request(body: unknown, headers: Record<string, string> = RATE_HEADERS): Request {
  return new Request("https://the402pump.fun/api/arena/join", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function lookup(handle: string): Request {
  return new Request(`https://the402pump.fun/api/arena/join?handle=${encodeURIComponent(handle)}`, {
    method: "GET",
  });
}

beforeAll(async () => {
  delete process.env.ARENA_BEACON_SECRET;
  process.env.NEXT_PUBLIC_SUPABASE_URL = SECRET_URL;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-for-test";
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (init?.method === "POST") {
        insertCalls += 1;
        const body = JSON.parse(String(init.body)) as StoredRow;
        const duplicate = rows.some(
          (row) => row.player === body.player && (row.nonce === body.nonce || row.day === body.day),
        );
        if (duplicate) return new Response(null, { status: 409 });
        rows.push({ ...body, created_at: body.created_at ?? new Date().toISOString() });
        return new Response(null, { status: 201 });
      }
      // The join route first counts the entries this key already used (#1070), then reads the whole ladder.
      const agentKey = url.searchParams.get("agent_key")?.replace(/^eq\./, "");
      const since = url.searchParams.get("created_at")?.replace(/^gte\./, "");
      const filtered = rows.filter((row) => {
        if (agentKey && row.agent_key !== agentKey) return false;
        if (since && row.created_at && row.created_at < since) return false;
        return true;
      });
      return new Response(JSON.stringify(filtered), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  const route = (await import("@/app/api/arena/join/route")) as {
    POST: (request: Request) => Promise<Response>;
    GET: (request: Request) => Promise<Response>;
  };
  POST = route.POST;
  GET = route.GET;
});

beforeEach(() => {
  rows = [];
  insertCalls = 0;
  resetJoinRateLimit();
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("a stranger joins without an account", () => {
  it("accepts an anonymous opening entry and credits the stated rule", async () => {
    const res = await POST(request({ handle: "ada" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      credited: boolean;
      handle: string;
      points: number;
      day: string;
      season: string;
      issuedAt: string;
      signature: string;
      signer: string;
      rule: string;
    };

    expect(body).toMatchObject({
      ok: true,
      credited: true,
      handle: "ada",
      points: OPENING_ACTION_POINTS,
      season: "season-1",
      signer: "ephemeral",
      rule: OPENING_RULE,
    });
    expect(body.signature).toMatch(/^[0-9a-f]{64}$/);
    expect(Number.isFinite(Date.parse(body.issuedAt))).toBe(true);
    expect(insertCalls).toBe(1);

    // The row the server wrote carries the same server-chosen points and the stamp, not a client claim.
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ player: "ada", points: OPENING_ACTION_POINTS, issued_at: body.issuedAt });
    expect(rows[0]?.signature).toBe(body.signature);

    // The signature verifies against the key the process actually used.
    const key = resolveArenaSigningKey();
    expect(key).not.toBeNull();
    expect(
      verifyArenaEntry(
        {
          player: body.handle,
          season: body.season,
          day: body.day,
          points: body.points,
          nonce: `opening-${body.season}`,
          issuedAt: body.issuedAt,
        },
        body.signature,
        key!.key,
      ),
    ).toBe(true);
  });

  it("ignores a client-supplied points field", async () => {
    const res = await POST(request({ handle: "grace", points: 9_999 }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ handle: "grace", points: OPENING_ACTION_POINTS });
    expect(rows[0]?.points).toBe(OPENING_ACTION_POINTS);
  });

  it("does not credit the same handle's opening entry twice", async () => {
    expect((await POST(request({ handle: "ada" }))).status).toBe(200);
    const replay = await POST(request({ handle: "ada" }));
    expect(replay.status).toBe(409);
    expect(await replay.json()).toMatchObject({ ok: false, error: "already_joined" });
    expect(rows).toHaveLength(1);
  });

  it("rejects a malformed body and an invalid handle before anything is written", async () => {
    const badJson = await POST(request("{"));
    expect(badJson.status).toBe(400);
    expect(await badJson.json()).toMatchObject({ ok: false, error: "invalid_json" });

    resetJoinRateLimit();
    for (const handle of ["ada@example.com", "0x1111111111111111111111111111111111111111", "a", "", "192.168.0.1"]) {
      const res = await POST(request({ handle }));
      expect(res.status, handle).toBe(400);
      expect(await res.json()).toMatchObject({ ok: false, error: "invalid_handle" });
    }
    expect(insertCalls).toBe(0);
    expect(rows).toHaveLength(0);
  });

  it("rate-limits a source and does not write the over-limit attempt", async () => {
    for (let i = 0; i < JOIN_RATE_LIMIT.limit; i += 1) {
      const res = await POST(request({ handle: `player${i}` }));
      expect(res.status, `attempt ${i}`).toBe(200);
    }
    const limited = await POST(request({ handle: "player-over" }));
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toMatch(/^\d+$/);
    expect(await limited.json()).toMatchObject({ ok: false, error: "rate_limited" });
    expect(rows).toHaveLength(JOIN_RATE_LIMIT.limit);
  });
});

describe("the handle and all-time rank survive a reload and a season reset", () => {
  const SEED: StoredRow[] = [
    { player: "ada", day: "2026-12-09", points: OPENING_ACTION_POINTS, nonce: "opening-season-1" },
    { player: "grace", day: "2026-12-09", points: 20, nonce: "seed-grace" },
    { player: "linus", day: "2026-12-09", points: 5, nonce: "seed-linus" },
  ];

  it("returns the same handle and rank on a second read (a reload)", async () => {
    rows = [...SEED];
    const first = await GET(lookup("ada"));
    const reloaded = await GET(lookup("ada"));
    expect(first.status).toBe(200);
    expect(reloaded.status).toBe(200);
    const firstBody = await first.json();
    const reloadedBody = await reloaded.json();
    expect(reloadedBody).toEqual(firstBody);
    expect(firstBody).toMatchObject({ ok: true, handle: "ada", points: OPENING_ACTION_POINTS, rank: 2 });
    expect(insertCalls).toBe(0);
  });

  it("keeps the same all-time handle and rank when the season id changes", () => {
    const before = derivePlayerStanding(SEED, "ada", { today: "2026-12-15", windows: WINDOWS });
    const after = derivePlayerStanding(SEED, "ada", { today: "2027-01-15", windows: WINDOWS });

    expect(before).toMatchObject({ handle: "ada", rank: 2, points: OPENING_ACTION_POINTS, seasonId: "season-1" });
    expect(before.seasonRank).toBe(2);

    expect(after.handle).toBe(before.handle);
    expect(after.rank).toBe(before.rank);
    expect(after.points).toBe(before.points);
    expect(after.seasonId).toBe("season-2");
    // The new season is empty, so the season rank is absent — but the all-time rank above is not.
    expect(after.seasonRank).toBeNull();
    expect(after.seasonPoints).toBe(0);
  });
});
