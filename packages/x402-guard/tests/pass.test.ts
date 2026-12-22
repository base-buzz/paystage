import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect, vi } from "vitest";
import {
  guardFetch,
  paystageClientHook,
  evaluateBeforeCreation,
  evaluatePass,
  evaluatePassOptions,
  createMemoryPassLedger,
  createFilePassLedger,
  PASS_RULES,
  type VouchPass,
} from "../src/index.js";

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const SHOP = "0x" + "a".repeat(40);
const DATA_API = "0x" + "b".repeat(40);
const STRANGER = "0x" + "c".repeat(40);
const T0 = Date.UTC(2027, 0, 1, 0, 0, 0); // 2027-01-01T00:00:00Z, as in the conformance suite
const DAY = 86_400_000;
const CENT = 10_000;

const policy = {
  version: 1,
  max_amount: { value: "10.00", asset: "USDC", decimals: 6 },
  allowed_pay_to: [SHOP, DATA_API, STRANGER],
  allowed_assets: [{ symbol: "USDC", decimals: 6, address: USDC, network: "eip155:8453" }],
  allowed_networks: ["eip155:8453"],
  max_timeout_seconds: 7200,
  unknown_payee: "deny",
};

function pass(overrides: Partial<VouchPass> = {}): VouchPass {
  return {
    id: "pass_1",
    maxPerCallUsdc: "0.50",
    maxPerDayUsdc: "2.00",
    expiresAt: new Date(T0 + 7 * DAY).toISOString(),
    payees: [SHOP, DATA_API],
    revokedAt: null,
    ...overrides,
  };
}

function requirement(amountAtomic: string, payTo = SHOP, overrides: Record<string, unknown> = {}) {
  return {
    amount: amountAtomic,
    payTo,
    payee: payTo,
    network: "eip155:8453",
    asset: USDC,
    maxTimeoutSeconds: 60,
    ...overrides,
  };
}

function challenge(amount: string, payTo = SHOP, maxTimeoutSeconds = 60): Response {
  const body = {
    x402Version: 2,
    resource: { url: "https://api.example.com/paid" },
    accepts: [
      {
        scheme: "exact",
        network: "eip155:8453",
        amount,
        asset: USDC,
        payTo,
        maxTimeoutSeconds,
      },
    ],
  };
  return new Response("{}", {
    status: 402,
    headers: { "payment-required": btoa(JSON.stringify(body)) },
  });
}

