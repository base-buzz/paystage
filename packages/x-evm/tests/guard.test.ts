import { describe, it, expect } from "vitest";
import { guardScheme, PaymentRefusedError, createGuardedScheme } from "../src/index.js";

/**
 * The guard's whole job is to make signing unreachable on a denial. These tests count signatures:
 * a refusal that still leaves one payload created is the failure mode that matters.
 */

const policy = {
  version: 1,
  max_amount: { value: "5", asset: "USDC", decimals: 6 },
  allowed_pay_to: ["0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE"],
  allowed_assets: [
    {
      symbol: "USDC",
      decimals: 6,
      address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      network: "eip155:8453",
    },
  ],
  allowed_networks: ["eip155:8453"],
  max_timeout_seconds: 300,
  unknown_payee: "deny",
} as never;

const ok = {
  scheme: "exact",
  network: "eip155:8453",
  amount: "2000",
  asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  payTo: "0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE",
  maxTimeoutSeconds: 300,
};

const overCap = { ...ok, amount: "9000000" };
const stranger = { ...ok, payTo: "0x6160000000000000000000000000000000003757" };

function fakeScheme() {
  const calls = { created: 0 };
  return {
    calls,
    async createPaymentPayload(_v: number, _r: unknown, _c?: unknown) {
      calls.created += 1;
      return { payload: "signed" };
    },
  };
}

describe("guardScheme", () => {
  it("lets an allowed payment through and signs once", async () => {
    const scheme = fakeScheme();
    guardScheme(scheme, { policy });
    const payload = await scheme.createPaymentPayload(2, ok);
    expect(payload).toEqual({ payload: "signed" });
    expect(scheme.calls.created).toBe(1);
  });

  it("refuses over the cap and never signs", async () => {
    const scheme = fakeScheme();
    guardScheme(scheme, { policy });
    await expect(scheme.createPaymentPayload(2, overCap)).rejects.toBeInstanceOf(PaymentRefusedError);
    expect(scheme.calls.created).toBe(0);
  });

  it("refuses an unknown payee and never signs", async () => {
    const scheme = fakeScheme();
    guardScheme(scheme, { policy });
    await expect(scheme.createPaymentPayload(2, stranger)).rejects.toBeInstanceOf(PaymentRefusedError);
    expect(scheme.calls.created).toBe(0);
  });

  it("reports the verdict even when it refuses", async () => {
    const scheme = fakeScheme();
    const seen: string[] = [];
    guardScheme(scheme, { policy, onVerdict: (v) => seen.push(v.decision) });
    await expect(scheme.createPaymentPayload(2, overCap)).rejects.toThrow();
    expect(seen).toEqual(["do_not_pay"]);
  });

  it("carries the reason text into the error, not just a code", async () => {
    const scheme = fakeScheme();
    guardScheme(scheme, { policy });
    // The reason names the offending address — that is what a human pastes into a policy fix.
    await expect(scheme.createPaymentPayload(2, stranger)).rejects.toThrow(/0x6160|allowed_pay_to/i);
  });

  it("returns the same object, so instanceof checks keep working", () => {
    class Scheme {
      async createPaymentPayload() {
        return {};
      }
    }
    const s = new Scheme();
    expect(guardScheme(s, { policy })).toBe(s);
    expect(s).toBeInstanceOf(Scheme);
  });

  it("guards Circle's batching scheme without touching its other hooks", async () => {
    // @circle-fin/x402-batching's BatchEvmScheme exposes createPaymentPayload like every other scheme,
    // plus batching hooks it needs. The guard wraps only the one method, so the rest must survive
    // untouched — that is the difference between a wrapper and a reimplementation.
    const calls = { created: 0, before: 0 };
    const batching = {
      async onBeforePaymentCreation() { calls.before += 1; return undefined; },
      async createPaymentPayload(_v: number, _r: unknown) { calls.created += 1; return { payload: "batched" }; },
      async signAuthorization() { return "0xsig"; },
    };
    const guarded = guardScheme(batching, { policy });
    expect(guarded.signAuthorization).toBe(batching.signAuthorization);
    await guarded.onBeforePaymentCreation();
    expect(calls.before).toBe(1);
    await expect(guarded.createPaymentPayload(2, overCap)).rejects.toBeInstanceOf(PaymentRefusedError);
    expect(calls.created).toBe(0);
    const allowed = await guarded.createPaymentPayload(2, ok);
    expect(allowed).toEqual({ payload: "batched" });
    expect(calls.created).toBe(1);
  });

  it("guards a Solana scheme too — the guard is transport-agnostic", async () => {
    // @x402/svm's ExactSvmScheme exposes createPaymentPayload like the EVM one. The guard wraps the
    // method, not the chain, so a Solana payment is evaluated by the same policy — the network field
    // is what the policy decides on, and an eip155-only policy refuses it.
    const calls = { created: 0 };
    const svm = {
      async createPaymentPayload(_v: number, _r: unknown) {
        calls.created += 1;
        return { payload: "svm-signed" };
      },
    };
    const guarded = guardScheme(svm, { policy });
    const solanaChallenge = {
      ...ok,
      network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
    };
    await expect(guarded.createPaymentPayload(2, solanaChallenge)).rejects.toBeInstanceOf(
      PaymentRefusedError,
    );
    expect(calls.created).toBe(0);
  });

  it("createGuardedScheme constructs and guards in one step", async () => {
    class Scheme {
      created = 0;
      constructor(public signer: string) {}
      async createPaymentPayload(_v: number, _r: unknown) {
        this.created += 1;
        return {};
      }
    }
    const s = createGuardedScheme(Scheme, ["signer"] as never, { policy });
    expect(s.signer).toBe("signer");
    await expect(s.createPaymentPayload(2, overCap)).rejects.toThrow();
    expect(s.created).toBe(0);
  });
});

