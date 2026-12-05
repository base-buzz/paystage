#!/usr/bin/env node
/**
 * Capture the price sellers advertise in their 402 challenge (#773).
 *
 * R122 found that 17 of 22 probed quote routes charged for the quote, and that the price
 * was already public in the unpaid challenge: every `accepts[]` entry names the scheme,
 * network, asset, payee and amount before anyone signs. The product is therefore a
 * *presentation* of the challenge, not a quote endpoint.
 *
 * This script is the only thing that touches the network. It probes the quote paths in the
 * committed provider record (plus the two routes R122 named by hand), decodes the challenge
 * from `PAYMENT-REQUIRED` or the response body, and writes every probe — including a probe
 * that answered something other than a 402 and one whose 402 carried no readable `accepts[]`.
 * A failed parse is a row on the page, never a silent omission.
 *
 *   node scripts/capture-advertised-prices.mjs
 *
 * The committed output is `apps/console/src/lib/advertised-prices.generated.json`. Tests and
 * the page read that file only; they never call this script and never need network.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PROVIDERS = join(ROOT, "apps/console/src/lib/provider-resources.generated.json");
const OUT = join(ROOT, "apps/console/src/lib/advertised-prices.generated.json");
const TIMEOUT_MS = 15_000;
const USER_AGENT = "PayStage advertised-price probe (+https://paystage.xyz/method)";

/** The two routes R122 read by hand, kept so the capture names them even if the record moves. */
const R122_EXTRAS = [
  { host: "www.api-xpay.com", path: "/x402/quote", method: "GET", url: "https://www.api-xpay.com/x402/quote" },
  { host: "agent402.tools", path: "/api/x402-quote", method: "GET", url: "https://agent402.tools/api/x402-quote" },
];

const sha256 = (text) => createHash("sha256").update(text).digest("hex");

function decodeChallenge(payloadText) {
  if (typeof payloadText !== "string" || payloadText.trim() === "") return null;
  try {
    return JSON.parse(payloadText);
  } catch {
    return null;
  }
}

/** `PAYMENT-REQUIRED` is base64 JSON in x402 v2; a body may be JSON already. */
function decodeHeader(value) {
  if (!value) return null;
  const direct = decodeChallenge(value);
  if (direct !== null) return direct;
  try {
    const text = Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    return decodeChallenge(text);
  } catch {
    return null;
  }
}

/** The amount field names differ between x402 v1 and v2; keep both the value and which key carried it. */
function amountOf(entry) {
  if (Object.prototype.hasOwnProperty.call(entry, "maxAmountRequired")) {
    return { maxAmountRequired: String(entry.maxAmountRequired), amountField: "maxAmountRequired" };
  }
  if (Object.prototype.hasOwnProperty.call(entry, "amount")) {
    return { maxAmountRequired: String(entry.amount), amountField: "amount" };
  }
  return { maxAmountRequired: null, amountField: null };
}

function readAccepts(challenge) {
  const accepts = challenge?.accepts;
  if (!Array.isArray(accepts)) return null;
  return accepts
    .filter((entry) => entry !== null && typeof entry === "object" && !Array.isArray(entry))
    .map((entry) => ({
      scheme: typeof entry.scheme === "string" ? entry.scheme : null,
      network: typeof entry.network === "string" ? entry.network : null,
      asset: typeof entry.asset === "string" ? entry.asset : null,
      payTo: typeof entry.payTo === "string" ? entry.payTo : null,
      ...amountOf(entry),
    }));
}

function targetsOf(providers) {
  const rows = Array.isArray(providers.providers) ? providers.providers : [];
  const targets = rows
    .filter((row) => typeof row.path === "string" && /quote/i.test(row.path) && typeof row.url === "string")
    .map((row) => ({
      host: row.host,
      path: row.path,
      method: String(row.method || "GET").toUpperCase(),
      url: row.url,
      source: "provider-resources.generated.json (quote path)",
    }));
  const seen = new Set(targets.map((target) => target.url));
  for (const extra of R122_EXTRAS) {
    if (seen.has(extra.url)) continue;
    targets.push({ ...extra, source: "R122 (read by hand 2026-12-04)" });
    seen.add(extra.url);
  }
  return targets;
}

