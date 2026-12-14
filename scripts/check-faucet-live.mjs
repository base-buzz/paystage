#!/usr/bin/env node
/**
 * The documented faucet curl, run for real (#1162).
 *
 * The landing page prints one curl command a stranger can paste. A test that only checks the string is
 * present says nothing about whether the live service accepts it: a moved host, a renamed field or a
 * route behind the payment gate would all still render the same copy. This takes the documented command
 * from the page's own data file, swaps the placeholder for a fresh random Base Sepolia address, runs it
 * through the real `curl`, and asserts HTTP 200 with the expected drip response.
 *
 *   node scripts/check-faucet-live.mjs
 *
 * The Base Sepolia public RPC rate-limits (HTTP 429 -> the faucet answers 502 and records nothing), so a
 * transient 502/503 is retried a few times with a fresh address before the check fails. Retrying is what the
 * 502 body itself tells the caller to do; anything else (400, 404, 429 from the faucet, a bad body) fails at once.
 *
 * Exit 0 the documented curl returns 200 with a drip on the live service · 10 it did not · 11 curl could
 * not run or the service was unreachable.
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
let example;
try {
  example = JSON.parse(readFileSync(join(ROOT, "apps/console/src/lib/faucet-example.json"), "utf8"));
} catch (error) {
  console.error(`faucet-live: cannot read the documented curl — ${String(error).slice(0, 100)}`);
  process.exit(11);
}
if (typeof example.curl !== "string" || typeof example.addressPlaceholder !== "string") {
  console.error("faucet-live: the documented curl has no usable command or placeholder");
  process.exit(11);
}

const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 2_000;
let address = "";
let status = 0;
let body = "";
let parsed = null;

for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
  address = `0x${randomBytes(20).toString("hex")}`;
  const command = example.curl.replaceAll(example.addressPlaceholder, address);
  let output;
  try {
    // `-s` is already in the documented command; add a status line so the HTTP answer can be asserted.
    output = execFileSync("bash", ["-c", `${command} -w '\\n%{http_code}'`], {
      encoding: "utf8",
      timeout: 90_000,
    });
  } catch (error) {
    if (attempt < MAX_ATTEMPTS) {
      console.error(`faucet-live: attempt ${attempt} could not run the curl; retrying — ${String(error).slice(0, 100)}`);
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      continue;
    }
    console.error(`faucet-live: the documented curl could not run — ${String(error).slice(0, 160)}`);
    process.exit(11);
  }

  const lines = output.trimEnd().split("\n");
  status = Number(lines.at(-1));
  body = lines.slice(0, -1).join("\n");
  try {
    parsed = JSON.parse(body);
  } catch {
    parsed = null;
  }

  if (status === 200) break;
  const transient = status === 502 || status === 503;
  if (!transient || attempt === MAX_ATTEMPTS) {
    console.error(`faucet-live: documented curl returned HTTP ${status} — ${body.slice(0, 160)}`);
    process.exit(10);
  }
  console.error(`faucet-live: attempt ${attempt} returned HTTP ${status} (upstream RPC rate limit); retrying`);
  await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
}

if (status !== 200) {
  console.error(`faucet-live: documented curl returned HTTP ${status} — ${body.slice(0, 160)}`);
  process.exit(10);
}
if (!parsed || parsed.amountUsdc !== example.amountUsdc || String(parsed.address).toLowerCase() !== address) {
  console.error(
    `faucet-live: documented curl answered 200 but not a drip — ${body.slice(0, 160)}`,
  );
  process.exit(10);
}
console.log(`faucet-live: documented curl returned 200 for a ${parsed.amountUsdc} USDC drip on Base Sepolia`);
