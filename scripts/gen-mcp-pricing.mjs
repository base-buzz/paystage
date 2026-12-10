#!/usr/bin/env node
/**
 * Generate the MCP tool manifest's per-tool pricing metadata (#983).
 *
 * The manifest is the tool definitions an agent reads before it calls anything
 * (`packages/mcp/src/tools.ts`). Every tool is classified, and every figure is derived from a
 * committed artefact rather than typed:
 *
 *  - **price** — the OpenAPI document (`apps/hosted/src/routes/openapi.ts`) is the committed
 *    machine list of what each paid hosted route costs. A tool is *priced* when a paid operation
 *    ends in that tool's name; the amount is that operation's `x-payment-info.price.amount`. A
 *    tool with no paid operation of that name is free. The paid route is the hosted HTTP surface
 *    (`POST /v1/<tool>` over x402); the local MCP tool call itself makes no payment, and the
 *    generated record says so in `scope`.
 *  - **cap** — `scripts/lib/pass-cap.mjs` (reused verbatim from #958, commit 64cffeb) reads the
 *    committed demo Vouch pass archive. A pass renders a signed mandate's `scope.per_payment`
 *    ("ceiling for one payment, inclusive") and `scope.window_amount` (the rolling-window ceiling)
 *    as `PER PURCHASE` / `DAILY CAP`. The archive's last-commit date is the cap's provenance date.
 *    There is no committed snapshot of the hosted mandate store, so this is a **demo value**, not
 *    a live limit; the manifest says that in one line.
 *
 *   node scripts/gen-mcp-pricing.mjs          # write
 *   node scripts/gen-mcp-pricing.mjs --check  # exit 1 when the committed copy is out of step
 *
 * Exit 0 written/in step · 1 drift or a figure missing · 2 an input is unreadable.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { loadOpenApiDocument } from "./check-openapi-parity.mjs";
import { PASS_ARCHIVE_FILE, derivePassCap } from "./lib/pass-cap.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const TOOLS_SOURCE = "packages/mcp/src/tools.ts";
export const OPENAPI_SOURCE = "apps/hosted/src/routes/openapi.ts";
export const OUT = "packages/mcp/src/pricing.generated.json";
export const PRICE_UNIT = "per call";
export const CAP_WINDOW = "24h";
const CHECK = process.argv.includes("--check");

/** Read `TOOL_NAMES` from the manifest source. The list is the one the server registers. */
export function readToolNames(source) {
  const match = source.match(/export const TOOL_NAMES = \[/);
  if (!match) throw new Error(`${TOOLS_SOURCE}: no TOOL_NAMES array`);
  let index = match.index + match[0].length;
  let depth = 1;
  let quote = null;
  const start = index;
  for (; index < source.length; index += 1) {
    const ch = source[index];
    if (quote !== null) {
      if (ch === "\\") index += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "[") depth += 1;
    else if (ch === "]") {
      depth -= 1;
      if (depth === 0) break;
    }
  }
  if (depth !== 0) throw new Error(`${TOOLS_SOURCE}: TOOL_NAMES array is not closed`);
  const body = source.slice(start, index);
  const names = [...body.matchAll(/["']([^"']+)["']/g)].map((m) => m[1]);
  if (names.length === 0) throw new Error(`${TOOLS_SOURCE}: TOOL_NAMES has no names`);
  return names;
}

/** Paid operations in the OpenAPI document, in path order: `{ path, amount, network, currency }`. */
export function paidOperations(document) {
  if (!document?.paths || typeof document.paths !== "object") {
    throw new Error(`${OPENAPI_SOURCE}: document has no paths`);
  }
  const paid = [];
  for (const [path, item] of Object.entries(document.paths)) {
    for (const [method, operation] of Object.entries(item ?? {})) {
      if (method.toLowerCase() !== "post") continue;
      const info = operation?.["x-payment-info"];
      if (!info) continue;
      const amount = info?.price?.amount;
      if (typeof amount !== "string" || !/^\d+(?:\.\d+)?$/.test(amount)) {
        throw new Error(`${OPENAPI_SOURCE}: ${path} has an x-payment-info amount that is not a decimal string`);
      }
      paid.push({
        path,
        amount,
        network: info.network ?? null,
        currency: info.price?.currency ?? null,
      });
    }
  }
  return paid;
}

/**
 * The whole manifest record, from its sources. Pure: the test and `--check` call this same function.
 */
export function deriveMcpPricing({ toolNames, openapi, archive, committedOn, priceCommittedOn }) {
  if (!Array.isArray(toolNames) || toolNames.length === 0) throw new Error("no tool names to classify");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(committedOn))) {
    throw new Error("the demo pass archive has no commit date — the cap must carry its source date");
  }

  const paid = paidOperations(openapi);
  const passCap = derivePassCap({ archive, committedOn });
  const perPayment = passCap.caps.find((cap) => cap.id === "per-purchase");
  const daily = passCap.caps.find((cap) => cap.id === "daily");
  if (!perPayment || !daily) throw new Error(`${PASS_ARCHIVE_FILE}: missing a per-payment or daily ceiling`);

  /**
   * The two shapes a paid operation can use for a tool: `/v1/<tool>` and the always-challenging
   * alias `/v1/paid/<tool>`. Restricting the shape keeps an unrelated paid route such as
   * `/v1/intel402/seller` from pricing a future tool that happened to share its last segment.
   */
  const toolForPaidPath = (path) => {
    const parts = path.split("/").filter(Boolean);
    if (parts[0] !== "v1") return null;
    if (parts.length === 2) return parts[1];
    if (parts.length === 3 && parts[1] === "paid") return parts[2];
    return null;
  };

  const tools = {};
  const priced = [];
  for (const name of toolNames) {
    const matches = paid.filter((operation) => toolForPaidPath(operation.path) === name);
    const amounts = [...new Set(matches.map((operation) => operation.amount))];
    if (amounts.length > 1) {
      throw new Error(`${name} is priced at more than one amount: ${amounts.join(", ")}`);
    }
    if (amounts.length === 1) {
      const canonical = matches.find((operation) => operation.path === `/v1/${name}`) ?? matches[0];
      tools[name] = {
        priceUsd: Number(amounts[0]),
        priceUsdText: amounts[0],
        priceUnit: PRICE_UNIT,
        currency: "USDC",
        chain: "Base",
        capUsd: Number(daily.amount),
        capWindow: CAP_WINDOW,
        perPaymentCapUsd: Number(perPayment.amount),
        scope:
          `hosted HTTP route POST ${canonical.path} over x402 (network ${canonical.network ?? "unknown"}); ` +
          "the MCP tool call itself makes no payment",
      };
      priced.push({ name, operation: canonical });
    } else {
      tools[name] = { free: true };
    }
  }

  const capProvenance =
    `Cap source: the committed demo Vouch pass ${PASS_ARCHIVE_FILE} (last changed ${committedOn}), which renders ` +
    `mandate scope.per_payment = ${perPayment.amountText} (ceiling for one payment, inclusive) and ` +
    `scope.window_amount = ${daily.amountText} per ${CAP_WINDOW}. ` +
    "This is a demo value, not a live store record.";

  return {
    schema: "paystage-mcp-tool-pricing/v1",
    currency: "USDC",
    chain: "Base",
    priceUnit: PRICE_UNIT,
    capWindow: CAP_WINDOW,
    capProvenance,
    sources: {
      prices: {
        file: OPENAPI_SOURCE,
        committedOn: priceCommittedOn,
        field: "OPENAPI_DOCUMENT.paths[*].post['x-payment-info'].price.amount",
        note: "A tool is priced only when a paid hosted operation ends in its name. The local MCP call is free; `scope` names the paid route.",
      },
      cap: {
        file: PASS_ARCHIVE_FILE,
        committedOn,
        serial: passCap.pass.serial,
        passJsonSha1: passCap.pass.passJsonSha1,
        perPaymentUsd: perPayment.amount,
        dailyUsd: daily.amount,
        window: "the archive labels the window ceiling DAILY CAP; 24h is the day it names",
        meaning: passCap.sources.meaning,
      },
    },
    tools,
  };
}

