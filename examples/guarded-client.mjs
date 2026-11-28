#!/usr/bin/env node
/**
 * The gate inside `@x402/fetch`, end to end, with no network and no key.
 *
 * A fake 402 and a fake scheme stand in for a seller and a signer. The only real things are the wrapper, the
 * client and PayStage's policy — which is the point: the check runs where the 402 arrives, before the scheme
 * is asked to produce a signature.
 *
 *   node examples/guarded-client.mjs
 *
 * Exit 0 when both cases match · 1 otherwise.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { x402Client } from "@x402/fetch";
import { guardedFetch } from "../packages/x402-guarded-client/dist/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const strict = JSON.parse(readFileSync(join(HERE, "policies/strict.json"), "utf8"));
/**
 * The strict fixture steps up the first payment to a new payee, and this demo has no payer history to pass
 * through the hook. Dropping `step_up` keeps the cap and the allow-list — the two rules the two cases exercise.
 */
const { step_up: _stepUp, ...policy } = strict;

function challengeFrom(file) {
  const challenge = JSON.parse(readFileSync(join(HERE, "challenges", file), "utf8"));
  const header = Buffer.from(JSON.stringify(challenge)).toString("base64");
  return { challenge, header };
}

/**
 * A 402 until the request carries a signature, then 200. `signed` is the evidence: it only changes when the
 * scheme's `createPaymentPayload` runs, which is the last step before a real signature would exist.
 */
function seller(source) {
  const paidRequests = [];
  const fetchImpl = async (input, init) => {
    const request = new Request(input, init);
    if (request.headers.has("PAYMENT-SIGNATURE")) {
      paidRequests.push(request.headers.get("PAYMENT-SIGNATURE"));
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response(JSON.stringify(source.challenge), {
      status: 402,
      headers: { "payment-required": source.header },
    });
  };
  return { fetchImpl, paidRequests };
}

/** `signatures` is the evidence: it grows only when the scheme is asked for a payment payload. */
function clientFor(signatures) {
  const scheme = {
    scheme: "exact",
    async createPaymentPayload(x402Version, requirements) {
      signatures.push(requirements.payTo);
      return { x402Version, scheme: "exact", network: requirements.network, payload: { signature: "0xexample" } };
    },
  };
  return new x402Client().setSpendControls(false).register("eip155:8453", scheme);
}

const cases = [
  ["allowed", "allowed.json", "pay"],
  ["over-cap", "over-cap.json", "do_not_pay"],
];
let failed = 0;

console.log("policy: examples/policies/strict.json  (0.05 USDC cap, one allowed payee)\n");
console.log("  case        verdict       signed?  reason");

for (const [name, file, expected] of cases) {
  const source = challengeFrom(file);
  const { fetchImpl, paidRequests } = seller(source);
  const signatures = [];
  const verdicts = [];
  let outcome;
  try {
    const response = await guardedFetch(`https://seller.example/${name}`, {
      client: clientFor(signatures),
      policy,
      fetchImpl,
      onVerdict: (v) => verdicts.push(v),
    });
    outcome = `HTTP ${response.status}`;
  } catch (error) {
    outcome = "refused";
  }
  const verdict = verdicts.at(-1)?.verdict ?? "unknown";
  const ok = verdict === expected && signatures.length === (expected === "pay" ? 1 : 0) && paidRequests.length === (expected === "pay" ? 1 : 0);
  if (!ok) failed += 1;
  console.log(
    `  ${name.padEnd(11)} ${verdict.padEnd(13)} ${String(signatures.length).padEnd(8)} ${verdicts.at(-1)?.reasonCodes[0] ?? outcome}`,
  );
  if (!ok) console.log(`    ✗ expected ${expected}, got ${verdict}; signatures=${signatures.length}, paid requests=${paidRequests.length}`);
}

console.log(
  failed === 0
    ? `\n${cases.length}/${cases.length} as expected. The refused case produced no signature and no paid request.`
    : `\n${failed} case(s) did not match.`,
);
process.exit(failed === 0 ? 0 : 1);
