#!/usr/bin/env node
/**
 * The discovery probe and the asserted discovery set must not silently describe different files (#1247).
 *
 * R363 found the defect this guard exists to stop: R344's probe covered
 *   llms.txt, sitemap.xml, /.well-known/x402, openapi.json,
 * while `docs/discovery-files.md` asserted a different set:
 *   /.well-known/paystage.json, /.well-known/x402, /.well-known/mcp.json, /.well-known/agent-registration.json.
 * Only one file was in both, and nothing was red about it.
 *
 * The rule: the probe set (the six files in `bin/lib/discovery-set.mjs`) and the set asserted by the doc's
 * first File table must match — OR the doc must state which files it asserts and why the probe covers more
 * (a sentence naming the asserted four and the probe's six/more). Anything else exits 1 with the diff.
 *
 *   node bin/check-discovery-set.mjs                              # find docs/discovery-files.md
 *   node bin/check-discovery-set.mjs --asserted docs/discovery-files.md
 *   node bin/check-discovery-set.mjs --asserted FILE --json
 *
 * Exit 0 sets align (or divergence is explained) · 1 divergence without the sentence · 2 the asserted
 * file is missing/unreadable or has no parseable File table (unknown, not fine).
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  DISCOVERY_FILES,
  PROBE_FILE_SET,
  compareDiscoverySets,
  explainsProbeSuperset,
  normalizeDiscoveryFile,
  parseAssertedSet,
} from "./lib/discovery-set.mjs";

export {
  DISCOVERY_FILES,
  PROBE_FILE_SET,
  compareDiscoverySets,
  explainsProbeSuperset,
  normalizeDiscoveryFile,
  parseAssertedSet,
};

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function resolveAssertedPath({ root = ROOT, asserted = null } = {}) {
  if (asserted) return resolve(asserted);
  if (process.env.DISCOVERY_ASSERTED_FILE) return resolve(process.env.DISCOVERY_ASSERTED_FILE);
  const candidates = [
    resolve(root, "docs/discovery-files.md"),
    resolve(root, "../paystage/docs/discovery-files.md"),
    "/work/paystage/docs/discovery-files.md",
  ];
  return candidates.find((path) => existsSync(path)) ?? null;
}

/** Pure evaluation over markdown text, so a fixture can prove both directions without a filesystem. */
export function evaluateDiscoverySet(markdown, { probeFiles = PROBE_FILE_SET } = {}) {
  const asserted = parseAssertedSet(markdown);
  if (asserted.length === 0) {
    return {
      ok: false,
      unreadable: true,
      detail: "no asserted File table could be parsed — unknown, not fine",
      probe: probeFiles,
      asserted,
      missingFromAsserted: probeFiles,
      extraInAsserted: [],
      explained: false,
    };
  }
  return compareDiscoverySets({ probeFiles, asserted, markdown });
}

function main() {
  const argv = process.argv.slice(2);
  const flag = (name) => {
    const i = argv.indexOf(`--${name}`);
    return i > -1 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : null;
  };
  const jsonOut = argv.includes("--json");
  const assertedPath = resolveAssertedPath({ asserted: flag("asserted") });
  if (!assertedPath || !existsSync(assertedPath)) {
    console.error(
      "check-discovery-set: cannot read the asserted discovery doc — pass --asserted FILE or set DISCOVERY_ASSERTED_FILE",
    );
    return 2;
  }
  let markdown;
  try {
    markdown = readFileSync(assertedPath, "utf8");
  } catch (error) {
    console.error(`check-discovery-set: cannot read ${assertedPath} — ${error.message}`);
    return 2;
  }
  const result = evaluateDiscoverySet(markdown);
  if (result.unreadable) {
    console.error(`check-discovery-set: ${assertedPath}: ${result.detail}`);
    return 2;
  }
  if (jsonOut) {
    console.log(JSON.stringify({ ...result, assertedFile: assertedPath }, null, 2));
  } else if (result.ok) {
    console.log(
      `check-discovery-set: ok — ${result.detail} (asserted in ${assertedPath}; probe has ${result.probe.length}: ${result.probe.join(", ")})`,
    );
  } else {
    console.error(`check-discovery-set: ${result.detail}`);
    if (result.missingFromAsserted.length) {
      console.error(`  in the probe, not asserted: ${result.missingFromAsserted.join(", ")}`);
    }
    if (result.extraInAsserted.length) {
      console.error(`  asserted, not in the probe: ${result.extraInAsserted.join(", ")}`);
    }
    console.error(
      "  Either name the same six in the doc, or add a sentence stating which files the page asserts and why the probe covers more.",
    );
  }
  return result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exit(main());
}
