import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import {
  CHARGES_UNAVAILABLE_NO_MANDATE_SERIAL,
  NO_CHARGES_SENTENCE,
  type MandateCharge,
  type MandateChargesRead,
  type MandateRecord,
  type MandateSource,
} from "../src/routes/mandate.js";

const baseEnv = {
  PAYSTAGE_PAYTO: "0x000000000000000000000000000000000000dEaD",
  PAYSTAGE_NETWORK: "eip155:84532",
};

const PRINCIPAL = { display: "Northwind Ltd", assertion: "self" } as const;

/**
 * A mandate that is live at the run, not on a calendar date.
 *
 * The route evaluates `expires_at` against the real clock (`mandateResponse`), so the old hardcoded
 * `2027-01-31T23:59:59Z` was a fuse: on 2027-01-31 this test's expected `active` / `trust` verdict would flip to
 * `expired` / `do_not_trust`. An expiry here is a stand-in for "not expired", so it is computed forward.
 */
const LIVE_EXPIRY = new Date(Date.now() + 30 * 86_400_000).toISOString();

function mandate(overrides: Partial<MandateRecord> = {}): MandateRecord {
  return {
    serial: "vch-7F3",
    status: "active",
    per_payment: "2.00",
    window_amount: "20.00",
    window_seconds: 86400,
    expires_at: LIVE_EXPIRY,
    principal: PRINCIPAL,
    ...overrides,
  };
}

function sourceOf(records: MandateRecord[]): MandateSource & { calls: string[] } {
  const bySerial = new Map(records.map((record) => [record.serial, record]));
  const calls: string[] = [];
  return {
    calls,
    async get(serial: string): Promise<MandateRecord | null> {
      calls.push(serial);
      return bySerial.get(serial) ?? null;
    },
  };
}

/** A source that also serves charge rows, recording the window the route asked for. */
function chargedSourceOf(
  records: MandateRecord[],
  charges: MandateChargesRead,
): MandateSource & { chargeCalls: Array<{ serial: string; windowSeconds: number }> } {
  const base = sourceOf(records);
  const chargeCalls: Array<{ serial: string; windowSeconds: number }> = [];
  return {
    get: base.get,
    async charges(serial: string, windowSeconds: number): Promise<MandateChargesRead> {
      chargeCalls.push({ serial, windowSeconds });
      return charges;
    },
    chargeCalls,
  };
}

const CHARGES: MandateCharge[] = [
  {
    at: "2026-12-25T09:00:00.000Z",
    amount: "1.500000",
    request_id: "req-allowed-1",
    tx_hash: "0xtx-allowed-1",
    outcome: "allowed",
    rule: null,
  },
  {
    at: "2026-12-25T09:05:00.000Z",
    amount: "4.000000",
    request_id: "req-refused-1",
    tx_hash: null,
    outcome: "refused",
    rule: "accept.mandate.per-payment",
  },
];

function appWith(source?: MandateSource) {
  return createApp(baseEnv, { protect: false, ...(source === undefined ? {} : { mandateSource: source }) });
}

