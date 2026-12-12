import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Both the route's auth helper and the telemetry module are server-only; the guard is dissolved here as the other route tests do.
vi.mock("server-only", () => ({}));

import { GET } from "@/app/api/admin/loop-telemetry/route";
import { deriveLoopTelemetrySeries, readLoopTelemetry } from "@/lib/loop-telemetry";
import { seal, SIWE_SESSION_COOKIE } from "@/lib/siwe/session";

const OPERATOR = "0x1111111111111111111111111111111111111111";
const SIWE_SECRET = "loop-telemetry-test-signing-secret";
const READ_TOKEN = "loop-telemetry-read-token";
const HOST_TOKEN = "host-loop-api-token";
const HOST_URL = "https://loop.invalid";
const HOST_BODY =
  '{"generated_at":"2026-12-12T04:00:00.000Z","hours":[{"hour":"2026-12-12T03:00:00.000Z","closed_total":4,"goodput":0.8,"jam":false,"max_concurrent_lanes":2}],"queue":[],"sessions":[]}';

function request(headers: Record<string, string> = {}): Request {
  return new Request("https://admin.paystage.xyz/api/admin/loop-telemetry", { headers });
}

function hostResponse(body = HOST_BODY, status = 200): Response {
  return new Response(body, { status, headers: { "content-type": "application/json" } });
}

function stubHostFetch(handler: () => Promise<Response> | Response) {
  const mock = vi.fn(async () => handler());
  vi.stubGlobal("fetch", mock);
  return mock;
}

