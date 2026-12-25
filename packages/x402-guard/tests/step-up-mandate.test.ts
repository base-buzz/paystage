import { describe, it, expect } from "vitest";
import { issue, revoke, type Mandate, type MandateScope } from "@paystage/mandate";
import { resolveStepUp, type StepUpMandateInstrument } from "../src/index.js";
import { evaluateBeforeCreation } from "../src/client-hook.js";

/**
 * #1041: a `pre_signed_allowance` answer presented as a signed mandate.
 *
 * The difference from a plain instrument is that the guard verifies the envelope itself, so a payee
 * or amount beside it proves nothing: every scope check reads the signed object.
 */

const USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const PAY_TO = "0x209693Bc6afc0C5328bA36FaF03C514EF312287C";
const OTHER_PAY_TO = "0x2222222222222222222222222222222222222222";
const ATOMIC = "600000"; // 0.60 USDC

const SCOPE: MandateScope = { per_payment: "2.00", window_amount: "20.00", window_seconds: 86400 };
const ISSUED = "2026-11-01T00:00:00.000Z";
const EXPIRES = "2026-12-01T00:00:00.000Z";
const NOW = Date.parse("2026-11-15T12:00:00.000Z");

const stepUp = {
  schema: "paystage.step-up.v1" as const,
  trigger: "step_up.amount" as const,
  threshold: "0.50 USDC",
  answers: ["pre_signed_allowance" as const],
  fallback: "human" as const,
};

const packet = {
  schema: "paystage.review-packet.v1" as const,
  amount: {
    value: "0.60",
    symbol: "USDC",
    atomic: ATOMIC,
    share: { of: "step_up.amount" as const, denominator: "0.50 USDC", ratio: "120%" },
  },
  payee: { address: PAY_TO, network: "eip155:84532", asset: USDC, symbol: "USDC" },
  rule: "step_up.amount: over threshold",
  checked: [],
  not_checked: [],
  decision: { question: "Pay 0.60 USDC?", options: ["pay", "refuse"] as [string, string] },
};

async function keypair(kid = "k-test") {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as Record<string, unknown>;
  return { privateKey: pair.privateKey, jwk: { ...jwk, kid, use: "sig", alg: "ES256" } };
}

async function signed(
  overrides: { scope?: MandateScope; expires_at?: string; serial?: string; allowed_payees?: string[] } = {},
) {
  const keys = await keypair();
  const mandate = await issue(
    {
      principal: "Northwind Ltd",
      agent: "shopping-agent-7",
      serial: overrides.serial ?? "vch_0123456789abcdefghijkl",
      scope: overrides.scope ?? { ...SCOPE, ...(overrides.allowed_payees === undefined ? {} : { allowed_payees: overrides.allowed_payees }) },
      issued_at: ISSUED,
      expires_at: overrides.expires_at ?? EXPIRES,
    },
    { privateKey: keys.privateKey, kid: keys.jwk.kid as string, now: new Date(ISSUED) },
  );
  return { mandate, keys };
}

function credential(mandate: unknown, keys: Awaited<ReturnType<typeof keypair>>, extra: Partial<StepUpMandateInstrument> = {}): StepUpMandateInstrument {
  return { id: "mandate-1", answer: "pre_signed_allowance", mandate, keys: [keys.jwk], ...extra };
}

