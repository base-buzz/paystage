import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { readLoopResearch } from "@/lib/admin-loop";

/**
 * The loop API `/research` reader (#1649/#1650). The contract it must not break:
 *
 *  - an absent source is `null` with a named error, never a zero;
 *  - a present-but-empty source is a measured zero;
 *  - no token is `not_configured`, not an empty queue;
 *  - a 401/403 is `forbidden` and anything else non-OK is `unreachable`.
 */

const PAYLOAD = {
  generated_at: "2026-12-18T12:00:00.000Z",
  ok: false,
  sources: {
    queue: { path: "docs/research-backlog.md", ok: true, updated_at: "2026-12-18T11:30:00.000Z", error: null },
    claims: { table: "loop.research_claims", ok: false, updated_at: null, error: "missing source loop.research_claims" },
  },
  queue: {
    source: "docs/research-backlog.md",
    available: true,
    error: null,
    updated_at: "2026-12-18T11:30:00.000Z",
    status_counts: { answered: 2, queued: 3, unset: 1, blocked: 1, total: 7 },
    queued: [
      { id: "R3", subject: "a pickable subject", lever: "T", gate: "none", gate_detail: "none", pickable: true },
      { id: "R4", subject: "a money-gated subject", lever: "T", gate: "money", gate_detail: "**money** — costs $0.002", pickable: false },
    ],
  },
  claims: {
    source: "loop.research_claims",
    available: false,
    error: "missing source loop.research_claims",
    totals: null,
    last_claimed_at: null,
    last_answered_at: null,
    last_update: null,
  },
  errors: [{ source: "loop.research_claims", error: "missing source loop.research_claims" }],
};

function stubFetch(status: number, body: unknown = PAYLOAD) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("readLoopResearch", () => {
  it("is not_configured without a URL and token, and fetches nothing", async () => {
    vi.stubEnv("LOOP_API_URL", "");
    vi.stubEnv("LOOP_API_TOKEN", "");
    const fetchMock = stubFetch(200);
    expect(await readLoopResearch()).toEqual({ ok: false, reason: "not_configured" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reads GET /research behind the bearer token", async () => {
    vi.stubEnv("LOOP_API_URL", "https://loop.example/");
    vi.stubEnv("LOOP_API_TOKEN", "t");
    const fetchMock = stubFetch(200);
    await readLoopResearch();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://loop.example/research");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer t");
  });

  it("keeps an absent source null with its named error and a present source's counts", async () => {
    vi.stubEnv("LOOP_API_URL", "https://loop.example");
    vi.stubEnv("LOOP_API_TOKEN", "t");
    stubFetch(200);
    const read = await readLoopResearch();
    if (!read.ok) throw new Error("expected an ok read");
    expect(read.queue.statusCounts).toEqual({ answered: 2, queued: 3, unset: 1, blocked: 1, total: 7 });
    expect(read.queue.queued?.map((row) => row.id)).toEqual(["R3", "R4"]);
    expect(read.queue.queued?.[1]?.gate).toBe("money");
    expect(read.queue.source.name).toBe("docs/research-backlog.md");
    expect(read.queue.source.updatedAt).toBe("2026-12-18T11:30:00.000Z");
    // The claims table could not be read: null totals, never zero, and the error is carried.
    expect(read.claims.totals).toBeNull();
    expect(read.claims.source.name).toBe("loop.research_claims");
    expect(read.claims.source.ok).toBe(false);
    expect(read.errors).toEqual([{ source: "loop.research_claims", error: "missing source loop.research_claims" }]);
  });

  it("keeps a present-but-empty claims table as measured zeros", async () => {
    vi.stubEnv("LOOP_API_URL", "https://loop.example");
    vi.stubEnv("LOOP_API_TOKEN", "t");
    stubFetch(200, {
      ...PAYLOAD,
      errors: [],
      claims: {
        source: "loop.research_claims",
        available: true,
        error: null,
        totals: { total: 0, answered: 0, open: 0, running: 0, reclaimed: 0 },
        last_claimed_at: null,
        last_answered_at: null,
        last_update: null,
      },
    });
    const read = await readLoopResearch();
    if (!read.ok) throw new Error("expected an ok read");
    expect(read.claims.totals).toEqual({ total: 0, answered: 0, open: 0, running: 0, reclaimed: 0 });
  });

  it("names forbidden and unreachable instead of returning an empty queue", async () => {
    vi.stubEnv("LOOP_API_URL", "https://loop.example");
    vi.stubEnv("LOOP_API_TOKEN", "t");
    stubFetch(401);
    expect(await readLoopResearch()).toEqual({ ok: false, reason: "forbidden" });
    stubFetch(500);
    expect(await readLoopResearch()).toEqual({ ok: false, reason: "unreachable" });
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect(await readLoopResearch()).toEqual({ ok: false, reason: "unreachable" });
  });
});
