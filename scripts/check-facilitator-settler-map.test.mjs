import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(ROOT, "scripts", "check-facilitator-settler-map.mjs");
const BASE = {
  schema: "paystage-facilitator-exclusions/v1",
  version: 3,
  entries: [
    {
      address: "0x1111111111111111111111111111111111111111",
      operator: "Meridian",
      chain: "eip155:8453",
      source: "https://x402-trust.com/facilitator/meridian",
      readOn: "2026-12-03",
    },
    {
      address: "0x2222222222222222222222222222222222222222",
      operator: "Coinbase",
      chain: ["eip155:8453", "eip155:137"],
      source: "https://x402-list.com/api/v1/facilitators/coinbase",
      sourceOrigin: "x402scan",
      readOn: "2026-12-20",
    },
  ],
};

function run(entries) {
  const dir = mkdtempSync(join(ROOT, ".check-map-"));
  try {
    const mapPath = join(dir, "map.json");
    writeFileSync(mapPath, JSON.stringify({ ...BASE, entries }));
    const result = spawnSync(process.execPath, [SCRIPT, "--map", mapPath, "--states", join(dir, "absent.json")], {
      encoding: "utf8",
    });
    return { status: result.status, out: `${result.stdout}${result.stderr}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("accepts a chain-tagged, sourced, dated map", () => {
  const result = run(BASE.entries);
  assert.equal(result.status, 0, result.out);
});

test("fails when an address has no chain", () => {
  const entries = BASE.entries.map((entry) => ({ ...entry }));
  delete entries[0].chain;
  const result = run(entries);
  assert.equal(result.status, 1, result.out);
  assert.match(result.out, /missing chain/);
});

test("fails when an address has no read date", () => {
  const entries = BASE.entries.map((entry) => ({ ...entry }));
  delete entries[1].readOn;
  const result = run(entries);
  assert.equal(result.status, 1, result.out);
  assert.match(result.out, /missing or invalid readOn/);
});

test("fails when an x402-list entry has no recorded origin or a duplicate address exists", () => {
  const entries = BASE.entries.map((entry) => ({ ...entry }));
  delete entries[1].sourceOrigin;
  const result = run(entries);
  assert.equal(result.status, 1, result.out);
  assert.match(result.out, /no sourceOrigin/);

  const duplicate = [BASE.entries[0], { ...BASE.entries[1], address: BASE.entries[0].address.toUpperCase().replace("0X", "0x") }];
  const dupResult = run(duplicate);
  assert.equal(dupResult.status, 1, dupResult.out);
  assert.match(dupResult.out, /duplicate address/);
});
