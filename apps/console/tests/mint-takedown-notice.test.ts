import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

vi.mock("server-only", () => ({}));

const { readMintRequest } = vi.hoisted(() => ({ readMintRequest: vi.fn() }));
vi.mock("@/lib/mint/store", () => ({ readMintRequest }));

import { GET } from "@/app/api/mint/[id]/notice/route";

const SECRET_CONTACT = "abuse-desk-case-99814@example.test";
const SECRET_NOTE = "operator note: complaint copy stored under record id";

const MINT_ROW = {
  id: "3f2a9c1b-0000-4000-8000-000000000000",
  endpoint_slug: "mint-aaaa",
  endpoint_url: "https://mint402.xyz/api/hosted/mint-aaaa",
};

const ACTIVE = {
  id: "11111111-1111-4111-8111-111111111111",
  endpoint_slug: "mint-aaaa",
  requested_by: "Cloudflare Trust & Safety",
  requester_contact: SECRET_CONTACT,
  request_channel: "host",
  received_at: "2026-12-15T06:00:00.000Z",
  demand: "remove the endpoint that resells the source",
  deadline_at: "2026-12-15T12:00:00.000Z",
  action: "suspended",
  reason: "complaint identified this endpoint as reselling the source without authorisation",
  removed: "hosted 402 endpoint /api/hosted/mint-aaaa, its listing entry and its receipt challenge",
  acting_operator: "0x3333333333333333333333333333333333333333",
  acted_at: "2026-12-15T06:05:00.000Z",
  seller_notice: "Your endpoint mint-aaaa was suspended after a complaint. Reply with rights evidence.",
  seller_notified_at: "2026-12-15T06:05:00.000Z",
  seller_notified_via: "receipt_page",
  restored_at: null,
  restored_by: null,
  restore_reason: null,
  notes: SECRET_NOTE,
};

const dirs: string[] = [];

function takedownFile(rows: unknown[]): string {
  const dir = mkdtempSync(join(tmpdir(), "mint-notice-"));
  dirs.push(dir);
  const file = join(dir, "takedowns.json");
  writeFileSync(file, JSON.stringify({ takedowns: rows }, null, 2));
  vi.stubEnv("MINT_TAKEDOWNS_FILE", file);
  return file;
}

afterEach(() => {
  vi.unstubAllEnvs();
  readMintRequest.mockReset();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function noticeRequest(id = MINT_ROW.id): Promise<Response> {
  return GET(new Request(`https://mint402.xyz/api/mint/${id}/notice`), {
    params: Promise.resolve({ id }),
  });
}

describe("GET /api/mint/<id>/notice", () => {
  it("shows the seller the suspension for their endpoint without exposing contact or notes", async () => {
    takedownFile([ACTIVE]);
    readMintRequest.mockResolvedValueOnce({ ok: true, row: MINT_ROW });

    const res = await noticeRequest();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      suspended: boolean;
      endpoint: string;
      notice: Record<string, unknown>;
    };
    expect(body.ok).toBe(true);
    expect(body.suspended).toBe(true);
    expect(body.endpoint).toBe("mint-aaaa");
    expect(body.notice.recordId).toBe(ACTIVE.id);
    expect(body.notice.removed).toContain("/api/hosted/mint-aaaa");
    expect(body.notice.sellerNotice).toContain("suspended after a complaint");
    const json = JSON.stringify(body);
    expect(json).not.toContain(SECRET_CONTACT);
    expect(json).not.toContain(SECRET_NOTE);
  });

  it("says not suspended when the register has no live row for the endpoint", async () => {
    takedownFile([]);
    readMintRequest.mockResolvedValueOnce({ ok: true, row: MINT_ROW });

    const res = await noticeRequest();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { suspended: boolean; notice: unknown };
    expect(body.suspended).toBe(false);
    expect(body.notice).toBeNull();
  });

  it("returns 404 for an unknown receipt and 503 when the store or register is unreadable", async () => {
    takedownFile([]);
    readMintRequest.mockResolvedValueOnce({ ok: false, reason: "not_found" });
    expect((await noticeRequest()).status).toBe(404);

    readMintRequest.mockResolvedValueOnce({ ok: false, reason: "unreadable" });
    expect((await noticeRequest()).status).toBe(503);

    takedownFile([]);
    vi.stubEnv("MINT_TAKEDOWNS_FILE", "/definitely/not/here/takedowns.json");
    readMintRequest.mockResolvedValueOnce({ ok: true, row: MINT_ROW });
    expect((await noticeRequest()).status).toBe(503);
  });
});
