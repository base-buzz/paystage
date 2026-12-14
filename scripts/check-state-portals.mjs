#!/usr/bin/env node
/**
 * State-portal classification guard (#1114).
 *
 * The pilot's classification file records, per state, one of three access classes — `bulk-file`,
 * `js-app`, or `unreachable` — with a reason, the probe date, and the user agent that produced it.
 * A WAF verdict is a statement about this network on that date, and a per-name cost for a `js-app`
 * state cannot be a number while no browser exists on this host: the browser is the stated
 * prerequisite.
 *
 * This guard refuses the ways that table can drift back:
 *
 *   1. a fourth class or an old `blocked` label replaces the three-class table;
 *   2. a state is classified without a `reason`, `probeDate` or `userAgent`;
 *   3. two unreachable states are flattened into one reason (a WAF page, a 403 and a DNS failure are
 *      debugged differently);
 *   4. a `js-app` entry carries a numeric per-name cost, or omits the browser prerequisite.
 *
 *   node scripts/check-state-portals.mjs      # exit 0 clean · 1 a problem · 2 the file is unreadable
 *
 * Static: no network, no build.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const DATA_PATH = "docs/state/state-portals.json";
export const CLASSES = ["bulk-file", "js-app", "unreachable"];

/**
 * The corrected table from R318/R1114. Oklahoma is `bulk-file` because it publishes the owner-level
 * CSV (R704), even though the page linking it is an Angular shell; the reason field records that.
 */
export const EXPECTED_STATE_CLASSES = {
  WI: "bulk-file",
  OK: "bulk-file",
  TX: "js-app",
  CA: "js-app",
  FL: "unreachable",
  NY: "unreachable",
  OH: "unreachable",
};

const CLASS_REASON_PATTERNS = {
  "bulk-file": /file|csv|xlsx/i,
  "js-app": /angular|javascript|\bjs\b|shell/i,
  unreachable: /waf|reject|403|redirect|301|resolve|dns|enotfound|host/i,
};

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const nonEmpty = (v) => typeof v === "string" && v.trim().length > 0;
const isDate = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const isHttp = (v) => typeof v === "string" && /^https?:\/\//.test(v);

/** Every numeric leaf under a js-app per-name cost object is a forbidden cost/measurement number. */
function numericLeaves(value, path = "") {
  if (typeof value === "number") return [path || "<root>"];
  if (Array.isArray(value)) return value.flatMap((item, i) => numericLeaves(item, `${path}[${i}]`));
  if (isObject(value)) return Object.entries(value).flatMap(([k, v]) => numericLeaves(v, path ? `${path}.${k}` : k));
  return [];
}

