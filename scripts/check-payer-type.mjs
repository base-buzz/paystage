#!/usr/bin/env node
/**
 * Guard for the 402board payer view (#1352 / #1375).
 *
 *   node scripts/check-payer-type.mjs
 *
 * Checks the committed data and the source the payer view renders:
 *   1. the frames payer row in the committed snapshot names CaliburEntry v1.0.0 (verified), keyCount 0
 *      and the distinct `root-key-only` state, with ROOT_KEY_SETTINGS (admin, no expiry);
 *   2. a fixture with keyCount 0 and a fixture with keyCount 1 exist, and the keyCount 1 fixture carries
 *      a key type and an expiry while the keyCount 0 fixture says "root key only";
 *   3. the model and pages carry the required tokens (root key only, P256 / WebAuthnP256 / Secp256k1,
 *      extra keys) and never call a 7702 account with extra keys unsafe/risky;
 *   4. the probe reads eth_getCode, keyCount(), keyAt(i) and getKeySettings(keyHash) over Base RPC;
 *   5. the /payers page and /payer/[address] route are wired in the board inventory, rewrites and guard.
 *
 * No network: the snapshot is the committed dated measurement. Exit 0 ok · 1 failure · 2 unreadable.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FRAMES = "0x555ce236c0220695b68341bc48c68d52210cc35b";
const CALIBUR = "0x000000009b1d0af20d8c6d0a44e162d11f9b8f00";
const KEY_TYPES = new Set(["P256", "WebAuthnP256", "Secp256k1"]);
const FORBIDDEN = /\b(unsafe|dangerous|risky|risk)\b/i;

function read(root, rel, failures) {
  const path = join(root, rel);
  if (!existsSync(path)) {
    failures.push(`${rel} is missing`);
    return "";
  }
  return readFileSync(path, "utf8");
}

function readJson(root, rel, failures) {
  const text = read(root, rel, failures);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (error) {
    failures.push(`${rel} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

export function evaluate(root = ROOT) {
  const failures = [];
  const snapshot = readJson(root, "apps/console/src/lib/payer-types.generated.json", failures);
  const fixtures = readJson(root, "apps/console/src/lib/payer-types.fixtures.json", failures);
  const inventory = readJson(root, "apps/console/src/lib/board-site.json", failures);
  const model = read(root, "apps/console/src/lib/payer-types.ts", failures);
  const view = read(root, "apps/console/src/components/board-site/PayerTypeView.tsx", failures);
  const payersPage = read(root, "apps/console/src/app/board-site/payers/page.tsx", failures);
  const payerPage = read(root, "apps/console/src/app/board-site/payer/[address]/page.tsx", failures);
  const probe = read(root, "scripts/probe-payer-types.mjs", failures);
  const nextConfig = read(root, "apps/console/next.config.ts", failures);
  const modelTest = read(root, "apps/console/tests/payer-type.test.ts", failures);
  const probeTest = read(root, "scripts/probe-payer-types.test.mjs", failures);

  if (snapshot) {
    if (snapshot.schema !== "paystage-payer-types/v1") failures.push("snapshot schema is not paystage-payer-types/v1");
    if (snapshot.chain !== "eip155:8453") failures.push("snapshot chain is not eip155:8453 (Base mainnet)");
    if (!snapshot.measuredAt || Number.isNaN(Date.parse(snapshot.measuredAt))) {
      failures.push("snapshot has no readable measuredAt date");
    }
    const frames = snapshot.payerRecords?.find((payer) => payer.address?.toLowerCase() === FRAMES);
    if (!frames) {
      failures.push(`snapshot is missing the frames payer ${FRAMES}`);
    } else {
      if (frames.kind !== "eip7702") failures.push("frames payer kind is not eip7702");
      if (frames.delegate?.toLowerCase() !== CALIBUR) failures.push("frames payer delegate is not CaliburEntry v1.0.0");
      if (!/CaliburEntry v1\.0\.0/.test(frames.delegateName ?? "")) {
        failures.push("frames payer delegateName does not name CaliburEntry v1.0.0");
      }
      if (frames.delegateVerified !== true) failures.push("frames payer delegate is not marked verified");
      if (frames.keyCount !== 0) failures.push(`frames payer keyCount is ${frames.keyCount}, expected 0`);
      if (frames.keyState !== "root-key-only") failures.push("frames payer keyState is not root-key-only");
      if (!Array.isArray(frames.keys) || frames.keys.length !== 0) failures.push("frames payer carries extra keys");
      if (frames.rootKey?.isAdmin !== true || frames.rootKey?.expiration !== null) {
        failures.push("frames payer root key is not admin / no expiry");
      }
    }
    const simple = snapshot.payerRecords?.find((payer) => payer.address?.toLowerCase() === "0x2b38a4bb7ce552e82d5664224bacc1c3daf1ab7d");
    if (simple && simple.keyState !== "unreadable") {
      failures.push("Simple7702Account payer is not labelled unreadable for keyCount (it exposes no Calibur keyCount)");
    }
    const contract = snapshot.payerRecords?.find((payer) => payer.kind === "contract");
    if (!contract) failures.push("snapshot has no contract payer row (the three-way type is incomplete)");
    const eoa = snapshot.payerRecords?.find((payer) => payer.kind === "eoa");
    if (!eoa) failures.push("snapshot has no EOA payer row (the three-way type is incomplete)");
  }

  if (fixtures) {
    const zero = fixtures.payerRecords?.find((payer) => payer.keyCount === 0);
    const one = fixtures.payerRecords?.find((payer) => payer.keyCount === 1);
    if (!zero) failures.push("fixture set has no keyCount 0 record");
    else if (zero.keyState !== "root-key-only") failures.push("keyCount 0 fixture is not root-key-only");
    if (!one) {
      failures.push("fixture set has no keyCount 1 record");
    } else {
      if (one.keyState !== "extra-keys") failures.push("keyCount 1 fixture is not extra-keys");
      if (!one.keys?.length) failures.push("keyCount 1 fixture has no key entries");
      else {
        if (!KEY_TYPES.has(one.keys[0].keyType)) failures.push("keyCount 1 fixture has no named key type");
        if (!one.keys[0].expiration) failures.push("keyCount 1 fixture has no expiry");
      }
    }
  }

  const frontend = { model, view, payersPage, payerPage };
  for (const [name, source] of Object.entries(frontend)) {
    if (!source) continue;
    if (FORBIDDEN.test(source)) {
      const line = source.split("\n").find((entry) => FORBIDDEN.test(entry))?.trim().slice(0, 100);
      failures.push(`${name} calls an extra-key account unsafe/risky: ${line}`);
    }
  }
  if (!model.includes("0 extra keys (root key only)")) {
    failures.push("payer-types.ts does not render the exact 0 extra keys (root key only) sentence");
  }
  for (const token of ["root-key-only", "extra-keys", "P256", "WebAuthnP256", "Secp256k1", "not a safety verdict"]) {
    if (!model.includes(token)) failures.push(`payer-types.ts is missing the token ${token}`);
  }
  if (!view.includes("PayerTypeTable") || !view.includes("keysSentence")) {
    failures.push("the payer view does not render the key state");
  }
  if (!payersPage.includes("PayerTypeTable") || !payersPage.includes("PAYER_TYPE_RULE")) {
    failures.push("the /payers page does not render the payer table and the 7702-vs-service rule");
  }
  if (!payerPage.includes("PayerKeyList") || !payerPage.includes("PayerTypeField")) {
    failures.push("the /payer/[address] page does not render the payer type and key list");
  }

  for (const token of ["eth_getCode", "keyCount", "keyAt", "getKeySettings", "root-key-only", "extra-keys"]) {
    if (!probe.includes(token)) failures.push(`probe-payer-types.mjs is missing ${token}`);
  }
  if (/\b(unsafe|dangerous|risky)\b/i.test(JSON.stringify(snapshot) + JSON.stringify(fixtures))) {
    failures.push("the snapshot or fixtures call an extra-key account unsafe/risky");
  }

  if (inventory) {
    const pages = inventory.pages ?? [];
    if (!pages.some((entry) => entry.path === "/payers")) failures.push("board-site.json has no /payers page");
    if (inventory.payerPattern !== "/payer/[address]" || inventory.payerFile !== "payer/[address]/page.tsx") {
      failures.push("board-site.json does not declare payerPattern / payerFile");
    }
  }
  if (!nextConfig.includes('boardRewrite("/payer/:address"')) {
    failures.push("next.config.ts has no 402board.com rewrite for /payer/:address");
  }
  if (!nextConfig.includes('boardRewrite("/payers"')) {
    failures.push("next.config.ts has no 402board.com rewrite for /payers");
  }
  if (!existsSync(join(root, "apps/console/src/app/board-site/payers/page.tsx"))) {
    failures.push("the /payers route file is missing");
  }
  if (!existsSync(join(root, "apps/console/src/app/board-site/payer/[address]/page.tsx"))) {
    failures.push("the /payer/[address] route file is missing");
  }
  if (!modelTest.includes("root key only") || !modelTest.includes("2027-01-01T00:00:00Z")) {
    failures.push("the console test does not pin the keyCount 0 root-key-only and keyCount 1 expiry renders");
  }
  if (!probeTest.includes("root-key-only") || !probeTest.includes("P256")) {
    failures.push("the probe test does not pin root-key-only and the P256 key read");
  }

  return failures;
}

function main() {
  if (!existsSync(ROOT) || !existsSync(join(ROOT, "apps/console"))) {
    console.error("check-payer-type: cannot read the console app");
    process.exit(2);
  }
  const failures = evaluate(ROOT);
  if (failures.length > 0) {
    console.error("check-payer-type: FAIL");
    for (const failure of failures.slice(0, 30)) console.error(`  - ${failure}`);
    if (failures.length > 30) console.error(`  … and ${failures.length - 30} more`);
    process.exit(1);
  }
  console.log(
    "check-payer-type: ok — frames payer is CaliburEntry with keyCount 0 (root key only), keyCount 1 fixture pins key type + expiry, extra keys carry no safety verdict, and the /payers view is wired",
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
