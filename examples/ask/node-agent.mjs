/**
 * Node agent fixture — the same package imported by a terminal agent with no DOM.
 *
 * Run after `npm run build`:
 *   node examples/ask/node-agent.mjs
 */
import { parseAsk, renderAskText, resolveAsk, verifyMandateForAsk } from "@paystage/ask";

const now = new Date("2026-12-14T08:52:11.000Z");
const ask = {
  askId: "ask_node_agent_example",
  seller: { host: "api.paystage.xyz", payee: "0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae", name: "PayStage Evaluate" },
  resource: { method: "GET", url: "https://api.paystage.xyz/v1/price/ETH" },
  price: { amount: "0.02", currency: "USDC", network: "eip155:8453" },
  grant: { cap: "5.00", period: "day", expiresAt: "2026-12-21T08:52:11.000Z" },
  trust: { verifiedPayee: true, denyList: "clear", boardRow: "https://402board.com/seller/0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae" },
  issuer: { kind: "stablecoin" },
  as_of: now.toISOString().slice(0, 10),
};

const parsed = parseAsk(ask, { now });
console.log(renderAskText(parsed, { now }));
console.log("");

// A demo signing key; a real issuer holds its receipt key in its own service or wallet.
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "k-example", alg: "ES256" };

const once = await resolveAsk(parsed, "approve", { now });
console.log(`approve once: ${JSON.stringify({ decision: once.decision, askId: once.askId })}`);

const period = await resolveAsk(parsed, "approve-for-period", {
  now,
  principal: "Northwind Ltd",
  agent: "shopping-agent-7",
  privateKey: pair.privateKey,
  kid: "k-example",
});
const verified = await verifyMandateForAsk(period.mandate, parsed, { keys: [jwk], now });
console.log(
  `approve-for-period: ${JSON.stringify({
    decision: period.decision,
    serial: period.mandate.serial,
    scope: period.mandate.scope,
    verifies: verified.ok,
  })}`,
);
