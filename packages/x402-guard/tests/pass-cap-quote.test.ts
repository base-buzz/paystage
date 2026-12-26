import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  guardFetch,
  evaluatePass,
  createFilePassLedger,
  createMemoryPassLedger,
  PASS_RULES,
  type GuardVerdict,
  type VouchPass,
} from "../src/index.js";

/**
 * #1904 — a pass cap is a hard filter, not a price signal.
 *
 * Under a $1 per-call cap a $0.25 and a $0.02 record are both allowed; the cap does not pick
 * between them. An over-cap call is refused with the 402 it saw recorded and the guard never
 * quotes down. A later cheaper call is the agent's own second request and is recorded as one.
 *
 * These tests pin the instrumentation (#997's ledger joined to the 402, #667's surface) and
 * the behaviour the row says is unmeasured: whether an agent retries is not predicted here.
 */

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const SHOP = "0x" + "a".repeat(40);
const T0 = Date.UTC(2027, 0, 1, 0, 0, 0);
const DAY = 86_400_000;
const RESOURCE = "https://api.example.com/product";

const policy = {
  version: 1,
  max_amount: { value: "10.00", asset: "USDC", decimals: 6 },
  allowed_pay_to: [SHOP],
  allowed_assets: [{ symbol: "USDC", decimals: 6, address: USDC, network: "eip155:8453" }],
  allowed_networks: ["eip155:8453"],
  max_timeout_seconds: 7200,
  unknown_payee: "deny",
};

function pass(overrides: Partial<VouchPass> = {}): VouchPass {
  return {
    id: "pass_cap_1",
    maxPerCallUsdc: "1.00",
    maxPerDayUsdc: "10.00",
    expiresAt: new Date(T0 + 7 * DAY).toISOString(),
    payees: [SHOP],
    revokedAt: null,
    ...overrides,
  };
}

function requirement(amountAtomic: string) {
  return {
    amount: amountAtomic,
    payTo: SHOP,
    payee: SHOP,
    network: "eip155:8453",
    asset: USDC,
    scheme: "exact",
    maxTimeoutSeconds: 60,
  };
}

function challenge(amount: string, resource: string): Response {
  const body = {
    x402Version: 2,
    resource: { url: resource },
    accepts: [
      {
        scheme: "exact",
        network: "eip155:8453",
        amount,
        asset: USDC,
        payTo: SHOP,
        maxTimeoutSeconds: 60,
      },
    ],
  };
  return new Response("{}", {
    status: 402,
    headers: { "payment-required": btoa(JSON.stringify(body)) },
  });
}

function fixtureEntries(): unknown[] {
  const path = fileURLToPath(new URL("./fixtures/pass-ledger-quote.jsonl", import.meta.url));
  return readFileSync(path, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as unknown);
}

