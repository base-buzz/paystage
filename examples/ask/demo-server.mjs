/**
 * A local demo server for `@paystage/ask` — the browser app fixture and the screenshot target.
 *
 * It serves `browser.html`, the built standalone script (`packages/ask/dist/browser.js`), a seller
 * board row built from the repository's shipped verified-payee and deny lists, and a mandate
 * endpoint that signs a real ES256 mandate with an in-process demo key.
 *
 * Run after `npm run build`:
 *   node examples/ask/demo-server.mjs
 *   open http://127.0.0.1:4181/
 */
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { isKnownDrainer, isNonReceivable, SANCTIONED_ADDRESSES, verifiedPayeeFor } from "@paystage/preflight";
import { CIRCLE_BLACKLIST_STATES } from "../../packages/preflight/dist/circle-blacklist-addresses.js";
import { issueMandateForAsk, parseAsk, verifyMandateForAsk } from "@paystage/ask";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const PORT = Number(process.env.PORT ?? 4181);

const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "demo-ask-key", alg: "ES256" };

const circleBlacklisted = new Set(
  CIRCLE_BLACKLIST_STATES.filter((row) => row.state === "blacklisted").map((row) => row.address.toLowerCase()),
);

function denyListState(payee) {
  const lower = String(payee ?? "").toLowerCase();
  if (
    isKnownDrainer(lower) ||
    isNonReceivable(lower) ||
    SANCTIONED_ADDRESSES.has(lower) ||
    circleBlacklisted.has(lower)
  ) {
    return "listed";
  }
  return lower === "" ? "unknown" : "clear";
}

function sellerRow(url) {
  const host = String(url.searchParams.get("host") ?? "").toLowerCase();
  const payee = String(url.searchParams.get("payee") ?? "").toLowerCase();
  const verified = verifiedPayeeFor(host);
  const verifiedPayee = verified ? verified.payee.toLowerCase() === payee : false;
  return {
    host,
    payee,
    verifiedPayee,
    denyList: denyListState(payee),
    boardRowUrl: `https://402board.com/seller/${payee}`,
    checkedOn: new Date().toISOString().slice(0, 10),
    source: "402board seller row (demo, from shipped verified-payee and deny lists)",
  };
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "access-control-allow-origin": "*",
  });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 200_000) throw new Error("request body too large");
  }
  return JSON.parse(raw);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? `127.0.0.1:${PORT}`}`);
    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/browser.html")) {
      const html = readFileSync(join(ROOT, "examples/ask/browser.html"));
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      res.end(html);
      return;
    }
    if (req.method === "GET" && url.pathname === "/browser.js") {
      const js = readFileSync(join(ROOT, "packages/ask/dist/browser.js"));
      res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" });
      res.end(js);
      return;
    }
    if (req.method === "GET" && url.pathname === "/api/seller-row") {
      sendJson(res, 200, sellerRow(url));
      return;
    }
    if (req.method === "POST" && (url.pathname === "/api/mandate" || url.pathname === "/api/decision")) {
      const body = await readJson(req);
      const ask = parseAsk(body.ask);
      if (body.decision !== "approve-for-period") {
        sendJson(res, 200, { ok: true, decision: body.decision, askId: ask.askId });
        return;
      }
      const mandate = await issueMandateForAsk(ask, {
        principal: "Demo principal",
        agent: "demo-agent",
        privateKey: pair.privateKey,
        kid: "demo-ask-key",
        now: new Date(),
      });
      const verification = await verifyMandateForAsk(mandate, ask, {
        keys: [jwk],
        now: new Date(),
      });
      if (!verification.ok) {
        sendJson(res, 500, { error: `mandate failed local verification: ${verification.reason}` });
        return;
      }
      sendJson(res, 200, { ok: true, mandate });
      return;
    }
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("not found");
  } catch (error) {
    sendJson(res, 400, { error: error instanceof Error ? error.message : String(error) });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`ask demo: http://127.0.0.1:${PORT}/`);
});
