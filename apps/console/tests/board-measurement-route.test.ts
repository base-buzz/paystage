import { beforeEach, describe, expect, it, vi } from "vitest";

// The route imports `server-only` transitively through the verdict store, and the store calls the shared
// Supabase helper. Both are mocked here so the test runs against an in-memory verdict table — the same
// way the table's unique `claim_hash` constraint is meant to behave.
vi.mock("server-only", () => ({}));

const store = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  insertRow: vi.fn(),
  selectRowsStrict: vi.fn(),
  probeSeller: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  insertRow: store.insertRow,
  selectRowsStrict: store.selectRowsStrict,
}));
vi.mock("@/lib/board-probe", () => ({ probeSeller: store.probeSeller }));

import { POST } from "@/app/api/board/measurements/route";
import { deriveMeasurementBoard, type BoardVerdictRow } from "@/lib/board-measurements";

const URL = "https://402board.com/api/board/measurements";
const SUBMITTER = "0x1111111111111111111111111111111111111111";
const OTHER = "0x2222222222222222222222222222222222222222";
const PAYEE = "0xabf4fabd7c416fb67202e5f9002389fc75e2a9d0";
const TARGET = "https://seller.example/resource";

function jsonRequest(body: unknown): Request {
  return new Request(URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const validBody = (overrides: { claim?: Record<string, unknown>; bond?: Record<string, unknown> } = {}) => ({
  claim: { kind: "challenge", target: TARGET, ...(overrides.claim ?? {}) },
  evidence: { source: "manual probe", observedAt: "2026-12-14T12:00:00Z", note: "seller answered a challenge" },
  bond: { address: SUBMITTER, amount: "1000000", ...(overrides.bond ?? {}) },
});

const challenged = () => ({
  outcome: "challenged" as const,
  probedAt: "2026-12-14T12:00:00.000Z",
  status: 402,
  payTo: PAYEE,
  network: "eip155:8453",
  priceUsdc: "0.005",
  detail: null,
});

beforeEach(() => {
  store.rows = [];
  store.insertRow.mockReset();
  store.selectRowsStrict.mockReset();
  store.probeSeller.mockReset();

  store.probeSeller.mockResolvedValue(challenged());

  store.selectRowsStrict.mockImplementation(async (table: string, query: string) => {
    if (table !== "board_verdicts") return { ok: false, reason: "unreachable" };
    const hash = /claim_hash=eq\.([^&]+)/.exec(query)?.[1];
    if (!hash) return { ok: true, rows: [...store.rows] };
    return { ok: true, rows: store.rows.filter((row) => row.claim_hash === decodeURIComponent(hash)) };
  });

  store.insertRow.mockImplementation(async (table: string, row: Record<string, unknown>) => {
    if (table !== "board_verdicts") return { ok: false, reason: "unreachable" };
    if (store.rows.some((existing) => existing.claim_hash === row.claim_hash)) {
      return { ok: false, reason: "conflict", status: 409 };
    }
    const saved = { id: String(store.rows.length + 1), ...row };
    store.rows.push(saved);
    return { ok: true, row: saved };
  });
});

describe("POST /api/board/measurements accepts {claim, evidence, bond} and stores the verdict", () => {
  it("accepts a claim the probe confirms, credited to the bond address with the check recorded", async () => {
    const res = await POST(jsonRequest(validBody()));
    const body = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(body).toMatchObject({
      ok: true,
      duplicate: false,
      verdict: "accepted",
      check: "probe.challenge",
      reason: null,
      bondStatus: "released",
      credited: true,
      address: SUBMITTER,
      stored: true,
    });
    expect(store.probeSeller).toHaveBeenCalledWith(TARGET);
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]).toMatchObject({
      submitter: SUBMITTER,
      verdict: "accepted",
      check_id: "probe.challenge",
      reason: null,
      bond_status: "released",
    });
    expect(store.rows[0].claim).toMatchObject({ kind: "challenge", target: TARGET });
    expect(store.rows[0].evidence).toMatchObject({ source: "manual probe" });
    expect(store.rows[0].bond).toMatchObject({ address: SUBMITTER, amount: "1000000" });
  });

  it("stores a rejected verdict with the check that decided, the reason, and the bond slashed — evidence never overrides the probe", async () => {
    store.probeSeller.mockResolvedValueOnce({
      outcome: "no-challenge",
      probedAt: "2026-12-14T12:00:00.000Z",
      status: 200,
      payTo: null,
      network: null,
      priceUsdc: null,
      detail: null,
    });

    const body = validBody({
      claim: { kind: "corrected_price", priceUsdc: "0.005" },
      bond: { commitment: "bond-commitment-1" },
    });
    const res = await POST(jsonRequest(body));
    const result = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(201);
    expect(result).toMatchObject({
      ok: true,
      duplicate: false,
      verdict: "rejected",
      check: "probe.corrected_price",
      bondStatus: "slashed",
      credited: false,
      address: SUBMITTER,
    });
    expect(String(result.reason)).toMatch(/without a payment challenge/i);
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]).toMatchObject({
      verdict: "rejected",
      check_id: "probe.corrected_price",
      bond_status: "slashed",
    });
    expect(String(store.rows[0].reason)).toMatch(/without a payment challenge/i);
    expect(store.rows[0].bond).toMatchObject({ commitment: "bond-commitment-1" });
  });

  it("proves the same claim twice does not earn twice — the repeat returns the existing verdict and no credit", async () => {
    const first = await POST(jsonRequest(validBody()));
    const firstBody = (await first.json()) as Record<string, unknown>;
    expect(first.status).toBe(201);
    expect(firstBody.credited).toBe(true);

    // The same canonical claim submitted again, even by a different address and with different evidence.
    const replay = await POST(
      jsonRequest(
        validBody({
          bond: { address: OTHER, amount: "1" },
        }),
      ),
    );
    const replayBody = (await replay.json()) as Record<string, unknown>;

    expect(replay.status).toBe(200);
    expect(replayBody).toMatchObject({
      ok: true,
      duplicate: true,
      credited: false,
      verdict: "accepted",
      check: "probe.challenge",
      address: SUBMITTER,
    });
    expect(store.probeSeller).toHaveBeenCalledTimes(1);
    expect(store.rows).toHaveLength(1);

    const view = deriveMeasurementBoard(store.rows as unknown as BoardVerdictRow[]);
    expect(view.accepted).toHaveLength(1);
    expect(view.credits).toEqual([
      { address: SUBMITTER, acceptedCount: 1, lastAt: expect.any(String) },
    ]);
    expect(view.credits.some((credit) => credit.address === OTHER)).toBe(false);
  });

  it("refuses a malformed body with a reason, without probing, storing or slashing anything", async () => {
    const res = await POST(
      jsonRequest({
        claim: { kind: "challenge", target: "http://169.254.169.254/latest/meta-data/" },
        evidence: { source: "test" },
        bond: { address: SUBMITTER, amount: "1" },
      }),
    );
    const body = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(400);
    expect(body.ok).toBe(false);
    expect(String(body.reason)).toMatch(/https|public host/i);
    expect(store.probeSeller).not.toHaveBeenCalled();
    expect(store.insertRow).not.toHaveBeenCalled();
    expect(store.rows).toHaveLength(0);
  });

  it("does not record a verdict or slash a bond when the probe itself cannot run", async () => {
    store.probeSeller.mockRejectedValueOnce(new Error("probe exploded"));
    const res = await POST(jsonRequest(validBody()));
    const body = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(503);
    expect(body.ok).toBe(false);
    expect(String(body.reason)).toMatch(/probe could not run/i);
    expect(store.insertRow).not.toHaveBeenCalled();
    expect(store.rows).toHaveLength(0);
  });

  it("names a verdict-store failure instead of reporting a saved verdict", async () => {
    store.insertRow.mockResolvedValueOnce({ ok: false, reason: "not_configured" });
    const res = await POST(jsonRequest(validBody()));
    const body = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(503);
    expect(body.ok).toBe(false);
    expect(String(body.reason)).toContain("not_configured");
  });
});