describe("resolveStepUp — a pre_signed_allowance mandate (#1041)", () => {
  it("proceeds with a verified mandate and records the serial, the unchecked window and the revocation state", async () => {
    const { mandate, keys } = await signed();
    const result = await resolveStepUp(stepUp, packet, [credential(mandate, keys)], NOW);

    expect(result).toMatchObject({
      ok: true,
      authorisation: {
        answer: "pre_signed_allowance",
        instrumentId: "mandate-1",
        mandateSerial: mandate.serial,
        unchecked: ["scope.window_amount"],
        revocation: "unverified",
      },
    });
  });

  it("reports the revocation check as checked when signed statements are supplied", async () => {
    const { mandate, keys } = await signed();
    const result = await resolveStepUp(stepUp, packet, [credential(mandate, keys, { revocations: [] })], NOW);

    expect(result).toMatchObject({ ok: true, authorisation: { revocation: "checked" } });
  });

  it("refuses an expired mandate and names the expiry", async () => {
    const { mandate, keys } = await signed();
    const result = await resolveStepUp(stepUp, packet, [credential(mandate, keys)], Date.parse(EXPIRES) + 1000);

    expect(result).toMatchObject({ ok: false, code: "stepup_mandate_expired" });
    if (!result.ok) expect(result.detail).toMatch(/expired/);
  });

  it("refuses a mandate at the exact expires_at instant (now < expires_at is strict)", async () => {
    const { mandate, keys } = await signed();
    const result = await resolveStepUp(stepUp, packet, [credential(mandate, keys)], Date.parse(EXPIRES));

    expect(result).toMatchObject({ ok: false, code: "stepup_mandate_expired" });
    if (!result.ok) expect(result.detail).toMatch(/expires_at/);
  });

  it("refuses an unsigned mandate rather than reading it as an allowance", async () => {
    const { mandate, keys } = await signed();
    const { signature: _signature, ...unsigned } = mandate;
    const result = await resolveStepUp(stepUp, packet, [credential(unsigned, keys)], NOW);

    expect(result).toMatchObject({ ok: false, code: "stepup_mandate_unsigned" });
  });

  it("refuses a mandate whose scope was altered after signing", async () => {
    const { mandate, keys } = await signed();
    const tampered: Mandate = { ...mandate, scope: { ...mandate.scope, per_payment: "200.00" } };
    const result = await resolveStepUp(stepUp, packet, [credential(tampered, keys)], NOW);

    expect(result).toMatchObject({ ok: false, code: "stepup_mandate_invalid" });
    if (!result.ok) expect(result.detail).toMatch(/tampered/);
  });

  it("refuses a mandate signed by a key the caller did not supply", async () => {
    const { mandate } = await signed();
    const other = await keypair("k-other");
    const result = await resolveStepUp(stepUp, packet, [credential(mandate, other)], NOW);

    expect(result).toMatchObject({ ok: false, code: "stepup_mandate_invalid" });
    if (!result.ok) expect(result.detail).toMatch(/unknown-kid/);
  });

  it("refuses a revoked mandate and names the serial", async () => {
    const { mandate, keys } = await signed();
    const revocation = await revoke(mandate, { privateKey: keys.privateKey, kid: keys.jwk.kid as string });
    const result = await resolveStepUp(stepUp, packet, [credential(mandate, keys, { revocations: [revocation] })], NOW);

    expect(result).toMatchObject({ ok: false, code: "stepup_mandate_revoked" });
    if (!result.ok) expect(result.detail).toContain(mandate.serial);
  });

  it("refuses a mandate whose allowed_payees does not include the packet payee", async () => {
    const { mandate, keys } = await signed({ allowed_payees: [OTHER_PAY_TO] });
    const result = await resolveStepUp(stepUp, packet, [credential(mandate, keys)], NOW);

    expect(result).toMatchObject({ ok: false, code: "stepup_mandate_payee_mismatch" });
    if (!result.ok) expect(result.detail).toContain(PAY_TO);
  });

  it("proceeds when the payee allow-list contains the packet payee in a different case", async () => {
    const { mandate, keys } = await signed({ allowed_payees: [PAY_TO.toLowerCase()] });
    const result = await resolveStepUp(stepUp, packet, [credential(mandate, keys)], NOW);

    expect(result).toMatchObject({ ok: true });
  });

  it("refuses a payment above the mandate's per_payment cap", async () => {
    const { mandate, keys } = await signed({ scope: { ...SCOPE, per_payment: "0.50" } });
    const result = await resolveStepUp(stepUp, packet, [credential(mandate, keys)], NOW);

    expect(result).toMatchObject({ ok: false, code: "stepup_mandate_per_payment_exceeded" });
    if (!result.ok) expect(result.detail).toContain("0.50");
  });

  it("refuses a mandate answer the step_up did not offer", async () => {
    const { mandate, keys } = await signed();
    const result = await resolveStepUp(
      { ...stepUp, answers: ["second_key"] },
      packet,
      [credential(mandate, keys)],
      NOW,
    );

    expect(result).toMatchObject({ ok: false, code: "stepup_instrument_answer_not_offered" });
  });

  it("the client hook proceeds on a verified mandate and records the serial on the verdict", async () => {
    const { mandate, keys } = await signed();
    const seen: Array<Record<string, unknown>> = [];
    const out = await evaluateBeforeCreation(
      {
        paymentRequired: {
          x402Version: 2,
          accepts: [
            {
              scheme: "exact",
              network: "eip155:84532",
              amount: ATOMIC,
              asset: USDC,
              payTo: PAY_TO,
              maxTimeoutSeconds: 300,
            },
          ],
        },
        selectedRequirements: {
          scheme: "exact",
          network: "eip155:84532",
          amount: ATOMIC,
          asset: USDC,
          payTo: PAY_TO,
          maxTimeoutSeconds: 300,
        },
      },
      {
        policy: {
          version: 1,
          max_amount: { value: "1.00", asset: "USDC", decimals: 6 },
          allowed_pay_to: [PAY_TO],
          allowed_assets: [{ symbol: "USDC", decimals: 6, address: USDC, network: "eip155:84532" }],
          allowed_networks: ["eip155:84532"],
          max_timeout_seconds: 300,
          unknown_payee: "deny",
          step_up: {
            amount_above: { value: "0.50", asset: "USDC", decimals: 6 },
            answers: ["pre_signed_allowance"],
          },
        },
        stepUpInstruments: [credential(mandate, keys)],
        now: new Date(NOW),
        onVerdict: (v) => seen.push(v as unknown as Record<string, unknown>),
      },
    );

    expect(out).toMatchObject({ proceed: true, stepUpAnswer: { answer: "pre_signed_allowance", instrumentId: "mandate-1" } });
    expect(seen.at(-1)?.stepUpAnswer).toMatchObject({ mandateSerial: mandate.serial });
  });
});
