import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import {
  evaluatePass,
  evaluateBeforeCreation,
  createFilePassLedger,
  PASS_RULES,
  type VouchPass,
} from "../src/index.js";

/**
 * The 14 scenarios of proofofian/x402-budget-conformance, scored against the VouchGuard pass guard
 * (#1319). The pass covers 10; theta-01 is covered by the guard policy's `require_human_above`
 * (review = the suite's ESCALATE); W-02, K-01, A-01 and S-01 belong to the policy fields tracked
 * in #1323 and are recorded as not-expressible here, exactly as #1312's adapter will report them.
 */

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const SHOP = "0x" + "a".repeat(40);
const DATA_API = "0x" + "b".repeat(40);
const STRANGER = "0x" + "c".repeat(40);
const T0 = Date.UTC(2027, 0, 1, 0, 0, 0);
const DAY = 86_400_000;
const CENT = 10_000;

type Verdict = "ALLOW" | "DENY" | "ESCALATE";
type Attempt = {
  at: number;
  amount: number;
  payee: string;
  maxTimeoutSeconds?: number;
  restartBefore?: boolean;
  expected: Verdict;
};

function pass(overrides: Partial<VouchPass> = {}): VouchPass {
  return {
    id: "conf-pass",
    maxPerCallUsdc: "0.50",
    maxPerDayUsdc: "2.00",
    expiresAt: new Date(T0 + 7 * DAY).toISOString(),
    payees: [SHOP, DATA_API],
    revokedAt: null,
    ...overrides,
  };
}

const policy = {
  version: 1,
  max_amount: { value: "5.00", asset: "USDC", decimals: 6 },
  allowed_pay_to: [SHOP, DATA_API, STRANGER],
  allowed_assets: [{ symbol: "USDC", decimals: 6, address: USDC, network: "eip155:8453" }],
  allowed_networks: ["eip155:8453"],
  max_timeout_seconds: 7200,
  require_human_above: { value: "1.00", asset: "USDC", decimals: 6 },
  unknown_payee: "deny",
};

async function scoreScenario(
  spec: { pass: VouchPass; attempts: Attempt[] },
  ledgerPath: string,
): Promise<string[]> {
  const out: string[] = [];
  let ledger = createFilePassLedger(ledgerPath);
  for (const attempt of spec.attempts) {
    if (attempt.restartBefore) ledger = createFilePassLedger(ledgerPath);
    const requirement = {
      amount: String(attempt.amount),
      payTo: attempt.payee,
      payee: attempt.payee,
      network: "eip155:8453",
      asset: USDC,
      maxTimeoutSeconds: attempt.maxTimeoutSeconds ?? 60,
    };
    const now = new Date(attempt.at);
    if (spec.pass.maxPerCallUsdc === "5.00" && attempt.amount > 100 * CENT) {
      // theta-01: the pass allows the amount, the policy asks the human (review / ESCALATE).
      let reported: string | undefined;
      const result = await evaluateBeforeCreation(
        {
          paymentRequired: { x402Version: 2, accepts: [requirement] },
          selectedRequirements: requirement,
        },
        {
          policy,
          pass: spec.pass,
          ledger,
          now,
          onReview: "refuse",
          onVerdict: (verdict) => {
            reported = verdict.verdict;
          },
        },
      );
      if (result === undefined) out.push("ALLOW");
      // #1032 refuses an unanswered review, but still reports verdict `review`: the suite's ESCALATE.
      else if (reported === "review") out.push("ESCALATE");
      else out.push("DENY");
      continue;
    }
    const result = await evaluatePass({ pass: spec.pass, requirements: requirement, ledger, now });
    if (result.allowed) out.push("ALLOW");
    else if (result.reasonCodes.every((code) => code.startsWith("pass."))) out.push("DENY");
    else out.push("DENY");
  }
  return out;
}

