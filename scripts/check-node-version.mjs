#!/usr/bin/env node
/**
 * The local gate must run on the same Node major the CI workflow pins (#1987).
 *
 *   node scripts/check-node-version.mjs
 *
 * Exit 0 ci.yml and .nvmrc name one major and this process is on it · 1 the workflow and .nvmrc disagree ·
 * 2 this process is not on the pinned major (or the pin files cannot be read).
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateNodePin } from "./lib/node-pin.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function main() {
  let workflowText;
  let nvmrcText;
  try {
    workflowText = readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8");
    nvmrcText = readFileSync(join(ROOT, ".nvmrc"), "utf8");
  } catch (error) {
    console.error(`node-version: cannot read the pin files — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
  const result = evaluateNodePin({ workflowText, nvmrcText, current: process.versions.node });
  if (!result.ok) {
    console.error("node-version: CI and the local gate do not share one Node major:");
    for (const problem of result.problems) console.error(`  ${problem}`);
    process.exit(result.localMismatch ? 2 : 1);
  }
  console.log(
    `node-version: ci.yml pins Node ${result.pinMajor} in ${result.workflowVersions.length} job(s), .nvmrc pins ${result.pinMajor}, and this process is Node ${result.currentNode}`,
  );
  process.exit(0);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
