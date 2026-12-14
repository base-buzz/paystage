import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/api/admin/referrals/route";
import { ReferralMatrix } from "@/components/admin/ReferralMatrix";
import {
  buildReferralMatrix,
  formatReferralCell,
  REFERRAL_ABSENCE_MESSAGE,
  REFERRAL_PROPERTIES,
  REFERRAL_WINDOW_DAYS,
  type ReferralMatrixState,
} from "@/lib/referral-matrix";
import { seal, SIWE_SESSION_COOKIE } from "@/lib/siwe/session";

/**
 * #999 — the referral matrix's cell rules and its two honest states.
 *
 * The tests that matter most are the ones that keep an empty pair from reading as a measured zero: `—` for
 * no evidence, `—` for zero records, and a count only when the store actually returned rows. The fixture with
 * two known referrals proves the named cell renders exactly `2`; the empty state proves the taxonomy is still
 * on screen when the source does not exist.
 */

const OPERATOR = "0x1111111111111111111111111111111111111111";
const SECRET = "referral-matrix-test-secret";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("formatReferralCell", () => {
  it("prints the diagonal as self, not as a count", () => {
    expect(formatReferralCell({ diagonal: true, count: 4, sources: ["dev-loadgen"] })).toBe("self");
    // The diagonal wins even when the caller accidentally passes a count.
    expect(formatReferralCell({ diagonal: true, count: null })).toBe("self");
  });

  it("prints an empty pair as —, never 0", () => {
    expect(formatReferralCell({ count: null, sources: [] })).toBe("—");
    expect(formatReferralCell({ count: undefined })).toBe("—");
    expect(formatReferralCell({ count: 0, sources: [] })).toBe("—");
    expect(formatReferralCell({ count: 0, sources: ["dev-loadgen"] })).not.toContain("0");
  });

  it("prints n records with the stored source label", () => {
    expect(formatReferralCell({ count: 2, sources: ["dev-loadgen"] })).toBe("2 records · dev-loadgen");
    expect(formatReferralCell({ count: 1, sources: ["operator-agent"] })).toBe("1 record · operator-agent");
    expect(formatReferralCell({ count: 12, sources: ["unknown-agent"] })).toBe("12 records · unknown-agent");
  });

  it("says unattributed when the rows carry no source", () => {
    expect(formatReferralCell({ count: 2, sources: [] })).toBe("2 records · unattributed");
    expect(formatReferralCell({ count: 2, sources: [null, "", "   "] })).toBe("2 records · unattributed");
  });

  it("keeps every source value when a pair genuinely has more than one", () => {
    expect(formatReferralCell({ count: 3, sources: ["unknown-agent", "dev-loadgen", "unknown-agent"] })).toBe(
      "3 records · dev-loadgen + unknown-agent",
    );
  });

  it("treats a malformed count as no evidence rather than traffic", () => {
    expect(formatReferralCell({ count: -1 })).toBe("—");
    expect(formatReferralCell({ count: 1.5 })).toBe("—");
    expect(formatReferralCell({ count: Number.NaN })).toBe("—");
  });
});

describe("buildReferralMatrix", () => {
  it("counts a pair from two fixture records and ignores self or unknown domains", () => {
    const matrix = buildReferralMatrix([
      { referrer: "paystage.xyz", destination: "402board.com", source: "dev-loadgen" },
      { referrer: "paystage.xyz", destination: "402board.com", source: "dev-loadgen" },
      // Self-pair: the diagonal is `self` by definition, so it is not counted as evidence.
      { referrer: "paystage.xyz", destination: "paystage.xyz", source: "dev-loadgen" },
      // Outside the seven-property axis: a real event, not a cell in this matrix.
      { referrer: "paystage.xyz", destination: "example.com", source: "dev-loadgen" },
    ]);

    const row = matrix.rows.find((entry) => entry.referrer === "paystage.xyz");
    const cell = row?.cells.find((entry) => entry.destination === "402board.com");
    expect(cell?.count).toBe(2);
    expect(formatReferralCell({ count: cell?.count, sources: cell?.sources })).toBe("2 records · dev-loadgen");
  });

  it("returns a 7×7 grid with a self diagonal and no evidence elsewhere", () => {
    const matrix = buildReferralMatrix([]);
    expect(REFERRAL_PROPERTIES).toHaveLength(7);
    expect(matrix.rows).toHaveLength(7);
    for (const row of matrix.rows) {
      expect(row.cells).toHaveLength(7);
      for (const cell of row.cells) {
        expect(formatReferralCell({ diagonal: cell.diagonal, count: cell.count, sources: cell.sources })).toBe(
          cell.diagonal ? "self" : "—",
        );
      }
    }
  });
});

describe("the rendered panel", () => {
  it("renders exactly 2 in the named cell for two known referrals", () => {
    const state: ReferralMatrixState = {
      status: "available",
      windowDays: REFERRAL_WINDOW_DAYS,
      source: "fixture · referrer → destination",
      pairs: [
        { referrer: "paystage.xyz", destination: "402board.com", source: "dev-loadgen" },
        { referrer: "paystage.xyz", destination: "402board.com", source: "dev-loadgen" },
      ],
    };
    const html = renderToStaticMarkup(createElement(ReferralMatrix, { state }));

    expect(html).toContain("2 records · dev-loadgen");
    expect(html).toContain("paystage.xyz to 402board.com: 2 records, dev-loadgen");
    expect(html).toContain("Diagonal = <strong>self</strong>");
    // No cell should claim a zero anywhere.
    expect(html).not.toContain("0 records");
  });

  it("renders the taxonomy with no evidence and says why when the source is absent", () => {
    const state: ReferralMatrixState = {
      status: "unavailable",
      windowDays: REFERRAL_WINDOW_DAYS,
      source: "public.events · source column · referrer → destination",
      reason: "no_referral_source",
      message: REFERRAL_ABSENCE_MESSAGE,
    };
    const html = renderToStaticMarkup(createElement(ReferralMatrix, { state }));

    expect(html).toContain(REFERRAL_ABSENCE_MESSAGE);
    expect(html).toContain("no evidence");
    expect(html).toContain("self");
    expect(html).toContain("unknown-agent");
    expect(html).toContain("Legend"); // sanity: legend copy is present
    // An empty grid is an em dash, and never a zero that reads as measured absence of traffic.
    expect(html).toContain("—");
    expect(html).not.toContain("0 records");
    expect(html).not.toMatch(/>\s*0\s*</);
  });
});

describe("GET /api/admin/referrals", () => {
  it("returns 401 and no rows to a signed-out request", async () => {
    vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
    vi.stubEnv("SIFT_OPERATOR_ADDRESSES", OPERATOR);

    const res = await GET(new Request("https://admin.local/api/admin/referrals"));
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("unauthorized");
    expect(body.rows).toBeUndefined();
  });

  it("returns the honest no-source state and an empty rows list to an allowlisted session", async () => {
    vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
    vi.stubEnv("SIFT_OPERATOR_ADDRESSES", OPERATOR);
    const token = await seal(OPERATOR, 3600);

    const res = await GET(
      new Request("https://admin.local/api/admin/referrals", {
        headers: { cookie: `${SIWE_SESSION_COOKIE}=${token}` },
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; reason: string; rows: unknown[]; windowDays: number };
    expect(body.status).toBe("unavailable");
    expect(body.reason).toBe("no_referral_source");
    expect(body.rows).toEqual([]);
    expect(body.windowDays).toBe(7);
  });
});
