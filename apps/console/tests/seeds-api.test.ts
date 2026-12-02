import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The routes import `server-only` transitively through the seed lib and the Supabase helper.
vi.mock("server-only", () => ({}));

const { selectRowsStrict, insertRow, updateRows } = vi.hoisted(() => ({
  selectRowsStrict: vi.fn(),
  insertRow: vi.fn(),
  updateRows: vi.fn(),
}));
vi.mock("@/lib/supabase", () => ({ selectRowsStrict, insertRow, updateRows }));

import { GET, POST } from "@/app/api/seeds/route";
import { PATCH } from "@/app/api/seeds/[id]/route";

const URL = "https://paystage.xyz/api/seeds";

const SEED = {
  id: "D1",
  lever: "D" as const,
  question: "What do agents actually ask for that nobody sells?",
  settled_by: "the demand log",
  feeds: "#665",
  status: "open" as const,
  promoted_to: null,
  produced_rows: [],
  rejected_reason: null,
  source: "operator",
  created_at: "2026-12-02T00:00:00Z",
  updated_at: "2026-12-02T00:00:00Z",
};

function jsonRequest(body: unknown, headers: Record<string, string> = {}, method = "POST"): Request {
  return new Request(URL, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  selectRowsStrict.mockReset();
  insertRow.mockReset();
  updateRows.mockReset();
  vi.stubEnv("MANIFEST_KEY", "test-manifest-key");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GET /api/seeds", () => {
  it("names a database failure as 503 instead of returning an empty list", async () => {
    selectRowsStrict.mockResolvedValueOnce({ ok: false, reason: "forbidden", status: 403 });

    const res = await GET(new Request(`${URL}?status=open`));
    const body = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(String(body.error)).toContain("forbidden");
    expect(String(body.error)).toContain("not an empty manifest");
    expect(body.seeds).toBeUndefined();
    expect(String(selectRowsStrict.mock.calls[0]?.[1])).toContain("status=eq.open");
  });

  it("is public and cacheable on success", async () => {
    selectRowsStrict.mockResolvedValueOnce({ ok: true, rows: [SEED] });

    const res = await GET(new Request(URL));
    const body = (await res.json()) as { count: number; seeds: unknown[] };

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("s-maxage=60");
    expect(body.count).toBe(1);
    expect(body.seeds).toHaveLength(1);
  });

  it("rejects an unknown lever with a 400 and names the vocabulary", async () => {
    const res = await GET(new Request(`${URL}?lever=X`));
    expect(res.status).toBe(400);
    expect(String(((await res.json()) as Record<string, unknown>).error)).toContain("D, R, T, P");
  });
});

describe("POST /api/seeds", () => {
  it("is a named 503 when the server has no MANIFEST_KEY", async () => {
    vi.stubEnv("MANIFEST_KEY", "");

    const res = await POST(jsonRequest({ lever: "D", question: "q", settled_by: "s" }));
    const body = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(503);
    expect(String(body.error)).toContain("MANIFEST_KEY");
    expect(insertRow).not.toHaveBeenCalled();
  });

  it("is a 401 on a wrong key and never accepts the seed", async () => {
    const res = await POST(
      jsonRequest({ lever: "D", question: "q", settled_by: "s" }, { "x-manifest-key": "wrong" }),
    );

    expect(res.status).toBe(401);
    expect(insertRow).not.toHaveBeenCalled();
  });

  it("creates the seed when key and body are valid", async () => {
    insertRow.mockResolvedValueOnce({ ok: true, row: SEED });

    const res = await POST(
      jsonRequest(
        { id: "D1", lever: "D", question: "q", settled_by: "s" },
        { "x-manifest-key": "test-manifest-key" },
      ),
    );
    const body = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(201);
    expect(body.id).toBe("D1");
    expect(insertRow.mock.calls[0]?.[1]).toMatchObject({ id: "D1", status: "open" });
  });

  it("validates the lever before touching the database", async () => {
    const res = await POST(
      jsonRequest({ lever: "X", question: "q", settled_by: "s" }, { "x-manifest-key": "test-manifest-key" }),
    );
    expect(res.status).toBe(400);
    expect(insertRow).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/seeds/:id", () => {
  it("rejects a reasonless rejection with a 400 and a sentence saying why", async () => {
    const res = await PATCH(
      jsonRequest({ action: "reject" }, { "x-manifest-key": "test-manifest-key" }, "PATCH"),
      { params: Promise.resolve({ id: "D1" }) },
    );
    const body = (await res.json()) as { errors: string[] };

    expect(res.status).toBe(400);
    expect(body.errors.join(" ")).toContain("rejected_reason");
    expect(updateRows).not.toHaveBeenCalled();
  });

  it("promotes a seed when the key is right", async () => {
    updateRows.mockResolvedValueOnce({ ok: true, row: { ...SEED, status: "promoted", promoted_to: "R77" } });

    const res = await PATCH(
      jsonRequest({ action: "promote", promoted_to: "R77" }, { "x-manifest-key": "test-manifest-key" }, "PATCH"),
      { params: Promise.resolve({ id: "D1" }) },
    );

    expect(res.status).toBe(200);
    expect(updateRows.mock.calls[0]?.[2]).toBe("id=eq.D1");
  });

  it("is a 401 on a wrong key", async () => {
    const res = await PATCH(
      jsonRequest({ action: "reject", rejected_reason: "not answerable" }, { "x-manifest-key": "wrong" }, "PATCH"),
      { params: Promise.resolve({ id: "D1" }) },
    );

    expect(res.status).toBe(401);
    expect(updateRows).not.toHaveBeenCalled();
  });
});
