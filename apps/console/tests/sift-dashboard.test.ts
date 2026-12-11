import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The page and the route import `server-only` transitively through the Supabase helper. The helper
// itself is mocked, so the test never opens a socket and never needs a real Supabase project.
vi.mock("server-only", () => ({}));

const table = vi.hoisted(() => ({ rows: [] as Array<{ host: string; score: number; updated_at: string; updated_by: string }> }));
const supabase = vi.hoisted(() => ({
  selectRowsStrict: vi.fn(),
  upsertRow: vi.fn(),
}));
vi.mock("@/lib/supabase", () => ({
  selectRowsStrict: supabase.selectRowsStrict,
  upsertRow: supabase.upsertRow,
}));

import directory from "@/lib/directory.generated.json";
import { SIWE_SESSION_COOKIE, seal } from "@/lib/siwe/session";
import ProspectsPage, { metadata } from "@/app/(admin)/sift/prospects/page";
import { POST } from "@/app/api/sift/prospects/[host]/score/route";
import {
  PROSPECTS,
  PROSPECT_SOURCES,
  SCORE_TABLE,
  mergeScores,
  parseScore,
} from "@/lib/sift-prospects";

/**
 * #668: the prospects page renders the committed rows, and the score is editable *and persists*.
 *
 * The persistence test goes through the real route and the real read path: the route writes with the
 * mocked Supabase helper, then a fresh page render reads the same row back. A test that only checked
 * the write call would not prove the reload.
 */

const OPERATOR = "0x1111111111111111111111111111111111111111";
const SECRET = "sift-dashboard-test-secret";

function sessionCookie(): Promise<string> {
  return seal(OPERATOR, 3600);
}

async function postScore(host: string, body: string, cookie?: string): Promise<Response> {
  return POST(
    new Request(`https://sift402.com/api/sift/prospects/${encodeURIComponent(host)}/score`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        ...(cookie ? { cookie: `${SIWE_SESSION_COOKIE}=${cookie}` } : {}),
      },
      body,
    }),
    { params: Promise.resolve({ host }) },
  );
}

async function renderPage(): Promise<string> {
  return renderToStaticMarkup(await ProspectsPage());
}

beforeEach(() => {
  table.rows = [];
  supabase.selectRowsStrict.mockReset();
  supabase.upsertRow.mockReset();

  supabase.selectRowsStrict.mockImplementation(async (name: string) => {
    if (name !== SCORE_TABLE) return { ok: false, reason: "unreachable" };
    return { ok: true, rows: [...table.rows] };
  });
  supabase.upsertRow.mockImplementation(async (name: string, row: Record<string, unknown>) => {
    if (name !== SCORE_TABLE) return null;
    const saved = {
      host: String(row.host),
      score: Number(row.score),
      updated_at: String(row.updated_at),
      updated_by: String(row.updated_by),
    };
    table.rows = [...table.rows.filter((existing) => existing.host !== saved.host), saved];
    return saved;
  });

  vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
  vi.stubEnv("SIFT_OPERATOR_ADDRESSES", OPERATOR);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the prospects rows are the committed catalogue", () => {
  it("has one prospect per catalogue host, no invented rows", () => {
    const catalogueHosts = [...new Set((directory.rows as Array<{ host: string }>).map((row) => row.host.toLowerCase()))].sort();
    expect(PROSPECTS.map((row) => row.host).sort()).toEqual(catalogueHosts);
    expect(PROSPECTS.length).toBe(directory.counts.hosts);
    expect(PROSPECT_SOURCES.directory.verifiedOn).toBe(directory.verifiedOn);
  });

  it("renders real hosts and measured demand, and labels a missing demand field unknown", async () => {
    const html = await renderPage();
    for (const prospect of PROSPECTS) expect(html).toContain(prospect.host);

    const withSettlements = PROSPECTS.find((row) => (row.listing?.transfers7d ?? null) !== null);
    expect(withSettlements).toBeDefined();
    expect(html).toContain(
      `${withSettlements!.listing!.transfers7d!.toLocaleString("en-US")} reported transfers · relative index`,
    );

    // A host the catalogue measured but x402scan did not attribute is `unknown`, not a zero.
    const withoutDemand = PROSPECTS.find((row) => row.demand === null);
    expect(withoutDemand).toBeDefined();
    expect(html).toContain(withoutDemand!.host);
    expect(html).toContain("unknown");
    expect(html).toContain("unscored");
  });

  it("carries noindex metadata", () => {
    expect(metadata.robots).toMatchObject({ index: false, follow: false, nocache: true });
  });
});

