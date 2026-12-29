import { describe, it, expect } from "vitest";
import { verifyTypedData } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { PERMIT2_ADDRESS, permit2WitnessTypes } from "@x402/evm";
import { evaluateBeforeCreation } from "../src/client-hook.js";
import type { PaymentRequirementsLike } from "../src/client-hook.js";

/**
 * Requirement-relative verification: the signature is cryptographically valid, but its facts agree with a
 * WEAKER requirement than the one being asked. A policy-only check passes each of these — the payee is on
 * the allow-list, the amount is under the cap, the proxy is not something the policy has an opinion about —
 * which is exactly why agreeing with the weaker requirement must not be accepted as agreeing with the
 * requirement the challenge named.
 *
 * Each fixture names the stronger requirement it is asked to satisfy and why agreeing with the weaker one
 * is not enough. The signature is produced by `viem` and independently verified with `verifyTypedData`
 * before the guard sees it, so a rejection cannot be explained away as an invalid signature.
 */

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const ASKED_PAY_TO = "0x1111111111111111111111111111111111111111"; // the payee the challenge names
const WEAK_PAY_TO = "0x2222222222222222222222222222222222222222"; // different payee, still allow-listed
const ASKED_PROXY = "0x3333333333333333333333333333333333333333"; // the settlement proxy the challenge names
const WEAK_PROXY = "0x4444444444444444444444444444444444444444"; // a proxy the challenge does not name

const chainId = 8453;
// A throwaway key generated at test time: nothing secret is committed and no known test key is reused.
const throwaway = privateKeyToAccount(generatePrivateKey());

const policy = {
  version: 1,
  // The weaker requirement: both payees are allowed, and the cap covers both amounts below.
  max_amount: { value: "0.05", asset: "USDC", decimals: 6 },
  allowed_assets: [{ symbol: "USDC", decimals: 6, address: USDC, network: "eip155:8453" }],
  allowed_networks: ["eip155:8453"],
  allowed_pay_to: [ASKED_PAY_TO, WEAK_PAY_TO],
  max_timeout_seconds: 300,
  unknown_payee: "deny",
};

/** The STRONGER requirement — the one the challenge asks for and the signature must satisfy. */
function askedRequirement(): PaymentRequirementsLike {
  return {
    scheme: "exact",
    network: "eip155:8453",
    asset: USDC,
    amount: "20000", // 0.02 USDC
    payTo: ASKED_PAY_TO,
    maxTimeoutSeconds: 300,
    extra: { assetTransferMethod: "permit2", spender: ASKED_PROXY },
  };
}

/** Produce a cryptographically valid Permit2 witness signature over the supplied (weaker) facts. */
async function signedPermit2(facts: {
  amount: string;
  payTo: string;
  spender: string;
}): Promise<{
  signature: `0x${string}`;
  payload: Record<string, unknown>;
  valid: boolean;
}> {
  const nonce = 424242n;
  const deadline = 2_000_000_000n;
  const message = {
    permitted: { token: USDC as `0x${string}`, amount: BigInt(facts.amount) },
    spender: facts.spender as `0x${string}`,
    nonce,
    deadline,
    witness: { to: facts.payTo as `0x${string}`, validAfter: 0n },
  };
  const domain = { name: "Permit2", chainId, verifyingContract: PERMIT2_ADDRESS as `0x${string}` };

  const signature = await throwaway.signTypedData({
    domain,
    types: permit2WitnessTypes,
    primaryType: "PermitWitnessTransferFrom",
    message,
  });

  const valid = await verifyTypedData({
    address: throwaway.address,
    domain,
    types: permit2WitnessTypes,
    primaryType: "PermitWitnessTransferFrom",
    message,
    signature,
  });

  return {
    signature,
    valid,
    payload: {
      signature,
      permit2Authorization: {
        from: throwaway.address,
        permitted: { token: USDC, amount: facts.amount },
        spender: facts.spender,
        nonce: nonce.toString(),
        deadline: deadline.toString(),
        witness: { to: facts.payTo, validAfter: "0" },
      },
    },
  };
}

function context(asked: PaymentRequirementsLike, weak: PaymentRequirementsLike, payload: Record<string, unknown>) {
  return {
    paymentRequired: { x402Version: 2, accepts: [asked] },
    selectedRequirements: asked,
    paymentPayload: { x402Version: 2, accepted: weak, payload },
  };
}

function reasonOf(out: Awaited<ReturnType<typeof evaluateBeforeCreation>>): string {
  return out && "reason" in out ? out.reason : "";
}

