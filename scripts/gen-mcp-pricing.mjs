#!/usr/bin/env node
/**
 * Generate the MCP tool manifest's per-tool pricing metadata (#983).
 *
 * An agent reads `tools/list` before it calls anything. Every tool now carries a pricing record in
 * `_meta["paystage.pricing"]`, and every figure is derived from a committed artefact rather than
 * typed:
 *
 *  - **price** — `scripts/lib/pricing-sources.mjs` (#958) reads the OpenAPI document in
 *    `apps/hosted/src/routes/openapi.ts`; a tool is *priced* when a paid operation ends in that
 *    tool's name (`/v1/<tool>` or its paid-only alias `/v1/paid/<tool>`), and the amount is that
 *    operation's `x-payment-info.price.amount`. A tool with no paid operation of that name is
 *    free. The local MCP tool call itself makes no payment; `scope` names the hosted HTTP route
 *    the price belongs to.
 *  - **cap** — `scripts/lib/pass-cap.mjs` (#958) opens the committed demo Vouch pass archive and
 *    reads the per-payment ceiling and the rolling-window ceiling from its face, plus the
 *    provenance date recorded beside the archive (so a shallow CI checkout needs no history).
 *    A pass renders a signed mandate's `scope.per_payment` and `scope.window_amount`; there is no
 *    committed snapshot of the hosted mandate store, so the manifest states this is a **demo
 *    value, not a live store record**.
 *
 *   node scripts/gen-mcp-pricing.mjs          # write
 *   node scripts/gen-mcp-pricing.mjs --check  # exit 1 when the committed copy is out of step
 *
 * Exit 0 written/in step · 1 drift or a figure missing · 2 an input is unreadable.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { readToolNames } from "./lib/mcp-manifest.mjs";
import { OPENAPI_SOURCE_PATH, derivePricing } from "./lib/pricing-sources.mjs";
import { DEMO_PASS_PATH } from "./lib/pass-cap.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const TOOLS_SOURCE = "packages/mcp/src/tools.ts";
export const OPENAPI_SOURCE = OPENAPI_SOURCE_PATH;
export const OUT = "packages/mcp/src/pricing.generated.json";
export const PRICE_UNIT = "per call";

/**
 * The two shapes a paid operation can use for a tool: `/v1/<tool>` and the always-challenging
 * alias `/v1/paid/<tool>`. Restricting the shape keeps an unrelated paid route such as
 * `/v1/intel402/seller` from pricing a future tool that happened to share its last segment.
 */
export function toolForPaidPath(path) {
  const parts = String(path).split("/").filter(Boolean);
  if (parts[0] !== "v1") return null;
  if (parts.length === 2) return parts[1];
  if (parts.length === 3 && parts[1] === "paid") return parts[2];
  return null;
}

/**
 * The whole manifest record, from its sources. Pure: the generator, its `--check` and the test
 * call this same function, so a second derivation cannot agree with itself while drifting from
 * `openapi.ts` or the demo pass archive.
 */
