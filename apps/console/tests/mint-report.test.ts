import { beforeEach, describe, expect, it, vi } from "vitest";

const supabase = vi.hoisted(() => ({
  isSupabaseConfigured: vi.fn(() => true),
  insertRow: vi.fn(),
  selectRowsStrict: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase", () => supabase);

import { POST } from "@/app/api/mint/report/route";
import { createReport } from "@/lib/mint/report-store";
import {
  ABUSE_FALLBACK_EMAIL,
  ABUSE_QUEUE_NAME,
  ILLEGAL_CONTENT_RESPONSE_HOURS,
  STANDARD_RESPONSE_HOURS,
  parseReportInput,
  responseDueAt,
  responseHoursFor,
  responseTimeTextFor,
  slugFromEndpointRef,
} from "@/lib/mint/report";

const VALID_BODY = {
  endpoint: "https://mint402.xyz/api/hosted/mint-16d26ba8",
  category: "illegal-content",
  detail: "This endpoint returns stolen credentials.",
  reporterContact: "reporter@example.com",
};

describe("report validation", () => {
  it("extracts the hosted slug from a slug or a hosted URL, and keeps an unknown ref verbatim", () => {
    expect(slugFromEndpointRef("mint-16d26ba8")).toBe("mint-16d26ba8");
    expect(slugFromEndpointRef("https://mint402.xyz/api/hosted/mint-16d26ba8")).toBe("mint-16d26ba8");
    expect(slugFromEndpointRef("https://mint402.xyz/mint/16d26ba8-993f-4902-ae07-082d00d390df")).toBeNull();
  });

  it("accepts a complete report and validates an optional content hash", () => {
    const parsed = parseReportInput({ ...VALID_BODY, contentHash: "A".repeat(64) });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.report).toMatchObject({
      endpointSlug: "mint-16d26ba8",
      category: "illegal-content",
      reporterContact: "reporter@example.com",
      contentHash: "a".repeat(64),
    });

    const badHash = parseReportInput({ ...VALID_BODY, contentHash: "not-a-hash" });
    expect(badHash.ok).toBe(false);
    if (!badHash.ok) expect(badHash.errors.join(" ")).toContain("contentHash");
  });

  it("refuses an unknown category, an empty endpoint and empty detail, listing all problems together", () => {
    const parsed = parseReportInput({ endpoint: "", category: "quality", detail: "" });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.errors).toHaveLength(3);
      expect(parsed.errors.join(" ")).toContain("category");
    }
  });
});

describe("the published response windows", () => {
  it("gives illegal content the urgent 4-hour window and everything else 3 days", () => {
    expect(responseHoursFor("illegal-content")).toBe(ILLEGAL_CONTENT_RESPONSE_HOURS);
    expect(responseHoursFor("copyright")).toBe(STANDARD_RESPONSE_HOURS);
    expect(responseHoursFor("other")).toBe(STANDARD_RESPONSE_HOURS);
    expect(responseTimeTextFor("illegal-content")).toBe("4 hours");
    expect(responseTimeTextFor("other")).toBe("3 days");
  });

  it("computes the recorded due time from the category", () => {
    const now = new Date("2026-12-15T00:00:00.000Z");
    expect(responseDueAt("illegal-content", now)).toBe("2026-12-15T04:00:00.000Z");
    expect(responseDueAt("copyright", now)).toBe("2026-12-18T00:00:00.000Z");
  });
});

describe("createReport", () => {
  it("writes one row into the named queue with a due time and no decision", async () => {
    const capturedRows: Record<string, unknown>[] = [];
    const result = await createReport(
      {
        endpointRef: "mint-16d26ba8",
        endpointSlug: "mint-16d26ba8",
        category: "illegal-content",
        detail: "This endpoint returns stolen credentials.",
        reporterContact: "reporter@example.com",
        contentHash: "a".repeat(64),
      },
      {
        now: new Date("2026-12-15T00:00:00.000Z"),
        insert: (async (_table: string, row: Record<string, unknown>) => {
          capturedRows.push(row);
          return { ok: true as const, row };
        }) as never,
      },
    );
    expect(result.ok).toBe(true);
    const captured = capturedRows[0]!;
    expect(captured).toMatchObject({
      queue: ABUSE_QUEUE_NAME,
      category: "illegal-content",
      endpoint_ref: "mint-16d26ba8",
      endpoint_slug: "mint-16d26ba8",
      status: "open",
      response_hours: ILLEGAL_CONTENT_RESPONSE_HOURS,
      response_due_at: "2026-12-15T04:00:00.000Z",
      decision: null,
      decided_by: null,
    });
    expect(captured.id).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("POST /api/mint/report", () => {
  let row: Record<string, unknown> | null = null;

  beforeEach(() => {
    row = null;
    supabase.insertRow.mockReset();
    supabase.isSupabaseConfigured.mockReset();
    supabase.isSupabaseConfigured.mockReturnValue(true);
    supabase.insertRow.mockImplementation(async (_table: string, payload: Record<string, unknown>) => {
      row = payload;
      return { ok: true, row: payload };
    });
  });

  it("returns 400 with every validation error and writes nothing", async () => {
    const res = await POST(
      new Request("https://mint402.xyz/api/mint/report", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ endpoint: "", category: "illegal-content", detail: "" }),
      }),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; errors: string[] };
    expect(body.ok).toBe(false);
    expect(body.errors.length).toBeGreaterThan(0);
    expect(supabase.insertRow).not.toHaveBeenCalled();
  });

  it("writes to the named queue and returns the published response time and due time", async () => {
    const res = await POST(
      new Request("https://mint402.xyz/api/mint/report", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(VALID_BODY),
      }),
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      ok: boolean;
      id: string;
      queue: string;
      responseTime: string;
      responseDueAt: string;
    };
    expect(body.ok).toBe(true);
    expect(body.queue).toBe(ABUSE_QUEUE_NAME);
    expect(body.responseTime).toBe("4 hours");
    expect(Number.isNaN(Date.parse(body.responseDueAt))).toBe(false);
    expect(supabase.insertRow).toHaveBeenCalledTimes(1);
    const [table] = supabase.insertRow.mock.calls[0] as [string, Record<string, unknown>];
    expect(table).toBe("mint_reports");
    expect(row).toMatchObject({
      queue: ABUSE_QUEUE_NAME,
      category: "illegal-content",
      status: "open",
      response_hours: ILLEGAL_CONTENT_RESPONSE_HOURS,
      endpoint_slug: "mint-16d26ba8",
    });
  });

  it("fails closed when the queue cannot be written and names the fallback mailbox", async () => {
    supabase.insertRow.mockResolvedValue({ ok: false, reason: "unreachable" });
    const res = await POST(
      new Request("https://mint402.xyz/api/mint/report", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(VALID_BODY),
      }),
    );
    expect(res.status).toBe(503);
    const body = (await res.json()) as { ok: boolean; queue: string; fallbackEmail: string; detail: string };
    expect(body.ok).toBe(false);
    expect(body.queue).toBe(ABUSE_QUEUE_NAME);
    expect(body.fallbackEmail).toBe(ABUSE_FALLBACK_EMAIL);
    expect(body.detail).toContain(ABUSE_FALLBACK_EMAIL);
  });
});