describe("#1904 a $1 per-call cap is a hard filter with the 402 recorded", () => {
  it("allows a $0.25 and a $0.02 record equally and records each 402 it saw", async () => {
    const ledger = createMemoryPassLedger();
    for (const amount of ["250000", "20000"]) {
      const out = await evaluatePass({
        pass: pass(),
        requirements: requirement(amount),
        ledger,
        resource: RESOURCE,
        x402Version: 2,
        now: new Date(T0 + 60_000),
      });
      expect(out.allowed, amount).toBe(true);
      expect(out.quote).toMatchObject({
        amountAtomic: amount,
        payee: SHOP,
        resource: RESOURCE,
        network: "eip155:8453",
        asset: USDC,
        scheme: "exact",
        x402Version: 2,
      });
    }
    expect(ledger.entries.map((entry) => entry.outcome)).toEqual(["allowed", "allowed"]);
    expect(ledger.entries.map((entry) => entry.quote?.amountAtomic)).toEqual(["250000", "20000"]);
    // The cap sum is the two allowed quotes; no refusal was manufactured to steer the agent.
    expect(ledger.entries.every((entry) => entry.outcome === "allowed")).toBe(true);
  });

  it("refuses a $1.25 record without quoting down; a later $0.02 call is the agent's own retry", async () => {
    const ledger = createMemoryPassLedger();
    const verdicts: GuardVerdict[] = [];
    const wrap = vi.fn(() => async () => new Response("paid", { status: 200 }));
    const overCapQuote = challenge("1250000", RESOURCE);
    const overCapHeader = overCapQuote.headers.get("payment-required");
    const cheaperQuote = challenge("20000", RESOURCE);
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(overCapQuote)
      .mockResolvedValueOnce(cheaperQuote);

    const guardedOverCap = guardFetch(fetchImpl as never, {
      policy,
      pass: pass(),
      ledger,
      now: new Date(T0 + 60_000),
      requestId: "req-over-cap",
      wrap: wrap as never,
      onVerdict: (verdict) => verdicts.push(verdict),
    });
    const refused = await guardedOverCap(RESOURCE, { method: "POST" });

    // Refused before anything was signed, and the 402 is byte-identical to the one the attempt
    // saw: the guard did not lower, replace or offer a cheaper quote.
    expect(refused.status).toBe(402);
    expect(refused.headers.get("x-paystage-verdict")).toBe("do_not_pay");
    expect(refused.headers.get("x-paystage-reason-codes")).toBe(PASS_RULES.perCallCap);
    expect(refused.headers.get("payment-required")).toBe(overCapHeader);
    expect(wrap).not.toHaveBeenCalled();

    const refusedEntry = ledger.entries[0]!;
    expect(refusedEntry).toMatchObject({
      passId: "pass_cap_1",
      amountAtomic: "1250000",
      outcome: "refused",
      rule: PASS_RULES.perCallCap,
      requestId: "req-over-cap",
      quote: {
        amountAtomic: "1250000",
        payee: SHOP,
        resource: RESOURCE,
        network: "eip155:8453",
        asset: USDC,
        scheme: "exact",
        x402Version: 2,
      },
    });
    expect(verdicts.at(-1)?.passQuote).toEqual(refusedEntry.quote);
    expect(verdicts.at(-1)?.verdict).toBe("do_not_pay");

    // A second request quoting $0.02 is the agent's choice, not the guard's. It is allowed and
    // recorded with its own 402; the first refusal still stands unchanged.
    const guardedCheaper = guardFetch(fetchImpl as never, {
      policy,
      pass: pass(),
      ledger,
      now: new Date(T0 + 120_000),
      requestId: "req-cheaper",
      wrap: wrap as never,
      onVerdict: (verdict) => verdicts.push(verdict),
    });
    const allowed = await guardedCheaper(RESOURCE, { method: "POST" });
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get("x-paystage-verdict")).toBe("pay");
    expect(wrap).toHaveBeenCalledOnce();
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    expect(ledger.entries).toHaveLength(2);
    expect(ledger.entries[0]!.outcome).toBe("refused");
    expect(ledger.entries[0]!.quote?.amountAtomic).toBe("1250000");
    expect(ledger.entries[1]).toMatchObject({
      amountAtomic: "20000",
      outcome: "allowed",
      requestId: "req-cheaper",
      quote: { amountAtomic: "20000", resource: RESOURCE, payee: SHOP },
    });
    expect(verdicts.at(-1)?.passQuote).toEqual(ledger.entries[1]!.quote);

    // The fixture is the two recorded attempts, with the 402 join on both.
    expect(ledger.entries).toEqual(fixtureEntries());
  });

  it("reads the pass-ledger fixture with the 402 join on refused and allowed entries", () => {
    const path = fileURLToPath(new URL("./fixtures/pass-ledger-quote.jsonl", import.meta.url));
    const entries = createFilePassLedger(path).list("pass_cap_1");
    expect(entries).toEqual(fixtureEntries());
    expect(entries.map((entry) => entry.outcome)).toEqual(["refused", "allowed"]);
    for (const entry of entries) {
      expect(entry.quote).toMatchObject({
        payee: SHOP,
        resource: RESOURCE,
        network: "eip155:8453",
        asset: USDC,
        scheme: "exact",
        x402Version: 2,
      });
    }
  });

  it("the over-cap ledger entry is the exact 402 the guard refused on", () => {
    // The fixture's refused line is what evaluatePass records: the same amount, payee, resource
    // and network — not a different, cheaper quote returned in its place.
    const refused = fixtureEntries()[0] as {
      quote: { amountAtomic: string; payee: string; resource: string; network: string };
    };
    expect(refused.quote.amountAtomic).toBe("1250000");
    expect(refused.quote.payee).toBe(SHOP);
    expect(refused.quote.resource).toBe(RESOURCE);
    expect(refused.quote.network).toBe("eip155:8453");
  });
});