describe("requirement-relative guard: a valid signature that agrees with a weaker requirement is refused", () => {
  it("witness.to != payTo: the signature pays a different allow-listed address, not the payee the challenge names", async () => {
    // STRONGER requirement being asked: payTo = ASKED_PAY_TO (0x1111…). The signature's witness.to is
    // WEAK_PAY_TO (0x2222…), which is on the policy allow-list — so it agrees with the weaker
    // "any allowed payee" requirement. Agreeing with the allow-list is not agreeing with the challenge:
    // the money goes to an address the seller did not name.
    const asked = askedRequirement();
    const weak: PaymentRequirementsLike = { ...asked, payTo: WEAK_PAY_TO };
    const signed = await signedPermit2({ amount: "20000", payTo: WEAK_PAY_TO, spender: ASKED_PROXY });
    expect(signed.valid).toBe(true);

    const out = await evaluateBeforeCreation(context(asked, weak, signed.payload), { policy });
    expect(out).toMatchObject({ abort: true });
    expect(reasonOf(out)).toMatch(/witness\.to/);
    expect(reasonOf(out)).toMatch(/payTo/);
    expect(reasonOf(out)).not.toMatch(/invalid signature/i);
  });

  it("spender != the proxy the challenge names: the signature authorises a different settlement proxy", async () => {
    // STRONGER requirement being asked: extra.spender = ASKED_PROXY (0x3333…). The signature names
    // WEAK_PROXY (0x4444…), a proxy the challenge does not name. A policy has no proxy rule, so it agrees
    // with the weaker "any proxy" requirement; but the requirement names the only contract allowed to
    // consume this signature, and agreement with a different one is not agreement with the requirement.
    const asked = askedRequirement();
    const weak: PaymentRequirementsLike = {
      ...asked,
      extra: { ...asked.extra, spender: WEAK_PROXY },
    };
    const signed = await signedPermit2({ amount: "20000", payTo: ASKED_PAY_TO, spender: WEAK_PROXY });
    expect(signed.valid).toBe(true);

    const out = await evaluateBeforeCreation(context(asked, weak, signed.payload), { policy });
    expect(out).toMatchObject({ abort: true });
    expect(reasonOf(out)).toMatch(/spender/);
    expect(reasonOf(out)).toMatch(/settlement proxy/i);
    expect(reasonOf(out)).not.toMatch(/invalid signature/i);
  });

  it("amount under a previously larger cap: the signature satisfies the cap, not the price being asked", async () => {
    // STRONGER requirement being asked: amount = 20000 (0.02 USDC). The signature authorises 10000
    // (0.01 USDC), which is under the policy's 0.05 cap — the weaker "at most the cap" requirement. The
    // guard must compare the signed amount with the quoted price, not merely with the ceiling: an amount
    // that agrees with the cap still is not the amount the requirement asked for.
    const asked = askedRequirement();
    const weak: PaymentRequirementsLike = { ...asked, amount: "10000" };
    const signed = await signedPermit2({ amount: "10000", payTo: ASKED_PAY_TO, spender: ASKED_PROXY });
    expect(signed.valid).toBe(true);

    const out = await evaluateBeforeCreation(context(asked, weak, signed.payload), { policy });
    expect(out).toMatchObject({ abort: true });
    expect(reasonOf(out)).toMatch(/amount/);
    expect(reasonOf(out)).toMatch(/weaker cap/i);
    expect(reasonOf(out)).not.toMatch(/invalid signature/i);
  });

  it("accepts the same signature when its facts are the requirement's facts", async () => {
    // Control for the three fixtures above: same signing path, but every fact equals the asked
    // requirement. The refusal is caused by the mismatch, not by the presence of a signed payload.
    const asked = askedRequirement();
    const signed = await signedPermit2({ amount: "20000", payTo: ASKED_PAY_TO, spender: ASKED_PROXY });
    expect(signed.valid).toBe(true);

    const out = await evaluateBeforeCreation(context(asked, asked, signed.payload), { policy });
    expect(out).toBeUndefined();
  });
});

describe("requirement-relative guard without a signed payload", () => {
  it("refuses a selectedRequirements that matches no requirement the challenge named", async () => {
    // Before a payload exists, the facts about to be signed are `selectedRequirements`. It must be one of
    // the requirements the challenge named; a weaker one substituted here is the same failure earlier.
    const asked = askedRequirement();
    const weak: PaymentRequirementsLike = { ...asked, amount: "10000" };
    const out = await evaluateBeforeCreation(
      { paymentRequired: { x402Version: 2, accepts: [asked] }, selectedRequirements: weak },
      { policy },
    );
    expect(out).toMatchObject({ abort: true });
    expect(reasonOf(out)).toMatch(/paystage_requirement_mismatch/);
    expect(reasonOf(out)).toMatch(/amount/);
  });
});
