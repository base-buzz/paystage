/**
 * Serverless handler fixture — the package imported in a Worker-like runtime using only Web APIs.
 *
 * Run after `npm run build`:
 *   node examples/ask/serverless-handler.mjs
 */
import { pathToFileURL } from "node:url";
import { parseAsk, resolveAsk, verifyMandateForAsk } from "@paystage/ask";

const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "k-serverless", alg: "ES256" };

export async function handle(request) {
  if (request.method !== "POST") return new Response("method not allowed", { status: 405 });
  const body = await request.json();
  const now = new Date("2026-12-14T08:52:11.000Z");
  const ask = parseAsk(body.ask, { now });
  const decision = body.decision;
  if (decision !== "approve" && decision !== "deny" && decision !== "approve-for-period") {
    return Response.json({ error: "decision must be approve, deny or approve-for-period" }, { status: 400 });
  }
  if (decision !== "approve-for-period") {
    const result = await resolveAsk(ask, decision, { now });
    return Response.json({ decision: result.decision, askId: result.askId });
  }
  const result = await resolveAsk(ask, decision, {
    now,
    principal: body.principal ?? "Northwind Ltd",
    agent: body.agent ?? "edge-agent",
    privateKey: pair.privateKey,
    kid: "k-serverless",
  });
  const verified = await verifyMandateForAsk(result.mandate, ask, { keys: [jwk], now });
  return Response.json({
    decision: result.decision,
    askId: result.askId,
    mandate: result.mandate,
    verified: verified.ok,
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const ask = {
    askId: "ask_serverless_example",
    seller: { host: "api.paystage.xyz", payee: "0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae", name: "PayStage Evaluate" },
    resource: "https://api.paystage.xyz/v1/price/ETH",
    price: "0.02",
    currency: "USDC",
    cap: "5.00",
    period: "day",
    issuer: "stablecoin",
    presentedAt: "2026-12-14T08:52:11.000Z",
  };
  const response = await handle(
    new Request("https://worker.example/decide", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ask, decision: "approve-for-period" }),
    }),
  );
  console.log(JSON.stringify(await response.json(), null, 2));
}
