import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { signBeacon, utcDay, type BeaconPayload } from "@/lib/beacon";

/**
 * The route's contract, not just the HMAC: a replay must answer **409** and must not write a second row, and a
 * malformed or stale packet must not reach the table at all. The database uniqueness constraint is the real gate in
 * production; here the stub PostgREST returns 409 on the second insert so the route's mapping is what is tested.
 */

const SECRET = "route-test-secret";
const URL = "https://the402pump.fun/api/arena/beacon";

type Post = (request: Request) => Promise<Response>;

let post: Post;
let insertCalls = 0;
let responseFor: (n: number) => Response;

function packet(over: Partial<BeaconPayload> = {}) {
  const body: BeaconPayload = {
    player: "ada",
    day: utcDay(Date.now()),
    points: 25,
    nonce: "route-nonce-0123456789",
    ...over,
  };
  return { ...body, signature: signBeacon(body, SECRET) };
}

function request(body: unknown): Request {
  return new Request(URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeAll(async () => {
  process.env.ARENA_BEACON_SECRET = SECRET;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://supabase.invalid";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-for-test";
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      insertCalls += 1;
      return responseFor(insertCalls);
    }),
  );
  ({ POST: post } = (await import("@/app/api/arena/beacon/route")) as { POST: Post });
});

beforeEach(() => {
  insertCalls = 0;
  responseFor = () => new Response(null, { status: 201 });
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("POST /api/arena/beacon", () => {
  it("credits a valid beacon once", async () => {
    const res = await post(request(packet()));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, credited: true, player: "ada", points: 25 });
    expect(insertCalls).toBe(1);
  });

  it("rejects a replayed nonce with 409 and does not credit it again", async () => {
    const body = packet();
    const first = await post(request(body));
    expect(first.status).toBe(200);

    // The second insert hits the unique constraint; PostgREST answers 409 and the route maps it to a replay.
    responseFor = () => new Response(null, { status: 409 });
    const replay = await post(request(body));
    expect(replay.status).toBe(409);
    expect(await replay.json()).toMatchObject({ ok: false, error: "replayed_nonce" });
    expect(insertCalls).toBe(2);
  });

  it("rejects a stale day before it writes anything", async () => {
    const stale = packet({ day: "2026-12-01" });
    const res = await post(request(stale));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ ok: false, error: "stale_day" });
    expect(insertCalls).toBe(0);
  });

  it("rejects a tampered packet with 401 before it writes anything", async () => {
    const body = packet();
    const res = await post(request({ ...body, points: 999 }));
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ ok: false, error: "bad_signature" });
    expect(insertCalls).toBe(0);
  });

  it("rejects malformed JSON with 400 and an oversized body with 413", async () => {
    const bad = await post(request("{"));
    expect(bad.status).toBe(400);

    const huge = await post(request("x".repeat(65_537)));
    expect(huge.status).toBe(413);
    expect(insertCalls).toBe(0);
  });

  it("fails closed when the deployment has no beacon secret", async () => {
    const saved = process.env.ARENA_BEACON_SECRET;
    delete process.env.ARENA_BEACON_SECRET;
    const res = await post(request(packet()));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ ok: false, error: "beacon_not_configured" });
    process.env.ARENA_BEACON_SECRET = saved;
  });
});