function fail(code, message) {
  console.error(`mcp-pricing: ${message}`);
  process.exit(code);
}

function committedOn(relative) {
  try {
    const output = execFileSync("git", ["log", "-1", "--format=%cs", "--", relative], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(output)) fail(2, `git has no commit date for ${relative}`);
    return output;
  } catch {
    fail(2, `git could not read the commit date of ${relative} — an undated cap must not render`);
  }
}

function main() {
  let document;
  try {
    const toolNames = readToolNames(readFileSync(join(ROOT, TOOLS_SOURCE), "utf8"));
    document = deriveMcpPricing({
      toolNames,
      openapi: loadOpenApiDocument(join(ROOT, OPENAPI_SOURCE)),
      archive: readFileSync(join(ROOT, PASS_ARCHIVE_FILE)),
      committedOn: committedOn(PASS_ARCHIVE_FILE),
      priceCommittedOn: committedOn(OPENAPI_SOURCE),
    });
  } catch (error) {
    fail(2, error instanceof Error ? error.message : String(error));
  }

  const serialised = `${JSON.stringify(document, null, 2)}\n`;
  const target = join(ROOT, OUT);
  if (CHECK) {
    if (!existsSync(target)) fail(1, `no generated record at ${OUT} — run node scripts/gen-mcp-pricing.mjs`);
    if (readFileSync(target, "utf8") !== serialised) {
      fail(1, `the committed manifest pricing drifted from ${OPENAPI_SOURCE} / ${PASS_ARCHIVE_FILE} — run node scripts/gen-mcp-pricing.mjs`);
    }
    const priced = Object.values(document.tools).filter((tool) => tool.free !== true);
    console.log(
      `mcp-pricing: ${Object.keys(document.tools).length} tools classified, ${priced.length} priced ` +
        `(${priced.map((tool) => `$${tool.priceUsdText} ${tool.priceUnit}`).join(", ")}), ` +
        `cap ${document.capProvenance.match(/scope\.window_amount = (\$\d+(?:\.\d+)?)/)?.[1] ?? "missing"} per ${document.capWindow} ` +
        `from the demo archive dated ${document.sources.cap.committedOn}`,
    );
    process.exit(0);
  }

  writeFileSync(target, serialised);
  console.log(`mcp-pricing: wrote ${Object.keys(document.tools).length} tool classifications to ${OUT}`);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