describe("guardScheme — batch-settlement policy is evaluated on the deposit (#1283)", () => {
  const tightPolicy = {
    ...(policy as Record<string, unknown>),
    max_amount: { value: "0.005", asset: "USDC", decimals: 6 },
  } as never;
  const batchAccept = {
    ...ok,
    scheme: "batch-settlement",
    amount: "2000",
    extra: { watch: true, channel: "0x4020074e9dF2ce1deE5A9C1b5c3f541D02a10003", minDeposit: "20000" },
  };

  it("refuses a batch call whose per-call price fits the cap but whose deposit does not", async () => {
    const scheme = fakeScheme() as ReturnType<typeof fakeScheme> & { scheme?: string };
    scheme.scheme = "batch-settlement";
    const seen: Array<{ amount?: string; settlement?: string }> = [];
    guardScheme(scheme, { policy: tightPolicy, onVerdict: (v) => seen.push({ amount: v.amount, settlement: v.settlement }) });
    await expect(scheme.createPaymentPayload(2, batchAccept)).rejects.toBeInstanceOf(PaymentRefusedError);
    expect(scheme.calls.created).toBe(0);
    // The policy saw the deposit (20000 atomic = $0.02), not the $0.002 per-call price.
    expect(seen).toEqual([{ amount: "20000", settlement: "voucher" }]);
  });

  it("lets a batch deposit through when the cap covers the deposit, and signs once", async () => {
    const scheme = fakeScheme() as ReturnType<typeof fakeScheme> & { scheme?: string };
    scheme.scheme = "batch-settlement";
    const seen: Array<{ amount?: string; settlement?: string }> = [];
    guardScheme(scheme, { policy: tightPolicy, onVerdict: (v) => seen.push({ amount: v.amount, settlement: v.settlement }) });
    const depositFits = { ...batchAccept, extra: { ...batchAccept.extra, minDeposit: "4000" } };
    await expect(scheme.createPaymentPayload(2, depositFits)).resolves.toEqual({ payload: "signed" });
    expect(scheme.calls.created).toBe(1);
    expect(seen).toEqual([{ amount: "4000", settlement: "voucher" }]);
  });

  it("falls back to the scheme's deposit multiplier when the challenge announces no minDeposit", async () => {
    const scheme = {
      ...fakeScheme(),
      scheme: "batch-settlement",
      depositPolicy: { depositMultiplier: 5 },
    };
    const seen: Array<{ amount?: string }> = [];
    guardScheme(scheme, { policy: tightPolicy, onVerdict: (v) => seen.push({ amount: v.amount }) });
    await expect(
      scheme.createPaymentPayload(2, { ...batchAccept, extra: { channel: "0x4020" } }),
    ).rejects.toBeInstanceOf(PaymentRefusedError);
    expect(seen[0]?.amount).toBe("10000");
    expect(scheme.calls.created).toBe(0);
  });
});
