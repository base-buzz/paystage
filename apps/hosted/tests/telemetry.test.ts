import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from "vitest";
import { normaliseMandateSerial, recordEvent, sourceFromHeaders } from "../src/telemetry.js";

describe("sourceFromHeaders", () => {
  const reqWith = (value: string | undefined) => ({
    header: (n: string) => (n === "x-paystage-source" ? value : undefined),
  });

  it("defaults to unknown-agent when the header is missing", () => {
    expect(sourceFromHeaders(reqWith(undefined))).toBe("unknown-agent");
  });

  it("falls back to unknown-agent for an unrecognised value", () => {
    expect(sourceFromHeaders(reqWith("bogus"))).toBe("unknown-agent");
  });

  it.each([
    ["dev-loadgen", "dev-loadgen"],
    ["our-probe", "our-probe"],
    ["operator-agent", "operator-agent"],
    ["unknown-agent", "unknown-agent"],
  ] as const)("writes the new value %s as itself", (header, expected) => {
    expect(sourceFromHeaders(reqWith(header))).toBe(expected);
  });

  /**
   * One release of dual-read: an older deployed caller still sends the old value, and it must land in
   * the label that means the same thing. `real` was the unlabelled default, so it is NOT operator-agent.
   */
  it.each([
    ["synthetic", "dev-loadgen"],
    ["test", "our-probe"],
    ["real", "unknown-agent"],
    ["free-tier", "unknown-agent"],
  ] as const)("maps the legacy value %s to %s", (header, expected) => {
    expect(sourceFromHeaders(reqWith(header))).toBe(expected);
  });
});

describe("normaliseMandateSerial", () => {
  it("keeps a serial and turns every absence into null, never an empty string", () => {
    expect(normaliseMandateSerial("vch_abc")).toBe("vch_abc");
    for (const absent of [undefined, null, "", "   ", 42, {}, []]) {
      expect(normaliseMandateSerial(absent)).toBeNull();
    }
  });
});

describe("recordEvent", () => {
  // The spy types differ per target, so name them from the targets themselves
  // rather than from the generic `vi.spyOn` signature.
  let logSpy: MockInstance<typeof console.log>;
  let fetchSpy: MockInstance<typeof globalThis.fetch>;

  beforeEach(() => {
    logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    fetchSpy = vi.spyOn(globalThis, "fetch");
  });

  afterEach(() => {
    logSpy.mockRestore();
    fetchSpy.mockRestore();
  });

  const baseEvent = {
    source: "unknown-agent" as const,
    tool: "evaluate_mcp_payment",
    decision: "allow",
    reason_codes: [] as string[],
    network: "eip155:8453",
  };

  it("no-ops without config and logs telemetry_skipped", () => {
    recordEvent({}, baseEvent);
    expect(fetchSpy).not.toHaveBeenCalled();
    const logged = logSpy.mock.calls.map((c: unknown[]) => String(c[0])).join("\n");
    expect(logged).toContain("telemetry_skipped");
    expect(logged).toContain("missing_config");
  });

  it("no-ops when only URL is set", () => {
    recordEvent({ SUPABASE_URL: "https://example.supabase.co" }, baseEvent);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("no-ops when only key is set", () => {
    recordEvent({ SUPABASE_SERVICE_ROLE_KEY: "k" }, baseEvent);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("POSTs to Supabase REST when configured", async () => {
    fetchSpy.mockResolvedValue(
      new Response(null, { status: 201 }),
    );
    const waitUntil = vi.fn();
    recordEvent(
      {
        SUPABASE_URL: "https://example.supabase.co/",
        SUPABASE_SERVICE_ROLE_KEY: "service-key",
      },
      { ...baseEvent, latency_ms: 42, request_id: "rid-1", channel: "glama" },
      waitUntil,
    );
    expect(waitUntil).toHaveBeenCalledTimes(1);
    await waitUntil.mock.calls[0]?.[0];

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://example.supabase.co/rest/v1/events");
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers["Content-Type"]).toBe("application/json");
    expect(headers["apikey"]).toBe("service-key");
    expect(headers["Authorization"]).toBe("Bearer service-key");
    expect(headers["Prefer"]).toBe("return=minimal");
    const body = JSON.parse(String(init.body));
    expect(body.source).toBe("unknown-agent");
    expect(body.tool).toBe("evaluate_mcp_payment");
    expect(body.decision).toBe("allow");
    expect(body.latency_ms).toBe(42);
    expect(body.request_id).toBe("rid-1");
    expect(body.channel).toBe("glama");
  });

  /**
   * #1046: the decision row names the mandate the call carried, and `null` when it carried none.
   * An empty string would be a serial that joins to nothing; it must never be written.
   */
  it("writes the mandate serial, or null when the call carried none", async () => {
    fetchSpy.mockResolvedValue(new Response(null, { status: 201 }));

    const send = async (event: Record<string, unknown>) => {
      const waitUntil = vi.fn();
      recordEvent(
        { SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "service-key" },
        { ...baseEvent, ...event } as never,
        waitUntil,
      );
      await waitUntil.mock.calls[0]?.[0];
      const [, init] = fetchSpy.mock.calls.at(-1) as [string, RequestInit];
      return JSON.parse(String(init.body));
    };

    const withMandate = await send({ mandate_serial: "vch_abc123" });
    expect(withMandate.mandate_serial).toBe("vch_abc123");

    const without = await send({});
    expect(without.mandate_serial).toBeNull();

    const blank = await send({ mandate_serial: "" });
    expect(blank.mandate_serial).toBeNull();
  });

  it("swallows fetch errors and logs telemetry_failed", async () => {
    fetchSpy.mockRejectedValue(new Error("network down"));
    const waitUntil = vi.fn();
    recordEvent(
      {
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY: "service-key",
      },
      baseEvent,
      waitUntil,
    );
    await waitUntil.mock.calls[0]?.[0];
    const logged = logSpy.mock.calls.map((c: unknown[]) => String(c[0])).join("\n");
    expect(logged).toContain("telemetry_failed");
    expect(logged).toContain("fetch_error");
    // Ensure no secret leaked into logs.
    expect(logged).not.toContain("service-key");
  });

  it("writes channel: null when no channel was resolved, never a bucket", async () => {
    fetchSpy.mockResolvedValue(new Response(null, { status: 201 }));
    const waitUntil = vi.fn();
    recordEvent(
      {
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY: "service-key",
      },
      baseEvent,
      waitUntil,
    );
    await waitUntil.mock.calls[0]?.[0];
    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body.channel).toBeNull();
    expect(body.channel).not.toBe("direct");
  });

  it("logs telemetry_failed on non-2xx response", async () => {
    fetchSpy.mockResolvedValue(new Response(null, { status: 500 }));
    const waitUntil = vi.fn();
    recordEvent(
      {
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY: "service-key",
      },
      baseEvent,
      waitUntil,
    );
    await waitUntil.mock.calls[0]?.[0];
    const logged = logSpy.mock.calls.map((c: unknown[]) => String(c[0])).join("\n");
    expect(logged).toContain("telemetry_failed");
    expect(logged).toContain("http_error");
  });

  it("does not throw when waitUntil is not provided", () => {
    fetchSpy.mockResolvedValue(new Response(null, { status: 201 }));
    expect(() =>
      recordEvent(
        {
          SUPABASE_URL: "https://example.supabase.co",
          SUPABASE_SERVICE_ROLE_KEY: "service-key",
        },
        baseEvent,
      ),
    ).not.toThrow();
  });
});
