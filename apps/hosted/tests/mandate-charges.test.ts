import { describe, expect, it } from "vitest";
import { supabaseMandateChargeSource, usdcFromAtomic } from "../src/mandate-charges.js";

const ENV = {
  VOUCHGUARD_SUPABASE_URL: "https://vouch.example.test",
  VOUCHGUARD_SUPABASE_SERVICE_ROLE_KEY: "service-role-test-key",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("supabaseMandateChargeSource", () => {
  it("formats atomic USDC amounts with at least two decimals", () => {
    expect(usdcFromAtomic("1500000")).toBe("1.50");
    expect(usdcFromAtomic("500000")).toBe("0.50");
    expect(usdcFromAtomic("1250000")).toBe("1.25");
    expect(usdcFromAtomic("1000")).toBe("0.001");
    expect(usdcFromAtomic("0")).toBe("0.00");
    expect(() => usdcFromAtomic("1.5")).toThrow();
  });

  it("is undefined when the VouchGuard Supabase bindings are absent", () => {
    expect(supabaseMandateChargeSource({})).toBeUndefined();
  });

  it("links the mandate to its pass and reads only ledger fields inside the window", async () => {
    const calls: string[] = [];
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("/vouchguard_passes")) {
        return jsonResponse([{ id: "pass-1" }]);
      }
      return jsonResponse([
        { at: "2027-01-15T10:00:00Z", amount_atomic: "1500000", outcome: "allowed", rule: null, request_id: "req-1", tx: "0xabc" },
        { at: "2027-01-15T10:01:00Z", amount_atomic: "25000000", outcome: "refused", rule: "pass.per_day_cap", request_id: "req-2", tx: null },
      ]);
    }) as unknown as typeof fetch;

    const source = supabaseMandateChargeSource(ENV, { fetchImpl });
    expect(source).toBeDefined();
    const rows = await source!.charges("vch_ABCDEFGHIJKLMNOPQRSTUVWXYZ", {
      seconds: 86400,
      asOf: "2027-01-15T12:00:00.000Z",
    });

    expect(rows).toEqual([
      { amount: "1.50", request_id: "req-1", tx_id: "0xabc", verdict: "allowed", rule: null },
      { amount: "25.00", request_id: "req-2", tx_id: null, verdict: "refused", rule: "pass.per_day_cap" },
    ]);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain("/rest/v1/vouchguard_passes?mandate_serial=eq.");
    expect(calls[0]).toContain("select=id");
    expect(calls[1]).toContain("/rest/v1/vouchguard_pass_ledger?pass_id=eq.pass-1");
    expect(calls[1]).toContain("at=gte.2027-01-14T12%3A00%3A00.000Z");
    expect(calls[1]).toContain("at=lte.2027-01-15T12%3A00%3A00.000Z");
    // The select list must not fetch a payer or payee, and must never ask for a sum.
    const select = new URL(calls[1]!).searchParams.get("select") ?? "";
    expect(select).toContain("amount_atomic::text");
    expect(select).not.toContain("payer");
    expect(select).not.toContain("payee");
    expect(select).not.toContain("sum");
  });

  it("returns no rows when no pass names the mandate serial", async () => {
    const fetchImpl = (async () => jsonResponse([])) as unknown as typeof fetch;
    const source = supabaseMandateChargeSource(ENV, { fetchImpl });
    const rows = await source!.charges("vch_ABCDEFGHIJKLMNOPQRSTUVWXYZ", {
      seconds: 86400,
      asOf: "2027-01-15T12:00:00.000Z",
    });
    expect(rows).toEqual([]);
  });

  it("throws on a store failure or a malformed row rather than returning an empty history", async () => {
    const failing = supabaseMandateChargeSource(ENV, {
      fetchImpl: (async () => jsonResponse({ message: "down" }, 503)) as unknown as typeof fetch,
    });
    await expect(failing!.charges("vch_ABCDEFGHIJKLMNOPQRSTUVWXYZ", { seconds: 60, asOf: "2027-01-15T12:00:00.000Z" })).rejects.toThrow(/HTTP 503/);

    let call = 0;
    const malformed = supabaseMandateChargeSource(ENV, {
      fetchImpl: (async () => {
        call += 1;
        return call === 1
          ? jsonResponse([{ id: "pass-1" }])
          : jsonResponse([{ at: "2027-01-15T10:00:00Z", amount_atomic: "1.5", outcome: "allowed" }]);
      }) as unknown as typeof fetch,
    });
    await expect(malformed!.charges("vch_ABCDEFGHIJKLMNOPQRSTUVWXYZ", { seconds: 60, asOf: "2027-01-15T12:00:00.000Z" })).rejects.toThrow(/amount_atomic/);
  });
});
