/**
 * A refusal must stop the payment and must not stop the router (#576).
 *
 * No wallet, no chain, no network: the stub client reproduces the shape the router exposes — `schemeHooks.onBeforePaymentCreation` awaited before
 * `sign()` — so the assertions are about ordering, not about a mock's good intentions.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { guardClawrouter } from "./gate.mjs";

/** A client shaped like the router's: one hook list, a sign() that records calls. */
function stubClient() {
  const state = { signed: [], hooks: [] };
  const client = {
    schemeHooks: {
      onBeforePaymentCreation: (fn) => { state.hooks.push(fn); return client.schemeHooks; },
    },
    /** `pay()` is the router's inner call: run every hook, then sign. A throw from a hook must stop it. */
    async pay(provider) {
      for (const hook of state.hooks) await hook({ payTo: provider });
      state.signed.push(provider);
      return { ok: true, provider };
    },
  };
  return { client, state };
}

const allow = () => ({ decision: "pay", reasons: [] });
const refuse = () => ({ decision: "do_not_pay", reasons: ["payee_known_drainer"] });

test("a refused provider is never signed", async () => {
  const { client, state } = stubClient();
  guardClawrouter(client, { evaluate: refuse, policy: {} });

  await assert.rejects(() => client.pay("0xdrainer"), /PayStage refused do_not_pay/);
  assert.deepEqual(state.signed, [], "the payment function must not run for a refused payee");
});

test("the router keeps routing after a refusal", async () => {
  const { client, state } = stubClient();
  let calls = 0;
  // first provider refused, second allowed — the session continues
  guardClawrouter(client, { evaluate: () => (++calls === 1 ? refuse() : allow()), policy: {} });

  await assert.rejects(() => client.pay("0xdrainer"), /PayStage refused/);
  const second = await client.pay("0xgood");
  assert.equal(second.ok, true);
  assert.deepEqual(state.signed, ["0xgood"], "only the allowed provider is signed");
});

test("review is refused by default, because a router has no prompt channel", async () => {
  const { client, state } = stubClient();
  guardClawrouter(client, { evaluate: () => ({ decision: "review", reasons: ["payee_unverified"] }), policy: {} });

  await assert.rejects(() => client.pay("0xunknown"), /PayStage refused review/);
  assert.deepEqual(state.signed, []);
});

test("a check that throws is a refusal, not a payment", async () => {
  const { client, state } = stubClient();
  guardClawrouter(client, { evaluate: () => { throw new Error("evaluator exploded"); }, policy: {} });

  await assert.rejects(() => client.pay("0xany"), /PayStage refused/);
  assert.deepEqual(state.signed, []);
});

test("a check that never answers times out into a refusal", async () => {
  const { client, state } = stubClient();
  guardClawrouter(client, {
    evaluate: () => new Promise(() => {}),
    policy: {},
    timeoutMs: 50,
  });

  await assert.rejects(() => client.pay("0xslow"), /PayStage refused/);
  assert.deepEqual(state.signed, [], "a hanging check must not hold the door open");
});

test("an allowed provider is signed exactly once", async () => {
  const { client, state } = stubClient();
  guardClawrouter(client, { evaluate: allow, policy: {} });

  await client.pay("0xgood");
  assert.deepEqual(state.signed, ["0xgood"]);
});

test("a client without the hook is rejected loudly", () => {
  assert.throws(() => guardClawrouter({}, { evaluate: allow }), /does not expose schemeHooks.onBeforePaymentCreation/);
});