describe("GET /v1/mandate/:serial", () => {
  it("returns the scope, principal and trust verdict for a known active serial", async () => {
    const source = sourceOf([mandate()]);
    const app = appWith(source);

    const res = await app.request("/v1/mandate/vch-7F3");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store, max-age=0");

    const body = (await res.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual([
      "as_of",
      "charges_note",
      "principal",
      "scope",
      "serial",
      "status",
      "verdict_for_seller",
    ]);
    // A source written before #1031 keeps no charge history: it says so rather than inventing rows.
    expect(body.charges).toBeUndefined();
    expect(body.charges_note).toBe(NO_CHARGES_SENTENCE);
    expect(body.serial).toBe("vch-7F3");
    expect(body.status).toBe("active");
    expect(body.verdict_for_seller).toBe("trust");
    expect(body.scope).toEqual({
      per_payment: "2.00",
      window_amount: "20.00",
      window_seconds: 86400,
      expires_at: LIVE_EXPIRY,
    });
    expect(body.principal).toEqual({ display: "Northwind Ltd", assertion: "self" });
    expect(typeof body.as_of).toBe("string");
    expect(Number.isFinite(Date.parse(body.as_of as string))).toBe(true);
    expect(source.calls).toEqual(["vch-7F3"]);
  });

  it("returns the signed allowed_networks in scope and omits the field when the mandate names none (#1037)", async () => {
    const withNetworks = await appWith(
      sourceOf([mandate({ allowed_networks: ["eip155:8453", "solana:*"] })]),
    ).request("/v1/mandate/vch-7F3");
    expect(withNetworks.status).toBe(200);
    const body = (await withNetworks.json()) as {
      scope: { allowed_networks?: string[] };
    };
    expect(body.scope.allowed_networks).toEqual(["eip155:8453", "solana:*"]);

    const without = await appWith(sourceOf([mandate()])).request("/v1/mandate/vch-7F3");
    const plain = (await without.json()) as { scope: Record<string, unknown> };
    expect(plain.scope).not.toHaveProperty("allowed_networks");
  });

  it("returns an explicit unknown with HTTP 200 for a serial the source does not know", async () => {
    const app = appWith(sourceOf([mandate()]));

    const res = await app.request("/v1/mandate/vch-Z9Z");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store, max-age=0");

    const body = (await res.json()) as Record<string, unknown>;
    expect(body.status).toBe("unknown");
    expect(body.verdict_for_seller).toBe("unknown");
    expect(body.scope).toBeNull();
    expect(body.principal).toBeNull();
    expect(body.serial).toBe("vch-Z9Z");
    expect(Number.isFinite(Date.parse(body.as_of as string))).toBe(true);
    expect(body.charges).toBeUndefined();
    expect(body.charges_note).toBe(NO_CHARGES_SENTENCE);
  });

  it("returns unknown for every serial when no mandate source exists", async () => {
    const app = appWith();

    const res = await app.request("/v1/mandate/vch-7F3");
    expect(res.status).toBe(200);

    const body = (await res.json()) as Record<string, unknown>;
    expect(body.status).toBe("unknown");
    expect(body.verdict_for_seller).toBe("unknown");
    expect(body.scope).toBeNull();
    expect(body.principal).toBeNull();
  });

  it("returns 400 naming the serial problem for a malformed serial", async () => {
    const app = appWith(sourceOf([mandate()]));

    for (const bad of ["vch-ABCD", "vch-12", "not-a-serial", "vch_short"]) {
      const res = await app.request(`/v1/mandate/${bad}`);
      expect(res.status, bad).toBe(400);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.error, bad).toBe("invalid_serial");
      expect(body.field, bad).toBe("serial");
      expect(body.is_retriable, bad).toBe(false);
      expect(String(body.detail), bad).toContain(bad);
    }
  });

  it("never reports a revoked serial as active", async () => {
    const app = appWith(sourceOf([mandate({ status: "revoked" })]));

    const res = await app.request("/v1/mandate/vch-7F3");
    expect(res.status).toBe(200);

    const body = (await res.json()) as Record<string, unknown>;
    expect(body.status).not.toBe("active");
    expect(body.status).toBe("revoked");
    expect(body.verdict_for_seller).toBe("do_not_trust");
  });

  it("recomputes expiry from expires_at so a stale active row cannot pass", async () => {
    const app = appWith(sourceOf([mandate({ expires_at: "2020-01-01T00:00:00Z" })]));

    const res = await app.request("/v1/mandate/vch-7F3");
    expect(res.status).toBe(200);

    const body = (await res.json()) as Record<string, unknown>;
    expect(body.status).toBe("expired");
    expect(body.verdict_for_seller).toBe("do_not_trust");
  });

  it("returns per-attempt charges with the refusing rule, neither a payer nor a total", async () => {
    const source = chargedSourceOf([mandate()], { available: true, charges: CHARGES });
    const app = appWith(source);

    const res = await app.request("/v1/mandate/vch-7F3");
    expect(res.status).toBe(200);

    const body = (await res.json()) as Record<string, unknown>;
    expect(body.charges).toEqual(CHARGES);
    expect(body.charges_note).toBeUndefined();
    // The window the store was asked for is the mandate's own rolling window.
    expect(source.chargeCalls).toEqual([{ serial: "vch-7F3", windowSeconds: 86400 }]);

    const serialised = JSON.stringify(body);
    expect(serialised).toContain("accept.mandate.per-payment");
    expect(serialised).not.toMatch(/payer/i);
    expect(serialised).not.toMatch(/spend_total|total_spent|"total"/i);
    // Only allowed|refused outcomes, and only the rule on a refusal.
    const rows = body.charges as MandateCharge[];
    expect(rows.find((row) => row.outcome === "allowed")?.rule).toBeNull();
    expect(rows.find((row) => row.outcome === "refused")?.rule).toBe(
      "accept.mandate.per-payment",
    );
  });

  it("says no charges recorded (not an empty array, not $0 spent) when the serial has none", async () => {
    const source = chargedSourceOf([mandate()], { available: true, charges: [] });
    const app = appWith(source);

    const res = await app.request("/v1/mandate/vch-7F3");
    expect(res.status).toBe(200);

    const body = (await res.json()) as Record<string, unknown>;
    expect(body).not.toHaveProperty("charges");
    expect(body.charges_note).toBe("no charges recorded");
    const serialised = JSON.stringify(body);
    expect(serialised).not.toContain("$0 spent");
    expect(serialised).not.toContain('"charges":[]');
  });

  it("reports the migration gap when the events serial column is absent, not an empty history", async () => {
    const source = chargedSourceOf([mandate()], {
      available: false,
      reason: CHARGES_UNAVAILABLE_NO_MANDATE_SERIAL,
    });
    const app = appWith(source);

    const res = await app.request("/v1/mandate/vch-7F3");
    expect(res.status).toBe(200);

    const body = (await res.json()) as Record<string, unknown>;
    expect(body).not.toHaveProperty("charges");
    expect(String(body.charges_note)).toContain("no mandate_serial column");
    expect(body.charges_note).not.toBe(NO_CHARGES_SENTENCE);
  });

  it("fails closed with 503 when the charge read throws, not no charges recorded", async () => {
    const source: MandateSource = {
      get: () => mandate(),
      charges(): MandateChargesRead {
        throw new Error("events store down");
      },
    };
    const app = appWith(source);

    const res = await app.request("/v1/mandate/vch-7F3");
    expect(res.status).toBe(503);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("mandate_source_unavailable");
    expect(body.charges_note).toBeUndefined();
  });

  it("fails closed with a 503 when the source throws, instead of saying unknown", async () => {
    const source: MandateSource = {
      get(): MandateRecord | null {
        throw new Error("store down");
      },
    };
    const app = appWith(source);

    const res = await app.request("/v1/mandate/vch-7F3");
    expect(res.status).toBe(503);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("mandate_source_unavailable");
    expect(body.status).toBe(503);
  });
});
