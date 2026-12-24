#!/usr/bin/env node
/**
 * Record the inputs behind the facilitator-cost block on `/price-index` (#1097).
 *
 * This is a **fetched** record, not a remembered one. Every constant it writes carries the URL it came from and the
 * date it was read; the only values computed here are the percentiles of a block sample and they travel with the
 * same URL and date. The page derives fees, margins and break-evens from these inputs, so a stale spot price cannot
 * be smuggled in as a formula.
 *
 * Rule 28's source assertion: the provider's sentence is matched **verbatim**, and the run exits 10 when it changes.
 * A correct implementation of a stale rule is still wrong, so the guard fails the generator rather than warning.
 *
 *   node scripts/gen-facilitator-costs.mjs           # fetch and write the committed record
 *   node scripts/gen-facilitator-costs.mjs --check   # re-fetch the quote and validate every constant's provenance
 *
 * Exit 0 written / in step · 10 the quoted sentence changed or a constant has no source · 2 a source was unreadable.
 *
 * `PAYSTAGE_FACILITATOR_FIXTURES=<dir>` reads `llms.txt` and `inputs.json` instead of the network and marks the
 * record `unverified` — the fallback the row allows when the network is down. `PAYSTAGE_FACILITATOR_OUT` overrides
 * the output path (the tests use both).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BLOCKS_SAMPLED,
  ETH_USD_URL,
  EXPECTED_QUOTE,
  GAS_PER_SETTLEMENT,
  GAS_RPC_URL,
  QUOTE_URL,
  QUOTED_SUBSTRING,
  SAMPLE_TX_HASH,
  assertEveryConstantSourced,
  assertQuote,
  feeUsd,
  percentile,
} from "./lib/facilitator-costs.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT =
  process.env.PAYSTAGE_FACILITATOR_OUT ?? join(ROOT, "apps/console/src/lib/facilitator-costs.generated.json");
const FIXTURES = process.env.PAYSTAGE_FACILITATOR_FIXTURES;
const CHECK = process.argv.includes("--check");

const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};

async function fetchText(url) {
  const response = await fetch(url, {
    headers: { "user-agent": "paystage-facilitator-costs/1 (+https://paystage.xyz)" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`${url} answered HTTP ${response.status}`);
  return await response.text();
}

async function rpc(method, params) {
  const response = await fetch(GAS_RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "paystage-facilitator-costs/1" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok) throw new Error(`${GAS_RPC_URL} answered HTTP ${response.status} for ${method}`);
  const body = await response.json();
  if (body.error) throw new Error(`${GAS_RPC_URL} ${method}: ${body.error.message}`);
  return body.result;
}

async function loadInputs() {
  if (FIXTURES) {
    const read = (name) => readFileSync(join(FIXTURES, name), "utf8");
    const fixture = JSON.parse(read("inputs.json"));
    return { unverified: true, llms: read("llms.txt"), ...fixture };
  }

  const [llms, gasPrice, feeHistory, ethUsdBody, tx] = await Promise.all([
    fetchText(QUOTE_URL),
    rpc("eth_gasPrice", []),
    rpc("eth_feeHistory", [`0x${BLOCKS_SAMPLED.toString(16)}`, "latest", []]),
    fetchText(ETH_USD_URL),
    rpc("eth_getTransactionReceipt", [SAMPLE_TX_HASH]),
  ]);
  return {
    unverified: false,
    llms,
    gasPrice,
    feeHistory,
    ethUsd: JSON.parse(ethUsdBody).data,
    tx,
  };
}

function buildRecord(inputs) {
  const readAt = new Date().toISOString();
  const readOn = readAt.slice(0, 10);

  assertQuote(inputs.llms);

  const baseFees = inputs.feeHistory.baseFeePerGas.map((hex) => Number(BigInt(hex)));
  if (baseFees.length === 0) throw new Error("feeHistory: no baseFeePerGas values");
  const p50Wei = percentile(baseFees, 50);
  const p95Wei = percentile(baseFees, 95);

  const ethUsd = Number(inputs.ethUsd.amount);
  if (!Number.isFinite(ethUsd) || ethUsd <= 0) throw new Error("ETH/USD: source did not return a positive amount");

  const spotWei = Number(BigInt(inputs.gasPrice));
  const measuredGasUsed = Number(BigInt(inputs.tx.gasUsed));
  if (!Number.isFinite(measuredGasUsed) || measuredGasUsed <= 0) throw new Error("gas sample: receipt carried no gasUsed");

  const doc = {
    schema: "paystage.facilitator-costs@1",
    generatedAt: readAt,
    unverified: inputs.unverified,
    quote: {
      text: EXPECTED_QUOTE,
      assertedSubstring: QUOTED_SUBSTRING,
      url: QUOTE_URL,
      readOn,
      readAt,
    },
    scenarios: {
      derived: true,
      note: "stress multipliers applied to the p50 gas cost; model choices, not fetched numbers",
      values: [1, 10, 30, 100],
    },
    feeFormula: {
      url: QUOTE_URL,
      readOn,
      gasMultiplier: 1.3,
      freeSettlementsPerReceivingWallet: 1000,
      creditsPerUsd: 1000,
      creditUsd: 0.001,
    },
    gas: {
      url: GAS_RPC_URL,
      readOn,
      readAt,
      chain: "Base",
      chainId: 8453,
      spotWei,
      blocksSampled: baseFees.length,
      percentile: 50,
      p50Wei,
      p95Wei,
      oldestBlock: inputs.feeHistory.oldestBlock,
    },
    ethUsd: {
      url: ETH_USD_URL,
      readOn,
      readAt,
      value: ethUsd,
    },
    gasPerSettlement: {
      url: GAS_RPC_URL,
      readOn,
      readAt,
      value: GAS_PER_SETTLEMENT,
      measuredGasUsed,
      sampleTxHash: SAMPLE_TX_HASH,
      basis: `the 65,000-gas planning figure is a round-up of a USDC transfer measured at ${measuredGasUsed} gas in tx ${SAMPLE_TX_HASH}`,
    },
  };

  assertEveryConstantSourced(doc);

  const gasCostUsd = (p50Wei * GAS_PER_SETTLEMENT * ethUsd) / 1e18;
  console.log(`facilitator-costs: ${inputs.unverified ? "UNVERIFIED (fixtures)" : "fetched"} ${readAt}`);
  console.log(`  quote  ${QUOTE_URL} (read ${readOn})`);
  console.log(`  gas    ${GAS_RPC_URL} spot ${spotWei} wei · feeHistory p50 ${p50Wei} / p95 ${p95Wei} wei over ${baseFees.length} blocks`);
  console.log(`  ETH    ${ETH_USD_URL} ${ethUsd} (read ${readOn})`);
  console.log(
    `  fee    ${GAS_PER_SETTLEMENT} gas × ${p50Wei} wei × $${ethUsd} = $${gasCostUsd.toFixed(8)} gas; ×1.3 = $${feeUsd({
      gasPriceWei: p50Wei,
      gasPerSettlement: GAS_PER_SETTLEMENT,
      ethUsd,
    }).toFixed(8)} break-even`,
  );
  return doc;
}

async function main() {
  if (CHECK) {
    if (!existsSync(OUT)) fail(2, `facilitator-costs: no committed record at ${OUT}`);
    let doc;
    try {
      doc = JSON.parse(readFileSync(OUT, "utf8"));
    } catch (error) {
      fail(2, `facilitator-costs: could not parse ${OUT}: ${error instanceof Error ? error.message : String(error)}`);
    }
    assertEveryConstantSourced(doc);

    const live = await fetchText(QUOTE_URL).catch((error) => {
      fail(2, `facilitator-costs: could not re-fetch ${QUOTE_URL}: ${error instanceof Error ? error.message : String(error)}`);
    });
    assertQuote(live);
    if (doc.quote?.text !== EXPECTED_QUOTE) {
      fail(10, "facilitator-costs: the committed quote is not the expected sentence — regenerate the record");
    }
    console.log(`facilitator-costs: in step — quote asserted at ${QUOTE_URL}, every constant carries a url and a read date`);
    return;
  }

  let inputs;
  try {
    inputs = await loadInputs();
  } catch (error) {
    fail(2, `facilitator-costs: a source was unreadable (${error instanceof Error ? error.message : String(error)})`);
  }

  let doc;
  try {
    doc = buildRecord(inputs);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    fail(message.includes("quoted sentence") ? 10 : 2, message);
  }

  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, `${JSON.stringify(doc, null, 2)}\n`);
  console.log(`facilitator-costs: wrote ${OUT}`);
}

await main();