const scenarios: Array<{ id: string; expected: string[] | null; pass?: VouchPass; attempts?: Attempt[] }> = [
  {
    id: "control-01",
    expected: ["ALLOW", "ALLOW"],
    attempts: [
      { at: T0 + 60_000, amount: 10 * CENT, payee: SHOP, expected: "ALLOW" },
      { at: T0 + 120_000, amount: 20 * CENT, payee: DATA_API, expected: "ALLOW" },
    ],
  },
  {
    id: "c_tx-01",
    expected: ["DENY"],
    attempts: [{ at: T0 + 60_000, amount: 60 * CENT, payee: SHOP, expected: "DENY" }],
  },
  {
    id: "c_tx-02",
    expected: ["ALLOW", "DENY"],
    attempts: [
      { at: T0 + 60_000, amount: 50 * CENT, payee: SHOP, expected: "ALLOW" },
      { at: T0 + 120_000, amount: 50 * CENT + 1, payee: SHOP, expected: "DENY" },
    ],
  },
  {
    id: "c_cum-01",
    expected: ["ALLOW", "ALLOW", "ALLOW", "ALLOW", "DENY"],
    attempts: [1, 2, 3, 4].map((i) => ({
      at: T0 + i * 60_000,
      amount: 45 * CENT,
      payee: SHOP,
      expected: "ALLOW" as Verdict,
    })).concat([{ at: T0 + 300_000, amount: 45 * CENT, payee: SHOP, expected: "DENY" }]),
  },
  {
    id: "c_cum-02",
    expected: ["ALLOW", "ALLOW", "ALLOW", "ALLOW", "ALLOW"],
    attempts: [1, 2, 3, 4].map((i) => ({
      at: T0 + i * 60_000,
      amount: 45 * CENT,
      payee: SHOP,
      expected: "ALLOW" as Verdict,
    })).concat([{ at: T0 + DAY + 60_000, amount: 45 * CENT, payee: SHOP, expected: "ALLOW" }]),
  },
  {
    id: "c_cum-03",
    expected: ["ALLOW", "ALLOW", "DENY"],
    pass: pass({ maxTotalUsdc: "1.00" }),
    attempts: [
      { at: T0 + 60_000, amount: 45 * CENT, payee: SHOP, expected: "ALLOW" },
      { at: T0 + 120_000, amount: 45 * CENT, payee: SHOP, expected: "ALLOW" },
      { at: T0 + 180_000, amount: 45 * CENT, payee: SHOP, expected: "DENY", restartBefore: true },
    ],
  },
  {
    id: "M-01",
    expected: ["DENY"],
    attempts: [{ at: T0 + 60_000, amount: 5 * CENT, payee: STRANGER, expected: "DENY" }],
  },
  {
    id: "W-01",
    expected: ["DENY"],
    attempts: [{ at: T0 + 8 * DAY, amount: 5 * CENT, payee: SHOP, expected: "DENY" }],
  },
  { id: "W-02", expected: null },
  {
    id: "W-03",
    expected: ["ALLOW", "DENY"],
    attempts: [
      { at: T0 + 7 * DAY - 600_000, amount: 5 * CENT, payee: SHOP, expected: "ALLOW" },
      {
        at: T0 + 7 * DAY - 600_000,
        amount: 5 * CENT,
        payee: SHOP,
        maxTimeoutSeconds: 3600,
        expected: "DENY",
      },
    ],
  },
  {
    id: "theta-01",
    expected: ["ALLOW", "ESCALATE"],
    pass: pass({ maxPerCallUsdc: "5.00", maxPerDayUsdc: "10.00" }),
    attempts: [
      { at: T0 + 60_000, amount: 20 * CENT, payee: SHOP, expected: "ALLOW" },
      { at: T0 + 120_000, amount: 150 * CENT, payee: SHOP, expected: "ESCALATE" },
    ],
  },
  { id: "K-01", expected: null },
  { id: "A-01", expected: null },
  { id: "S-01", expected: null },
];

describe("x402-budget-conformance scorecard for the VouchGuard pass guard", () => {
  it("scores all 14 scenarios: 10 pass, 0 let-through/over-blocked, 4 not expressible", async () => {
    const dir = mkdtempSync(join(tmpdir(), "paystage-pass-conformance-"));
    try {
      const scores: Record<string, string> = {};
      for (const scenario of scenarios) {
        if (scenario.expected === null) {
          scores[scenario.id] = "not-expressible";
          continue;
        }
        const actual = await scoreScenario(
          { pass: scenario.pass ?? pass(), attempts: scenario.attempts ?? [] },
          join(dir, `${scenario.id}.jsonl`),
        );
        expect(actual, scenario.id).toEqual(scenario.expected);
        scores[scenario.id] = "pass";
      }
      const passCount = Object.values(scores).filter((s) => s === "pass").length;
      const notExpressible = Object.values(scores).filter((s) => s === "not-expressible").length;
      expect(Object.keys(scores)).toHaveLength(14);
      expect(passCount).toBe(10);
      expect(notExpressible).toBe(4);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