describe("the score is editable and persists", () => {
  it("writes a score through the route, reloads, and reads it back", async () => {
    const host = PROSPECTS[0]!.host;
    const cookie = await sessionCookie();

    const res = await postScore(host, "score=4", cookie);
    expect(res.status).toBe(303);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-sift-saved-host")).toBe(host);
    expect(res.headers.get("location")).toContain("/sift/prospects?saved=");
    expect(table.rows).toHaveLength(1);
    expect(table.rows[0]).toMatchObject({ host, score: 4, updated_by: OPERATOR });

    // A reload is a second request: it must read the stored row, not the one the request carried.
    const html = await renderPage();
    expect(html).toContain(`data-prospect="${host}"`);
    expect(html).toContain("4 / 5");
  });

  it("keeps a score of zero distinct from unscored", async () => {
    const host = PROSPECTS[1]!.host;
    const cookie = await sessionCookie();

    expect((await postScore(host, "score=0", cookie)).status).toBe(303);
    const rows = mergeScores(table.rows);
    const row = rows.find((candidate) => candidate.host === host)!;
    expect(row.score).toBe(0);

    const html = await renderPage();
    expect(html).toContain("0 / 5");
    expect(html).toContain("unscored"); // other rows remain unscored — the two states coexist
  });

  it("refuses an unauthenticated write and writes nothing", async () => {
    const res = await postScore(PROSPECTS[0]!.host, "score=5");
    expect(res.status).toBe(401);
    expect(await res.text()).toContain("Sift is private");
    expect(supabase.upsertRow).not.toHaveBeenCalled();
  });

  it("refuses a session that is not on the allowlist", async () => {
    vi.stubEnv("SIFT_OPERATOR_ADDRESSES", "0x2222222222222222222222222222222222222222");
    const cookie = await sessionCookie();

    const res = await postScore(PROSPECTS[0]!.host, "score=5", cookie);
    expect(res.status).toBe(401);
    expect(supabase.upsertRow).not.toHaveBeenCalled();
  });

  it("refuses a score outside 0..5, an empty score, and a host that is not a prospect", async () => {
    const cookie = await sessionCookie();
    const host = PROSPECTS[0]!.host;

    expect((await postScore(host, "score=6", cookie)).status).toBe(400);
    expect((await postScore(host, "score=-1", cookie)).status).toBe(400);
    expect((await postScore(host, "score=", cookie)).status).toBe(400);
    expect((await postScore("not-a-catalogue-host.example", "score=3", cookie)).status).toBe(400);
    expect(supabase.upsertRow).not.toHaveBeenCalled();
  });

  it("parses only integers 0..5, never a coerced default", () => {
    expect(parseScore(0)).toBe(0);
    expect(parseScore("5")).toBe(5);
    expect(parseScore("")).toBeNull();
    expect(parseScore("3.5")).toBeNull();
    expect(parseScore(" 3 ")).toBe(3);
    expect(parseScore(-1)).toBeNull();
    expect(parseScore(6)).toBeNull();
    expect(parseScore(null)).toBeNull();
  });

  it("keeps a malformed stored row out of the score column instead of rendering it", () => {
    const rows = mergeScores([{ host: PROSPECTS[0]!.host, score: 99 as never, updated_at: "x", updated_by: OPERATOR }]);
    expect(rows[0]!.score).toBeNull();
  });
});

/**
 * The page imports a React element, so keep the module reference used to prove the render is the
 * same component the app route exports. (A lint-level guard against an accidental wrapper export.)
 */
it("exports a page component", () => {
  expect(typeof ProspectsPage).toBe("function");
  expect(createElement(ProspectsPage).type).toBe(ProspectsPage);
});
