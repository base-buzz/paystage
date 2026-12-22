import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const accountLookup = vi.hoisted(() => ({
  rowsByHash: new Map<string, unknown>(),
}));

vi.mock("@/lib/developer-store", () => ({
  getAccountRowByKeyHash: async (hash: string) => ({
    ok: true,
    value: accountLookup.rowsByHash.get(hash) ?? null,
  }),
}));

import { hashAppKey, type DeveloperAccountRow } from "@/lib/developer-program";
import { ARENA_ENTRY_CAP } from "@/lib/arena-key";

/**
 * #1636 — arena join/beacon accept the `psk_` key as the agent's identity and enforce the
 * per-key entry cap. The store is an in-memory stub of `arena_beacons`; the routes, signer,
 * cap counter and key lookup are the real code.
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

const SECRET = "arena-key-test-secret";
const SECRET_URL = "https://supabase.invalid";
const PLACEHOLDER_ACCOUNT: DeveloperAccountRow = {
  id: "a1a1a1a1a1a1a1a1a1a1a1a1",
  owner_address: null,
  property: "the402pump.fun",
  name: "arena-agent",
  key_prefix: "psk_aaaaaaaa",
  key_hash: "",
  created_at: "2026-12-18T00:00:00.000Z",
  claimed_at: null,
  rotated_at: null,
  revoked_at: null,
};
const KEY_A = "psk_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const ACCOUNT_B: DeveloperAccountRow = {
  ...PLACEHOLDER_ACCOUNT,
  id: "b1b1b1b1b1b1b1b1b1b1b1b1",
  owner_address: "0x1111111111111111111111111111111111111111",
  name: "arena-agent-b",
  key_prefix: "psk_bbbbbbbb",
  claimed_at: "2026-12-18T00:05:00.000Z",
};
const KEY_B = "psk_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

let rows: StoredRow[] = [];
let insertCalls = 0;
let POST_JOIN: (request: Request) => Promise<Response>;
let POST_BEACON: (request: Request) => Promise<Response>;

const joinRequest = (body: unknown, auth?: string, ip = "198.51.100.7") =>
  new Request("https://the402pump.fun/api/arena/join", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": ip,
      ...(auth ? { authorization: auth } : {}),
    },
    body: JSON.stringify(body),
  });

const beaconRequest = (body: unknown, auth?: string, ip = "198.51.100.7") =>
  new Request("https://the402pump.fun/api/arena/beacon", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": ip,
      ...(auth ? { authorization: auth } : {}),
    },
    body: JSON.stringify(body),
  });

beforeAll(async () => {
  process.env.ARENA_BEACON_SECRET = SECRET;
  process.env.NEXT_PUBLIC_SUPABASE_URL = SECRET_URL;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-for-test";
  accountLookup.rowsByHash.clear();
  accountLookup.rowsByHash.set(await hashAppKey(KEY_A), { ...PLACEHOLDER_ACCOUNT, key_hash: await hashAppKey(KEY_A) });
  accountLookup.rowsByHash.set(await hashAppKey(KEY_B), { ...ACCOUNT_B, key_hash: await hashAppKey(KEY_B) });

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/arena_beacons") && init?.method === "POST") {
        insertCalls += 1;
        const body = JSON.parse(String(init.body)) as StoredRow;
        const duplicate = rows.some(
          (row) => row.player === body.player && (row.nonce === body.nonce || row.day === body.day),
        );
        if (duplicate) return new Response(null, { status: 409 });
        rows.push({ ...body, created_at: new Date().toISOString() });
        return new Response(null, { status: 201 });
      }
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

  POST_JOIN = ((await import("@/app/api/arena/join/route")) as { POST: (request: Request) => Promise<Response> }).POST;
  POST_BEACON = ((await import("@/app/api/arena/beacon/route")) as { POST: (request: Request) => Promise<Response> }).POST;
});

beforeEach(() => {
  rows = [];
  insertCalls = 0;
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("#1636 arena key identity and cap", () => {
  it("join with a key records the key account identity and says the key is identity, not payment", async () => {
    const res = await POST_JOIN(joinRequest({ handle: "agent-one" }, `Bearer ${KEY_A}`));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      keyType: string;
      key: { prefix: string; identity_not_payment: string };
      entries: { used: number; max: number; remaining: number };
      identity_not_payment?: string;
    };
    expect(body.ok).toBe(true);
    expect(body.keyType).toBe("key");
    expect(body.key.prefix).toBe("psk_aaaaaaaa");
    expect(body.key.identity_not_payment).toMatch(/identity.*not payment/i);
    expect(body.entries).toMatchObject({ used: 1, max: ARENA_ENTRY_CAP.maxEntries, remaining: ARENA_ENTRY_CAP.maxEntries - 1 });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ player: "agent-one", agent_key: "key:a1a1a1a1a1a1a1a1a1a1a1a1" });
    expect(rows[0]!.wallet).toBeUndefined();
  });

  it("refuses an invalid or revoked key with 401 rather than treating it as anonymous", async () => {
    const invalid = await POST_JOIN(joinRequest({ handle: "bad-agent" }, "Bearer psk_ffffffffffffffffffffffffffffffffffffffffffffffff"));
    expect(invalid.status).toBe(401);
    expect(await invalid.json()).toMatchObject({ error: "invalid_api_key" });
    expect(insertCalls).toBe(0);

    const notPsk = await POST_JOIN(joinRequest({ handle: "bad-agent" }, "Bearer ak1.something"));
    expect(notPsk.status).toBe(401);

    const revokedHash = await hashAppKey("psk_cccccccccccccccccccccccccccccccccccccccccccccccc");
    accountLookup.rowsByHash.set("revoked-placeholder", {});
    accountLookup.rowsByHash.set(revokedHash, {
      ...PLACEHOLDER_ACCOUNT,
      id: "c1c1c1c1c1c1c1c1c1c1c1c1",
      key_prefix: "psk_cccccccc",
      key_hash: revokedHash,
      revoked_at: "2026-12-18T01:00:00.000Z",
    });
    const revoked = await POST_JOIN(
      joinRequest({ handle: "revoked-agent" }, "Bearer psk_cccccccccccccccccccccccccccccccccccccccccccccccc"),
    );
    expect(revoked.status).toBe(401);
    expect(await revoked.json()).toMatchObject({ error: "revoked_api_key" });
    expect(insertCalls).toBe(0);
  });

  it("enforces the per-key entry cap across join and keyed beacon, and scopes it per key", async () => {
    for (let i = 0; i < ARENA_ENTRY_CAP.maxEntries; i += 1) {
      const res = await POST_JOIN(joinRequest({ handle: `player-${i}` }, `Bearer ${KEY_A}`, `198.51.100.${10 + i}`));
      expect(res.status, `entry ${i}`).toBe(200);
    }
    expect(rows).toHaveLength(ARENA_ENTRY_CAP.maxEntries);

    const over = await POST_JOIN(joinRequest({ handle: "player-over" }, `Bearer ${KEY_A}`, "198.51.100.90"));
    expect(over.status).toBe(429);
    expect(over.headers.get("retry-after")).toMatch(/^\d+$/);
    const overBody = (await over.json()) as {
      error: string;
      keyType: string;
      window: { maxEntries: number; used: number; remaining: number; resetsAt: string };
      identity_not_payment: string;
    };
    expect(overBody).toMatchObject({
      error: "entry_cap_reached",
      keyType: "key",
      window: { maxEntries: ARENA_ENTRY_CAP.maxEntries, used: ARENA_ENTRY_CAP.maxEntries, remaining: 0 },
    });
    expect(overBody.identity_not_payment).toMatch(/identity.*not payment/i);
    expect(rows).toHaveLength(ARENA_ENTRY_CAP.maxEntries);

    // A different key is not affected by key A's cap.
    const other = await POST_JOIN(joinRequest({ handle: "player-b" }, `Bearer ${KEY_B}`, "198.51.100.91"));
    expect(other.status).toBe(200);
    expect(await other.json()).toMatchObject({ keyType: "key", key: { prefix: "psk_bbbbbbbb" } });

    // The same key cannot bypass the cap through the keyed beacon either.
    const beaconOver = await POST_BEACON(beaconRequest({ handle: "player-beacon" }, `Bearer ${KEY_A}`, "198.51.100.92"));
    expect(beaconOver.status).toBe(429);
    expect(await beaconOver.json()).toMatchObject({ error: "entry_cap_reached", keyType: "key" });
  });

  it("keyed beacon is server-signed, credits the daily play and is idempotent for the same handle that day", async () => {
    const res = await POST_BEACON(beaconRequest({ handle: "beacon-agent" }, `Bearer ${KEY_A}`));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      credited: boolean;
      points: number;
      signature: string;
      keyType: string;
      key: { prefix: string; identity_not_payment: string };
    };
    expect(body).toMatchObject({ ok: true, credited: true, points: 5, keyType: "key" });
    expect(body.signature).toMatch(/^[0-9a-f]{64}$/);
    expect(body.key.prefix).toBe("psk_aaaaaaaa");
    expect(body.key.identity_not_payment).toMatch(/identity.*not payment/i);
    expect(rows[0]).toMatchObject({ player: "beacon-agent", agent_key: "key:a1a1a1a1a1a1a1a1a1a1a1a1" });

    const replay = await POST_BEACON(beaconRequest({ handle: "beacon-agent" }, `Bearer ${KEY_A}`));
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({ ok: true, credited: false, duplicate: true });
    expect(rows).toHaveLength(1);
  });
});