async function probe(target) {
  const readAt = new Date().toISOString();
  const readDate = readAt.slice(0, 10);
  const base = { ...target, readAt, readDate, status: null, challengeSource: null, challengeSha256: null, accepts: [], failure: null };
  try {
    const isPost = target.method === "POST";
    const res = await fetch(target.url, {
      method: isPost ? "POST" : "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        accept: "application/json, */*",
        "user-agent": USER_AGENT,
        ...(isPost ? { "content-type": "application/json" } : {}),
      },
      ...(isPost ? { body: "{}" } : {}),
    });
    const body = await res.text().catch(() => "");
    const headerRaw = res.headers.get("payment-required") ?? res.headers.get("x-payment-required");
    const fromHeader = decodeHeader(headerRaw);
    const fromBody = decodeChallenge(body);

    let source = null;
    let challenge = null;
    const headerAccepts = readAccepts(fromHeader);
    const bodyAccepts = readAccepts(fromBody);
    if (headerAccepts !== null) {
      source = "header";
      challenge = fromHeader;
    } else if (bodyAccepts !== null) {
      source = "body";
      challenge = fromBody;
    }

    const accepts = source === "header" ? headerAccepts : source === "body" ? bodyAccepts : [];
    const attempt = {
      ...base,
      status: res.status,
      challengeSource: source,
      challengeSha256: challenge === null ? null : sha256(JSON.stringify(challenge)),
      accepts: accepts ?? [],
      failure:
        res.status !== 402
          ? `answered HTTP ${res.status}, not a 402 challenge`
          : source === null
            ? "answered 402 without a readable accepts[] block"
            : accepts === null || accepts.length === 0
              ? "answered 402 with an empty accepts[] block"
              : null,
    };
    return attempt;
  } catch (error) {
    return {
      ...base,
      failure: `no answer within ${TIMEOUT_MS / 1000} seconds (${error?.name ?? "error"})`,
    };
  }
}

async function main() {
  const providers = JSON.parse(readFileSync(PROVIDERS, "utf8"));
  const targets = targetsOf(providers);
  const startedAt = new Date().toISOString();
  const probes = [];
  for (const target of targets) {
    process.stdout.write(`probe ${target.method} ${target.url} … `);
    const result = await probe(target);
    probes.push(result);
    console.log(result.status === null ? "unreachable" : `${result.status}${result.accepts.length > 0 ? ` (${result.accepts.length} accepts)` : ""}`);
  }
  const finishedAt = new Date().toISOString();
  const readDates = probes.map((p) => p.readDate).sort();
  const artefact = {
    schema: "paystage-advertised-prices/v1",
    note: "One row per probe; each accepts[] entry is the seller's advertised payment option, never a settled price.",
    targetSource: {
      name: "provider-resources.generated.json quote paths + R122's two named routes",
      capturedOn: providers?.source?.capturedOn ?? null,
      readFrom: "apps/console/src/lib/provider-resources.generated.json",
    },
    capture: {
      startedAt,
      finishedAt,
      window: { from: readDates[0] ?? null, to: readDates.at(-1) ?? null },
      targets: targets.length,
      probes: probes.length,
    },
    probes,
  };
  writeFileSync(OUT, `${JSON.stringify(artefact, null, 2)}\n`);
  const parsed = probes.filter((p) => p.accepts.length > 0).length;
  const failed = probes.length - parsed;
  console.log(`\nwrote ${OUT}`);
  console.log(`${probes.length} probes · ${new Set(probes.map((p) => p.host)).size} sellers · ${parsed} with accepts[] · ${failed} failed or not a challenge · ${readDates[0]} to ${readDates.at(-1)}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