beforeEach(() => {
  vi.stubEnv("LOOP_API_URL", HOST_URL);
  vi.stubEnv("LOOP_API_TOKEN", HOST_TOKEN);
  vi.stubEnv("LOOP_TELEMETRY_READ_TOKEN", "");
  vi.stubEnv("SIWE_SESSION_SECRET", "");
  vi.stubEnv("SIFT_OPERATOR_ADDRESSES", "");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("the host payload -> chart series transformation", () => {
  it("draws the host's four fields and sorts the hours oldest first", () => {
    const series = deriveLoopTelemetrySeries({
      generated_at: "2026-12-12T04:00:00.000Z",
      hours: [
        // The host returns newest first; the chart reads left-to-right.
        { hour: "2026-12-12T03:00:00Z", closed_total: 2, goodput: null, jam: false, max_concurrent_lanes: 1 },
        { hour: "2026-12-12T02:00:00Z", closed_total: "3", goodput: 0.75, jam: true, max_concurrent_lanes: "2" },
      ],
    });

    expect(series.generatedAt).toBe("2026-12-12T04:00:00.000Z");
    expect(series.hours).toEqual(["2026-12-12T02:00:00.000Z", "2026-12-12T03:00:00.000Z"]);
    expect(series.closuresPerHour).toEqual([3, 2]);
    // null means "no attempt this hour", not 0% goodput.
    expect(series.goodput).toEqual([0.75, null]);
    expect(series.jam).toEqual([1, 0]);
    expect(series.lanes).toEqual([2, 1]);
  });

  it("drops rows without a parseable hour and returns nothing for a malformed body", () => {
    const series = deriveLoopTelemetrySeries({
      hours: [
        { hour: "not-a-time", closed_total: 9, jam: true, max_concurrent_lanes: 9 },
        null,
        { hour: "2026-12-12T02:00:00Z", closed_total: -4, goodput: 4, jam: "yes", max_concurrent_lanes: -1 },
      ],
    });
    expect(series.hours).toHaveLength(1);
    expect(series.closuresPerHour).toEqual([0]);
    expect(series.goodput).toEqual([1]);
    expect(series.jam).toEqual([0]);
    expect(series.lanes).toEqual([0]);
    expect(series.generatedAt).toBeNull();

    expect(deriveLoopTelemetrySeries(null).hours).toEqual([]);
    expect(deriveLoopTelemetrySeries({ hours: "nope" }).hours).toEqual([]);
  });
});

describe("GET /api/admin/loop-telemetry", () => {
  it("refuses a signed-out request with 401 and never reads the host or leaks a row", async () => {
    const fetchMock = stubHostFetch(() => hostResponse());

    const response = await GET(request());
    const text = await response.text();

    expect(response.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
    // The refusal body carries the refusal and nothing else: a data field renamed later cannot slip a row past these.
    expect(Object.keys(JSON.parse(text) as Record<string, unknown>).sort()).toEqual(["error", "message"]);
    for (const field of ["hours", "closed_total", "goodput", "jam", "max_concurrent_lanes", "generated_at"]) {
      expect(text).not.toContain(field);
    }
    // The host's only row: its hour and its values must not appear in the refusal.
    expect(text).not.toContain("2026-12-12T03:00:00");
    expect(text).not.toContain(HOST_URL);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("refuses a wrong read token", async () => {
    vi.stubEnv("LOOP_TELEMETRY_READ_TOKEN", READ_TOKEN);
    const fetchMock = stubHostFetch(() => hostResponse());

    const response = await GET(request({ authorization: "Bearer not-the-token" }));

    expect(response.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("accepts the scoped read token and returns the host payload unchanged", async () => {
    vi.stubEnv("LOOP_TELEMETRY_READ_TOKEN", READ_TOKEN);
    stubHostFetch(() => hostResponse());

    const response = await GET(request({ authorization: `Bearer ${READ_TOKEN}` }));
    const text = await response.text();

    expect(response.status).toBe(200);
    expect(text).toBe(HOST_BODY);
    expect(text).not.toContain(READ_TOKEN);
    expect(text).not.toContain(HOST_TOKEN);
  });

  it("accepts the existing SIWE admin session", async () => {
    vi.stubEnv("SIWE_SESSION_SECRET", SIWE_SECRET);
    vi.stubEnv("SIFT_OPERATOR_ADDRESSES", OPERATOR);
    const token = await seal(OPERATOR, 3600);
    stubHostFetch(() => hostResponse());

    const response = await GET(request({ cookie: `${SIWE_SESSION_COOKIE}=${token}` }));

    expect(response.status).toBe(200);
    expect(await response.text()).toBe(HOST_BODY);
  });

  it("returns 503, not an empty 200, when the host is not configured", async () => {
    vi.stubEnv("LOOP_TELEMETRY_READ_TOKEN", READ_TOKEN);
    vi.stubEnv("LOOP_API_URL", "");
    vi.stubEnv("LOOP_API_TOKEN", "");
    const fetchMock = stubHostFetch(() => hostResponse());

    const response = await GET(request({ authorization: `Bearer ${READ_TOKEN}` }));
    const text = await response.text();

    expect(response.status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(text).not.toContain("hours");
    expect(text).not.toContain("closed_total");
  });

  it("returns 502, not the host's error body, when the host refuses the stored token", async () => {
    vi.stubEnv("LOOP_TELEMETRY_READ_TOKEN", READ_TOKEN);
    stubHostFetch(() => hostResponse('{"error":"no"}', 401));

    const response = await GET(request({ authorization: `Bearer ${READ_TOKEN}` }));
    const text = await response.text();

    expect(response.status).toBe(502);
    expect(text).not.toContain('"error":"no"');
    expect(text).not.toContain(HOST_TOKEN);
  });

  it("returns 502 when the host cannot be reached", async () => {
    vi.stubEnv("LOOP_TELEMETRY_READ_TOKEN", READ_TOKEN);
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("connection refused");
    }));

    const response = await GET(request({ authorization: `Bearer ${READ_TOKEN}` }));

    expect(response.status).toBe(502);
  });
});

describe("readLoopTelemetry", () => {
  it("sends the stored token only to the host", async () => {
    const mock = stubHostFetch(() => hostResponse());

    const read = await readLoopTelemetry();

    expect(read.ok).toBe(true);
    expect(mock).toHaveBeenCalledTimes(1);
    const [url, init] = mock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${HOST_URL}/telemetry`);
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${HOST_TOKEN}`);
  });

  it("never returns a payload for a non-JSON body", async () => {
    stubHostFetch(() => new Response("<html>bad gateway</html>", { status: 200 }));
    await expect(readLoopTelemetry()).resolves.toEqual({ ok: false, reason: "unreachable" });
  });
});
