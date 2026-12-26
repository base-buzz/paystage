#!/usr/bin/env node
/**
 * #1752 — the one-shot payee guard.
 *
 * Fails when:
 *   1. the one-shot host list stops matching the committed R624 record
 *      (`docs/state/payee-collection-additions-2026-12-18.json`): every host it classifies
 *      `per-request payee` must be in the list, with that record's sampled address and probe date;
 *   2. a one-shot host's sampled address is presented as the host's payee somewhere that
 *      should print the class instead (the census panel and the scan payee field);
 *   3. the payee field loses the class label or the sample date;
 *   4. a wallet family, derivation or account type is asserted beside a one-shot payee.
 *
 *   node scripts/check-one-shot-payees.mjs
 *
 * Exit 0 publishable · 1 a problem · 2 unreadable input.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  module: join(ROOT, "apps/console/src/lib/one-shot-payees.ts"),
  component: join(ROOT, "apps/console/src/components/board-site/HostPayeeCensusPanel.tsx"),
  scan: join(ROOT, "apps/console/src/lib/scan.ts"),
  source: join(ROOT, "docs/state/payee-collection-additions-2026-12-18.json"),
};
const LABEL = "one-shot payee (per request)";
const failures = [];
const fail = (message) => failures.push(message);

function readText(path, label) {
  if (!existsSync(path)) {
    fail(`${label} is missing at ${path}`);
    return null;
  }
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    console.error(`one-shot-payees: unreadable ${label} — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
}

function readJson(path, label) {
  const text = readText(path, label);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch (error) {
    fail(`${label} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

const source = readJson(FILES.source, "payee-collection-additions-2026-12-18.json");
const module = readText(FILES.module, "one-shot-payees.ts");
const component = readText(FILES.component, "HostPayeeCensusPanel.tsx");
const scan = readText(FILES.scan, "scan.ts");

/** host -> { address, sampleDate } from the committed record's per-request classification. */
const fromSource = new Map();
if (source) {
  const verification = source.verification ?? {};
  const perRequestHosts = verification.per_request_hosts ?? {};
  for (const addition of Array.isArray(source.additions) ? source.additions : []) {
    if (addition?.verification?.classification !== "per-request payee") continue;
    for (const host of Array.isArray(addition.hosts) ? addition.hosts : []) {
      fromSource.set(host, {
        address: String(addition.address ?? "").toLowerCase(),
        sampleDate: String((addition.payee_probe_dates ?? [])[0] ?? ""),
      });
    }
  }
  if (fromSource.size === 0) fail("the committed record carries no per-request payee classification");
  for (const [host, address] of Object.entries(perRequestHosts)) {
    const entry = fromSource.get(host);
    if (!entry) fail(`verification.per_request_hosts names ${host}, but no addition is classified per-request payee for it`);
    else if (entry.address !== String(address).toLowerCase()) {
      fail(`verification.per_request_hosts ${host} is ${address}, the addition says ${entry.address}`);
    }
  }
  if (!/Do not refresh a census payTo from a single 402 challenge/.test(String(verification.rule ?? ""))) {
    fail("the committed record no longer carries the rule against refreshing a census payTo from one challenge");
  }
}

/** host -> { address, sampleDate } from the display module's literal records. */
const fromModule = new Map();
if (module) {
  const blocks = module.split(/\{\s*host:\s*"/).slice(1);
  for (const block of blocks) {
    const host = /^([^"]+)"/.exec(block)?.[1] ?? "";
    const address = /sampledAddress:\s*"(0x[0-9a-f]{40})"/i.exec(block)?.[1]?.toLowerCase() ?? "";
    const sampleDate = /sampleDate:\s*"(\d{4}-\d{2}-\d{2})"/.exec(block)?.[1] ?? "";
    if (host) fromModule.set(host, { address, sampleDate });
  }
  if (fromModule.size !== 4) fail(`one-shot-payees.ts declares ${fromModule.size} hosts, expected the four R624 hosts`);
  if (!module.includes(`"${LABEL}"`)) fail(`one-shot-payees.ts does not declare the label "${LABEL}"`);
  if (!/walletFamilyInferred:\s*false/.test(module)) fail("one-shot-payees.ts does not record walletFamilyInferred: false");
  if (/walletFamilyInferred:\s*true/.test(module)) fail("one-shot-payees.ts infers a wallet family");
}

for (const [host, entry] of fromModule) {
  const sourceEntry = fromSource.get(host);
  if (!sourceEntry) {
    fail(`${host} is in the one-shot list but the committed record does not classify it per-request payee`);
    continue;
  }
  if (entry.address !== sourceEntry.address) fail(`${host}: sampled address ${entry.address} != the committed record's ${sourceEntry.address}`);
  if (entry.sampleDate !== sourceEntry.sampleDate) fail(`${host}: sample date ${entry.sampleDate} != the committed record's ${sourceEntry.sampleDate}`);
}
for (const host of fromSource.keys()) {
  if (!fromModule.has(host)) fail(`${host} is classified per-request payee but is missing from the one-shot list`);
}

// The payee field must print the class and the date, and must not print the sampled address as the payee.
if (component) {
  if (!/oneShotPayeeFor/.test(component)) fail("HostPayeeCensusPanel.tsx does not read the one-shot class for a host");
  const field = /data-one-shot-payee[^>]*>([\s\S]{0,400}?)<\/span>\s*\)/.exec(component)?.[1] ?? "";
  if (!field) fail("HostPayeeCensusPanel.tsx has no data-one-shot-payee field");
  else {
    if (!/ONE_SHOT_PAYEE_LABEL/.test(field)) fail("HostPayeeCensusPanel.tsx's one-shot payee field does not print the class label");
    if (!/sampleDate/.test(field)) fail("HostPayeeCensusPanel.tsx's one-shot payee field does not print the sample date");
  }
}
if (scan) {
  if (!/oneShotPayeeFact/.test(scan)) fail("scan.ts does not use the one-shot payee fact");
  if (!/oneShotPayeeByAddress/.test(scan)) fail("scan.ts does not classify a sampled one-shot address");
  if (!/href:\s*oneShot\s*\?\s*null/.test(scan)) fail("scan.ts still links a one-shot host's payee field to one address");
}

// No family/derivation/account-type claim beside the one-shot class.
const CLAIM = /\b(wallet family|derivation|derived from|HD wallet|BIP-?32|BIP-?44|CREATE2|counterfactual|smart account|EOA)\b/i;
const sources = [
  ["one-shot-payees.ts", module],
  ["HostPayeeCensusPanel.tsx", component],
  ["scan.ts", scan],
].filter(([, text]) => text);
for (const [name, text] of sources) {
  for (const line of text.split("\n")) {
    if (!/one-shot|oneShot|ONE_SHOT/.test(line)) continue;
    const hit = CLAIM.exec(line);
    if (!hit) continue;
    // A negation of the claim is the point ("infers no wallet family"), a bare use is the defect.
    if (/\b(no|not|never|infer no|infers no)\b[^.]{0,40}$/i.test(line.slice(0, hit.index))) continue;
    fail(`${name}: a one-shot payee line asserts "${hit[0]}" — ${line.trim().slice(0, 140)}`);
  }
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`  FAIL ${failure}`);
  console.error(`one-shot-payees: ${failures.length} problem(s)`);
  process.exit(1);
}
console.log(
  `one-shot-payees: ok — ${fromModule.size} per-request hosts carry the class label and the sample date, ` +
    "match the committed R624 record, and assert no wallet family",
);