export function validateClassification(data) {
  const problems = [];
  const fail = (message) => problems.push(message);

  if (!isObject(data)) return ["classification file is not an object"];
  if (data.schemaVersion !== 1) fail("schemaVersion must be 1");
  if (!nonEmpty(data.topic)) fail("topic is missing");
  if (!nonEmpty(data.probeMethod)) fail("probeMethod is missing");
  if (!nonEmpty(data.userAgent) || data.userAgent.length < 20) fail("top-level userAgent is missing or too short");
  if (!/network|client|date/i.test(data.userAgentNote ?? "")) {
    fail("userAgentNote must say a WAF verdict is about this network/client/date");
  }
  if (!isDate(data.probeDate)) fail("top-level probeDate is not a YYYY-MM-DD date");

  if (!Array.isArray(data.classes) || data.classes.join(",") !== CLASSES.join(",")) {
    fail(`classes must be exactly ${CLASSES.join(" / ")} (got ${JSON.stringify(data.classes)})`);
  }
  if (!Array.isArray(data.accessOrder) || data.accessOrder.join(",") !== CLASSES.join(",")) {
    fail(`accessOrder must be ${CLASSES.join(" -> ")}`);
  }
  for (const cls of CLASSES) {
    if (!nonEmpty(data.classDefinition?.[cls])) fail(`classDefinition.${cls} is missing`);
  }

  const portals = Array.isArray(data.portals) ? data.portals : [];
  if (portals.length === 0) fail("portals[] is empty");
  const expectedStates = Object.keys(EXPECTED_STATE_CLASSES);
  if (portals.length !== expectedStates.length) {
    fail(`portals[] has ${portals.length} entries, expected ${expectedStates.length}`);
  }

  const seen = new Set();
  const reasons = new Map();
  for (const entry of portals) {
    if (!isObject(entry)) { fail("portal entry is not an object"); continue; }
    const tag = entry.state ?? "??";
    if (!/^[A-Z]{2}$/.test(tag)) fail(`${tag}: bad state code`);
    if (seen.has(tag)) fail(`${tag}: duplicate state`);
    seen.add(tag);
    if (!nonEmpty(entry.name)) fail(`${tag}: name is missing`);
    if (!isHttp(entry.url)) fail(`${tag}: url is not http(s)`);
    if (!CLASSES.includes(entry.class)) fail(`${tag}: class ${JSON.stringify(entry.class)} is not one of ${CLASSES.join("/")}`);
    const expectedClass = EXPECTED_STATE_CLASSES[tag];
    if (expectedClass && entry.class !== expectedClass) {
      fail(`${tag}: corrected table says ${expectedClass}, file says ${entry.class}`);
    }
    if (!nonEmpty(entry.reason)) fail(`${tag}: reason is missing`);
    else {
      if (reasons.has(entry.reason)) fail(`${tag}: reason duplicates ${reasons.get(entry.reason)} — each state gets its own reason`);
      reasons.set(entry.reason, tag);
      const pattern = CLASS_REASON_PATTERNS[entry.class];
      if (pattern && !pattern.test(entry.reason)) fail(`${tag}: reason does not support class ${entry.class}`);
    }
    if (!isDate(entry.probeDate)) fail(`${tag}: probeDate is missing or not a YYYY-MM-DD date`);
    if (!nonEmpty(entry.userAgent) || entry.userAgent.length < 20) fail(`${tag}: userAgent is missing or too short`);
    if (!isObject(entry.probe) || !Number.isFinite(entry.probe.status)) fail(`${tag}: probe.status is missing`);

    if (entry.class === "js-app") {
      const cost = entry.perNameCost;
      if (!isObject(cost)) {
        fail(`${tag}: js-app must carry a perNameCost object naming the browser prerequisite, not a number`);
      } else {
        const numbers = numericLeaves(cost);
        if (numbers.length > 0) fail(`${tag}: js-app perNameCost carries a number at ${numbers.join(", ")} — the browser is the prerequisite, not a number`);
        if (cost.value !== null) fail(`${tag}: js-app perNameCost.value must be null, not a number`);
        if (!nonEmpty(cost.status)) fail(`${tag}: js-app perNameCost.status is missing`);
        if (!nonEmpty(cost.prerequisite) || !/browser/i.test(cost.prerequisite)) {
          fail(`${tag}: js-app perNameCost.prerequisite must state the browser as a prerequisite`);
        }
      }
      // A numeric cost typed beside the object is the same defect.
      for (const [key, value] of Object.entries(entry)) {
        if (["probe", "perNameCost"].includes(key)) continue;
        if (/(cost|price|usd|seconds|duration)/i.test(key) && (typeof value === "number" || (typeof value === "string" && /\d/.test(value)))) {
          fail(`${tag}: js-app entry carries a numeric per-name cost field ${key}=${JSON.stringify(value)}`);
        }
      }
    }
  }

  for (const code of expectedStates) {
    if (!seen.has(code)) fail(`${code}: missing from the corrected table`);
  }
  // Keep the access order so `bulk-file` is visited before `js-app`, and `unreachable` last.
  const classOrder = portals.map((entry) => CLASSES.indexOf(entry.class));
  for (let i = 1; i < classOrder.length; i += 1) {
    if (classOrder[i] < classOrder[i - 1]) {
      fail(`portals are not grouped in access order (${CLASSES.join(" -> ")})`);
      break;
    }
  }

  return problems;
}

export function readClassification(root = ROOT) {
  const full = join(root, DATA_PATH);
  if (!existsSync(full)) return { unreadable: `${DATA_PATH} is missing` };
  try {
    return { data: JSON.parse(readFileSync(full, "utf8")) };
  } catch (error) {
    return { unreadable: `${DATA_PATH} is not JSON — ${error instanceof Error ? error.message : error}` };
  }
}

function main() {
  const { data, unreadable } = readClassification();
  if (unreadable) {
    console.error(`check-state-portals: ${unreadable} — exit 2 (unknown, not fine)`);
    process.exit(2);
  }
  const problems = validateClassification(data);
  for (const problem of problems) console.log(`  FAIL ${problem}`);
  const counts = Object.fromEntries(CLASSES.map((c) => [c, (data.portals ?? []).filter((p) => p.class === c).length]));
  console.log(
    `check-state-portals: ${data.portals.length} portal(s) · ` +
      CLASSES.map((c) => `${counts[c]} ${c}`).join(" · ") +
      ` · probe ${data.probeDate} · ${problems.length} problem(s)`,
  );
  process.exit(problems.length ? 1 : 0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
