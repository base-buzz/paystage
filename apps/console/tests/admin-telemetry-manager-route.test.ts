import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { readTelemetryManager, authorizeSiftRequest } = vi.hoisted(() => ({
  readTelemetryManager: vi.fn(),
  authorizeSiftRequest: vi.fn(),
}));

vi.mock("@/lib/admin-telemetry-manager", () => ({ readTelemetryManager }));
vi.mock("@/lib/sift-auth", () => ({
  authorizeSiftRequest,
  siftUnauthorized: (auth: { status?: number; body?: string }) => ({
    status: auth.status ?? 401,
    body: auth.body ?? "unauthorized",
    headers: { "content-type": "text/plain; charset=utf-8" },
  }),
}));

import { GET } from "@/app/api/admin/telemetry-manager/route";

beforeEach(() => {
  readTelemetryManager.mockReset();
  authorizeSiftRequest.mockReset();
});

describe("GET /api/admin/telemetry-manager", () => {
  it("refuses an unauthenticated caller before reading the snapshot", async () => {
    authorizeSiftRequest.mockResolvedValue({ ok: false, status: 401, body: "sign in" });
    const response = await GET(new Request("https://paystage.xyz/api/admin/telemetry-manager"));
    expect(response.status).toBe(401);
    expect(await response.text()).toBe("sign in");
    expect(readTelemetryManager).not.toHaveBeenCalled();
  });

  it("returns the live snapshot with no-store and noindex headers", async () => {
    authorizeSiftRequest.mockResolvedValue({ ok: true });
    readTelemetryManager.mockResolvedValue({
      state: "ok",
      source: "supabase",
      readAt: "2026-12-18T01:02:23.890Z",
      snapshot: {
        at: "2026-12-18T01:02:23.890Z",
        vitals: { memUsedMb: 19033, oomKills: 0 },
        alerts: [],
        waitingOnDave: 30,
        scheduleHealth: { targets: 14, unhealthy: 9, sources: [] },
      },
    });
    const response = await GET(new Request("https://paystage.xyz/api/admin/telemetry-manager"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    const body = await response.json();
    expect(body.state).toBe("ok");
    expect(body.source).toBe("supabase");
    expect(body.snapshot.waitingOnDave).toBe(30);
    expect(body.snapshot.alerts).toEqual([]);
  });

  it("an unread snapshot is a named state with snapshot null, never an empty snapshot", async () => {
    authorizeSiftRequest.mockResolvedValue({ ok: true });
    readTelemetryManager.mockResolvedValue({ state: "not_recorded", snapshot: null });
    const response = await GET(new Request("https://paystage.xyz/api/admin/telemetry-manager"));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({ state: "not_recorded", snapshot: null });
  });

  it("an unexpected exception answers 500 with state unreachable and snapshot null", async () => {
    authorizeSiftRequest.mockResolvedValue({ ok: true });
    readTelemetryManager.mockRejectedValue(new Error("boom"));
    const response = await GET(new Request("https://paystage.xyz/api/admin/telemetry-manager"));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ state: "unreachable", snapshot: null });
  });
});