export function deriveMcpPricing({ toolNames, pricing = derivePricing({ root: ROOT }) }) {
  if (!Array.isArray(toolNames) || toolNames.length === 0) throw new Error("no tool names to classify");
  const endpoints = pricing?.pricedEndpoints;
  const passCap = pricing?.passCap;
  if (!Array.isArray(endpoints) || endpoints.length === 0) {
    throw new Error(`${OPENAPI_SOURCE}: no paid endpoints derived`);
  }
  if (!passCap || !Number.isFinite(passCap.perPaymentUsd) || !Number.isFinite(passCap.windowAmountUsd)) {
    throw new Error(`${DEMO_PASS_PATH}: the pass cap is missing a per-payment or window ceiling`);
  }
  if (typeof passCap.windowLabel !== "string" || !/^\d+[hd]$/.test(passCap.windowLabel)) {
    throw new Error(`${DEMO_PASS_PATH}: the pass does not state an hourly window`);
  }
  if (typeof passCap.lastChanged !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(passCap.lastChanged)) {
    throw new Error(`${DEMO_PASS_PATH}: the pass provenance has no ISO lastChanged date`);
  }

  const tools = {};
  for (const name of toolNames) {
    const matches = endpoints.filter((endpoint) => toolForPaidPath(endpoint.path) === name);
    const amounts = [...new Set(matches.map((endpoint) => endpoint.priceUsd))];
    if (amounts.length > 1) {
      throw new Error(`${name} is priced at more than one amount: ${amounts.join(", ")}`);
    }
    if (matches.length > 0) {
      const canonical = matches.find((endpoint) => endpoint.path === `/v1/${name}`) ?? matches[0];
      const priceText = String(canonical.priceText ?? `$${canonical.priceUsd}`);
      const priceUsdText = priceText.startsWith("$") ? priceText.slice(1) : priceText;
      if (!/^\d+(?:\.\d+)?$/.test(priceUsdText)) {
        throw new Error(`${OPENAPI_SOURCE}: ${canonical.path} has a price that is not a decimal string`);
      }
      tools[name] = {
        priceUsd: Number(priceUsdText),
        priceUsdText,
        priceUnit: PRICE_UNIT,
        currency: "USDC",
        chain: "Base",
        capUsd: passCap.windowAmountUsd,
        capWindow: passCap.windowLabel,
        perPaymentCapUsd: passCap.perPaymentUsd,
        scope:
          `hosted HTTP route ${String(canonical.method).toUpperCase()} ${canonical.path} over x402; ` +
          "the MCP tool call itself makes no payment",
      };
    } else {
      tools[name] = { free: true };
    }
  }

  const capProvenance =
    `Cap source: the committed demo Vouch pass ${passCap.sourcePath} (last changed ${passCap.lastChanged}), ` +
    `which renders mandate scope.per_payment = ${passCap.perPaymentText} (ceiling for one payment, inclusive) ` +
    `and scope.window_amount = ${passCap.windowAmountText} per ${passCap.windowLabel}. ` +
    "This is a demo value, not a live store record.";

  return {
    schema: "paystage-mcp-tool-pricing/v1",
    currency: "USDC",
    chain: "Base",
    priceUnit: PRICE_UNIT,
    capWindow: passCap.windowLabel,
    capProvenance,
    sources: {
      prices: {
        file: OPENAPI_SOURCE,
        field: "OPENAPI_DOCUMENT.paths[*]['x-payment-info'].price.amount via scripts/lib/pricing-sources.mjs",
        note: "A tool is priced only when a paid hosted operation ends in its name. The local MCP call is free; `scope` names the paid route.",
      },
      cap: {
        file: passCap.sourcePath,
        provenance: passCap.provenancePath,
        lastChanged: passCap.lastChanged,
        perPaymentText: passCap.perPaymentText,
        windowAmountText: passCap.windowAmountText,
        windowLabel: passCap.windowLabel,
        meaning:
          "docs/specs/mandate.md — a pass is a rendering of a signed mandate; packages/mandate/src/types.ts defines per_payment and window_amount; packages/pass/src/face.ts copies both onto the face.",
      },
    },
    tools,
  };
}

function fail(code, message) {
  console.error(`mcp-pricing: ${message}`);
  process.exit(code);
}

function main() {
  let document;
  try {
    document = deriveMcpPricing({
      toolNames: readToolNames(ROOT, "TOOL_NAMES"),
      pricing: derivePricing({ root: ROOT }),
    });
  } catch (error) {
    fail(2, error instanceof Error ? error.message : String(error));
  }

  const serialised = `${JSON.stringify(document, null, 2)}\n`;
  const target = join(ROOT, OUT);
  const CHECK = process.argv.includes("--check");
  if (CHECK) {
    if (!existsSync(target)) fail(1, `no generated record at ${OUT} — run node scripts/gen-mcp-pricing.mjs`);
    if (readFileSync(target, "utf8") !== serialised) {
      fail(1, `the committed manifest pricing drifted from ${OPENAPI_SOURCE} / ${DEMO_PASS_PATH} — run node scripts/gen-mcp-pricing.mjs`);
    }
    const priced = Object.values(document.tools).filter((tool) => tool.free !== true);
    console.log(
      `mcp-pricing: ${Object.keys(document.tools).length} tools classified, ${priced.length} priced ` +
        `(${priced.map((tool) => `$${tool.priceUsdText} ${tool.priceUnit}`).join(", ")}), ` +
        `cap ${document.sources.cap.windowAmountText} per ${document.capWindow} ` +
        `from the demo archive dated ${document.sources.cap.lastChanged}`,
    );
    process.exit(0);
  }

  writeFileSync(target, serialised);
  console.log(`mcp-pricing: wrote ${Object.keys(document.tools).length} tool classifications to ${OUT}`);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