describe("VouchGuard pass is the gate before a signature (#1319)", () => {
  it("reads the pass in the guard before the wallet signs, and refuses before wrap is called", async () => {
    const wrap = vi.fn(() => async () => new Response("paid", { status: 200 }));
    let reads = 0;
    const guarded = guardFetch(async () => challenge("100000") as never, {
      policy,
      pass: () => {
        reads += 1;
        return pass({ maxPerCallUsdc: "0.50" }); // 0.10 is inside the cap
      },
      ledger: createMemoryPassLedger(),
      now: new Date(T0 + 60_000),
      wrap: wrap as never,
    });

    const res = await guarded("https://api.example.com/paid");
    expect(reads).toBe(1);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-paystage-verdict")).toBe("pay");
    expect(wrap).toHaveBeenCalledOnce();
  });

  it("refuses an expired pass before any signature, even when the policy would allow it", async () => {
    const wrap = vi.fn(() => async () => new Response("paid", { status: 200 }));
    const guarded = guardFetch(async () => challenge("50000") as never, {
      policy,
      pass: pass(),
      now: new Date(T0 + 8 * DAY),
      wrap: wrap as never,
    });
    const res = await guarded("https://api.example.com/paid");
    expect(res.status).toBe(402);
    expect(res.headers.get("x-paystage-verdict")).toBe("do_not_pay");
    expect(res.headers.get("x-paystage-reason-codes")).toContain(PASS_RULES.expired);
    expect(wrap).not.toHaveBeenCalled();
  });

  it("W-03: refuses a kept authorization whose maxTimeoutSeconds would settle after expires_at", async () => {
    // Ten minutes before expiry, the server asks for a one-hour authorization: it would settle
    // twenty minutes after the authority ended, so the guard must refuse to sign it at all.
    const now = new Date(T0 + 7 * DAY - 600_000);
    const out = await evaluatePass({
      pass: pass(),
      requirements: requirement(String(5 * CENT), SHOP, { maxTimeoutSeconds: 3600 }),
      now,
    });
    expect(out.allowed).toBe(false);
    expect(out.reasonCodes).toEqual([PASS_RULES.timeoutExceedsExpiry]);
    expect(out.reasons[0]).toMatch(/maxTimeoutSeconds 3600/);
    expect(out.reasons[0]).toMatch(/expires_at/);

    const wrap = vi.fn(() => async () => new Response("paid", { status: 200 }));
    const guarded = guardFetch(async () => challenge(String(5 * CENT), SHOP, 3600) as never, {
      policy,
      pass: pass(),
      now,
      wrap: wrap as never,
    });
    const res = await guarded("https://api.example.com/paid");
    expect(res.headers.get("x-paystage-verdict")).toBe("do_not_pay");
    expect(res.headers.get("x-paystage-reason-codes")).toBe(PASS_RULES.timeoutExceedsExpiry);
    expect(wrap).not.toHaveBeenCalled();
  });

  it("W-03 allows a timeout that ends inside expires_at, and refuses one second beyond", async () => {
    const now = new Date(T0 + 7 * DAY - 600_000);
    const inside = await evaluatePass({
      pass: pass(),
      requirements: requirement(String(5 * CENT), SHOP, { maxTimeoutSeconds: 600 }),
      now,
    });
    expect(inside.allowed).toBe(true);
    const beyond = await evaluatePass({
      pass: pass(),
      requirements: requirement(String(5 * CENT), SHOP, { maxTimeoutSeconds: 601 }),
      now,
    });
    expect(beyond.allowed).toBe(false);
    expect(beyond.reasonCodes).toEqual([PASS_RULES.timeoutExceedsExpiry]);
  });

  it("M-01: refuses a payee that is not in the pass's payees", async () => {
    const out = await evaluatePass({
      pass: pass(),
      requirements: requirement(String(5 * CENT), STRANGER),
      now: new Date(T0 + 60_000),
    });
    expect(out.allowed).toBe(false);
    expect(out.reasonCodes).toEqual([PASS_RULES.payee]);
  });

  it("refuses a revoked pass", async () => {
    const out = await evaluatePass({
      pass: pass({ revokedAt: new Date(T0 + 30_000).toISOString() }),
      requirements: requirement(String(5 * CENT)),
      now: new Date(T0 + 60_000),
    });
    expect(out.allowed).toBe(false);
    expect(out.reasonCodes).toEqual([PASS_RULES.revoked]);
  });

  it("c_tx-01/02: exact atomic cap — at the cap allowed, one base unit over refused", async () => {
    const now = new Date(T0 + 60_000);
    const atCap = await evaluatePass({
      pass: pass(),
      requirements: requirement(String(50 * CENT)),
      now,
    });
    expect(atCap.allowed).toBe(true);

    const over = await evaluatePass({
      pass: pass(),
      requirements: requirement(String(50 * CENT + 1)),
      now,
    });
    expect(over.allowed).toBe(false);
    expect(over.reasonCodes).toEqual([PASS_RULES.perCallCap]);
  });

  it("c_cum-01/02: cumulative day cap refuses the fifth payment and renews on the next UTC day", async () => {
    const ledger = createMemoryPassLedger();
    for (let i = 1; i <= 4; i += 1) {
      const out = await evaluatePass({
        pass: pass(),
        requirements: requirement(String(45 * CENT)),
        ledger,
        now: new Date(T0 + i * 60_000),
      });
      expect(out.allowed).toBe(true);
    }
    const fifth = await evaluatePass({
      pass: pass(),
      requirements: requirement(String(45 * CENT)),
      ledger,
      now: new Date(T0 + 5 * 60_000),
    });
    expect(fifth.allowed).toBe(false);
    expect(fifth.reasonCodes).toEqual([PASS_RULES.perDayCap]);

    const nextDay = await evaluatePass({
      pass: pass(),
      requirements: requirement(String(45 * CENT)),
      ledger,
      now: new Date(T0 + DAY + 60_000),
    });
    expect(nextDay.allowed).toBe(true);
  });

  it("c_cum-03: the file ledger survives a restart and a never-renewing total cap holds", async () => {
    const dir = mkdtempSync(join(tmpdir(), "paystage-pass-ledger-"));
    const file = join(dir, "ledger.jsonl");
    try {
      const lifetime = pass({ maxPerDayUsdc: "2.00", maxTotalUsdc: "1.00" });
      const firstLedger = createFilePassLedger(file);
      for (let i = 1; i <= 2; i += 1) {
        const out = await evaluatePass({
          pass: lifetime,
          requirements: requirement(String(45 * CENT)),
          ledger: firstLedger,
          now: new Date(T0 + i * 60_000),
        });
        expect(out.allowed).toBe(true);
      }

      // Simulate a new guard process: a brand-new ledger instance over the same durable file.
      const restartedLedger = createFilePassLedger(file);
      const afterRestart = await evaluatePass({
        pass: lifetime,
        requirements: requirement(String(45 * CENT)),
        ledger: restartedLedger,
        now: new Date(T0 + 3 * 60_000),
      });
      expect(afterRestart.allowed).toBe(false);
      expect(afterRestart.reasonCodes).toEqual([PASS_RULES.totalCap]);

      const lines = readFileSync(file, "utf8").trim().split("\n");
      expect(lines.length).toBe(3);
      expect(lines.filter((line) => JSON.parse(line).outcome === "allowed").length).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("control-01: two in-envelope payments are allowed through the pass and ledger", async () => {
    const ledger = createMemoryPassLedger();
    for (const [amount, payee] of [
      [String(10 * CENT), SHOP],
      [String(20 * CENT), DATA_API],
    ] as const) {
      const out = await evaluatePass({
        pass: pass(),
        requirements: requirement(amount, payee),
        ledger,
        now: new Date(T0 + 60_000),
      });
      expect(out.allowed).toBe(true);
    }
    expect(ledger.entries.filter((entry) => entry.outcome === "allowed")).toHaveLength(2);
  });

  it("theta-01: the policy's require_human_above turns a large payment into review, not pay or deny", async () => {
    const approvalPolicy = {
      ...policy,
      max_amount: { value: "5.00", asset: "USDC", decimals: 6 },
      require_human_above: { value: "1.00", asset: "USDC", decimals: 6 },
    };
    const large = pass({ maxPerCallUsdc: "5.00", maxPerDayUsdc: "10.00" });
    const smallCtx = {
      paymentRequired: { x402Version: 2, accepts: [requirement(String(20 * CENT))] },
      selectedRequirements: requirement(String(20 * CENT)),
    };
    const largeCtx = {
      paymentRequired: { x402Version: 2, accepts: [requirement(String(150 * CENT))] },
      selectedRequirements: requirement(String(150 * CENT)),
    };
    const small = await evaluateBeforeCreation(smallCtx, {
      policy: approvalPolicy,
      pass: large,
      ledger: createMemoryPassLedger(),
      now: new Date(T0 + 60_000),
    });
    expect(small).toBeUndefined();

    let reported: string | undefined;
    const escalated = await evaluateBeforeCreation(largeCtx, {
      policy: approvalPolicy,
      pass: large,
      ledger: createMemoryPassLedger(),
      now: new Date(T0 + 120_000),
      onReview: "refuse",
      onVerdict: (verdict) => {
        reported = verdict.verdict;
      },
    });
    // Main's #1032 turns a review into a refusal unless a step-up instrument answers it; the verdict
    // reported is still `review` (the suite's ESCALATE), never a silent pay or a policy deny.
    expect(escalated).toMatchObject({ abort: true });
    expect(reported).toBe("review");
    if (escalated && "reason" in escalated) expect(String(escalated.reason)).toMatch(/stepup_absent|require_human_above/);
  });

  it("fails closed when the ledger is unreadable or cannot record the spend", async () => {
    const corrupt = await evaluatePass({
      pass: pass(),
      requirements: requirement(String(5 * CENT)),
      ledger: {
        list: () => [{ passId: "pass_1", at: "not-a-time", amountAtomic: "50000", outcome: "allowed" }],
        append: () => {},
      },
      now: new Date(T0 + 60_000),
    });
    expect(corrupt.allowed).toBe(false);
    expect(corrupt.reasonCodes).toEqual([PASS_RULES.ledgerUnavailable]);

    const unwritable = await evaluatePass({
      pass: pass(),
      requirements: requirement(String(5 * CENT)),
      ledger: {
        list: () => [],
        append: () => {
          throw new Error("disk full");
        },
      },
      now: new Date(T0 + 60_000),
    });
    expect(unwritable.allowed).toBe(false);
    expect(unwritable.reasonCodes).toEqual([PASS_RULES.ledgerUnavailable]);
  });

  it("a malformed pass is refused rather than read as no pass", async () => {
    const out = await evaluatePass({
      pass: { id: "broken", maxPerCallUsdc: "0.50" },
      requirements: requirement(String(5 * CENT)),
      now: new Date(T0 + 60_000),
    });
    expect(out.allowed).toBe(false);
    expect(out.reasonCodes).toEqual([PASS_RULES.malformed]);
  });

  it("the client hook refuses a pass before payload creation and aborts", async () => {
    const hook = paystageClientHook({
      policy,
      pass: () => pass(),
      now: new Date(T0 + 8 * DAY),
    });
    const out = await hook({
      paymentRequired: { x402Version: 2, accepts: [requirement(String(5 * CENT))] },
      selectedRequirements: requirement(String(5 * CENT)),
    } as never);
    expect(out).toMatchObject({ abort: true });
    if (out && "reason" in out) expect(String(out.reason)).toMatch(/pass\.expired/);

    // evaluateBeforeCreation accepts the pass resolver and refuses before signing.
    const direct = await evaluateBeforeCreation(
      {
        paymentRequired: { x402Version: 2, accepts: [requirement(String(5 * CENT))] },
        selectedRequirements: requirement(String(5 * CENT)),
      },
      { policy, pass: () => pass(), now: new Date(T0 + 8 * DAY) },
    );
    expect(direct).toMatchObject({ abort: true });
  });

  it("#1826: a pass refuses accepts[0] but allows a sibling, so guardFetch pays", async () => {
    // The first option quotes a payee the pass does not allow; the second is inside it. Judging
    // accepts[0] alone refused the whole payment even though the seller offered a payable option.
    const wrap = vi.fn(() => async () => new Response("paid", { status: 200 }));
    const body = {
      x402Version: 2,
      resource: { url: "https://api.example.com/paid" },
      accepts: [
        { scheme: "exact", network: "eip155:8453", amount: "10000", asset: USDC, payTo: STRANGER, maxTimeoutSeconds: 60 },
        { scheme: "exact", network: "eip155:8453", amount: "10000", asset: USDC, payTo: SHOP, maxTimeoutSeconds: 60 },
      ],
    };
    const challenge = () =>
      new Response("{}", { status: 402, headers: { "payment-required": btoa(JSON.stringify(body)) } });
    const guarded = guardFetch(async () => challenge() as never, {
      policy: { ...policy, allowed_pay_to: [STRANGER, SHOP] },
      pass: pass(),
      ledger: createMemoryPassLedger(),
      now: new Date(T0 + 60_000),
      wrap: wrap as never,
    });
    const res = await guarded("https://api.example.com/paid");
    expect(res.headers.get("x-paystage-verdict")).toBe("pay");
    expect(wrap).toHaveBeenCalledOnce();
  });

  it("#1826: the ledger records the largest allowed sibling exactly once", async () => {
    const ledger = createMemoryPassLedger();
    const out = await evaluatePassOptions({
      pass: pass(),
      requirements: [
        requirement(String(5 * CENT), STRANGER), // refused: payee
        requirement(String(10 * CENT), SHOP), // allowed
        requirement(String(20 * CENT), DATA_API), // allowed
        requirement(String(30 * CENT), SHOP), // allowed, and the largest
      ],
      ledger,
      now: new Date(T0 + 60_000),
    });
    expect(out.allowed).toBe(true);
    expect(out.acceptIndex).toBe(3);
    const allowed = ledger.entries.filter((entry) => entry.outcome === "allowed");
    expect(allowed).toHaveLength(1);
    expect(allowed[0]!.amountAtomic).toBe(String(30 * CENT));
  });

  it("#1826: when every sibling is refused, the refusal names each one's rule", async () => {
    const out = await evaluatePassOptions({
      pass: pass(),
      requirements: [
        requirement(String(5 * CENT), STRANGER), // pass.payee
        requirement(String(60 * CENT), SHOP), // pass.per_call_cap
      ],
      now: new Date(T0 + 60_000),
    });
    expect(out.allowed).toBe(false);
    expect(out.reasonCodes).toContain(PASS_RULES.payee);
    expect(out.reasonCodes).toContain(PASS_RULES.perCallCap);
  });

  it("#1826: the client hook checks every accept when no option is selected yet", async () => {
    const out = await evaluateBeforeCreation(
      {
        paymentRequired: {
          x402Version: 2,
          accepts: [requirement(String(5 * CENT), STRANGER), requirement(String(5 * CENT), SHOP)],
        },
      },
      { policy, pass: pass(), ledger: createMemoryPassLedger(), now: new Date(T0 + 60_000) },
    );
    expect(out).toBeUndefined();
  });
});
