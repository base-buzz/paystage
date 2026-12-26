#!/usr/bin/env node
/**
 * Negative and positive fixtures for `bin/check-seller-index.mjs` (#1356).
 *
 * The probe is real for a live PR host; these tests stay offline through the fixture path.
 * Each case proves one property: a 402 host passes, a dead/non-x402 host is refused with a
 * reason, duplicates and malformed profiles are refused, and an added profile without a
 * regenerated index is stale.
 *
 *   node --test bin/check-seller-index.test.mjs
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const CHECKER = resolve(dirname(fileURLToPath(import.meta.url)), "check-seller-index.mjs");
const TEST_TMPDIR = resolve(dirname(fileURLToPath(import.meta.url)), "..", ".tmp", "seller-index-test");
const ROOT_BLOCK = "<!-- seller-index:start -->\nplaceholder\n<!-- seller-index:end -->\n";
const PAY_TO = "0x1111111111111111111111111111111111111111";

function seller(overrides = {}) {
  const host = overrides.host ?? "seller.test";
  const payTo = overrides.payTo ?? PAY_TO;
  const measured = payTo === "unknown" ? "https://402board.com/" : `https://402board.com/seller/${payTo.toLowerCase()}`;
  const body = overrides.body ?? `Self-declared seller profile; measured on [402board](${measured}).`;
  return [
    "---",
    `host: ${host}`,
    `name: ${overrides.name ?? "Seller Test"}`,
    `category: ${overrides.category ?? "search"}`,
    `website: ${overrides.website ?? `https://${host}/`}`,
    `payTo: ${payTo}`,
    `added: ${overrides.added ?? "2026-12-16"}`,
    "---",
    "",
    body,
    "",
    "| Method | Path | Price |",
    "| --- | --- | --- |",
    `| ${overrides.method ?? "GET"} | ${overrides.path ?? "/search"} | ${overrides.price ?? "0.01 USDC per call"} |`,
    "",
  ].join("\n");
}

function withFixture(files, fn) {
  mkdirSync(TEST_TMPDIR, { recursive: true });
  const root = mkdtempSync(join(TEST_TMPDIR, "seller-index-fixture-"));
  mkdirSync(join(root, "sellers"), { recursive: true });
  writeFileSync(join(root, "README.md"), `# Fixture\n\n${ROOT_BLOCK}`);
  writeFileSync(join(root, "sellers", "README.md"), `# Sellers\n\n${ROOT_BLOCK}`);
  for (const [path, contents] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, contents);
  }
  try {
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function run(root, args) {
  return spawnSync(process.execPath, [CHECKER, "--root", root, ...args], { encoding: "utf8" });
}

function writeProbe(root, results) {
  const path = join(root, "probe.json");
  writeFileSync(path, JSON.stringify(results));
  return path;
}

function prepared(root) {
  const result = run(root, ["--write"]);
  assert.equal(result.status, 0, result.stderr);
}

test("a valid host that answers 402 passes, and the index is current", () => {
  withFixture({ "sellers/seller.test.md": seller() }, (root) => {
    prepared(root);
    const probe = writeProbe(root, { "seller.test": { status: 402, url: "https://seller.test/search" } });
    const result = run(root, ["--probe", probe]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /1 sellers · 1 endpoints/);
    assert.match(result.stdout, /1\/1 hosts answer HTTP 402/);
    assert.match(result.stdout, /ok  seller\.test — GET https:\/\/seller\.test\/search -> HTTP 402/);

    const index = JSON.parse(readFileSync(join(root, "sellers", "index.json"), "utf8"));
    assert.equal(index.totals.sellers, 1);
    assert.equal(index.totals.endpoints, 1);
    assert.equal(index.sellers[0].host, "seller.test");
    assert.match(readFileSync(join(root, "sellers", "INDEX.md"), "utf8"), /1 sellers · 1 endpoints — add yours/);
    assert.match(readFileSync(join(root, "README.md"), "utf8"), /1 sellers · 1 endpoints — add yours/);
    assert.match(readFileSync(join(root, "sellers", "README.md"), "utf8"), /1 sellers · 1 endpoints — add yours/);
  });
});

test("a non-x402 host is refused with the status as the reason", () => {
  withFixture({ "sellers/seller.test.md": seller() }, (root) => {
    prepared(root);
    const probe = writeProbe(root, { "seller.test": { status: 200 } });
    const result = run(root, ["--probe", probe]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /seller\.test: refused/);
    assert.match(result.stderr, /expected HTTP 402/);
    assert.match(result.stderr, /HTTP 200/);
  });
});

test("a dead host is refused with the network reason", () => {
  withFixture({ "sellers/seller.test.md": seller() }, (root) => {
    prepared(root);
    const probe = writeProbe(root, { "seller.test": { status: 0, error: "ENOTFOUND" } });
    const result = run(root, ["--probe", probe]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /seller\.test: refused/);
    assert.match(result.stderr, /expected HTTP 402/);
    assert.match(result.stderr, /ENOTFOUND/);
  });
});

test("a host with no fixture probe result is refused, not silently passed", () => {
  withFixture({ "sellers/seller.test.md": seller() }, (root) => {
    prepared(root);
    const probe = writeProbe(root, {});
    const result = run(root, ["--probe", probe]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /no fixture probe result for seller\.test/);
  });
});

test("a duplicate host is refused even when the filenames differ", () => {
  withFixture(
    {
      "sellers/seller.test.md": seller(),
      "sellers/other.test.md": seller({ host: "seller.test", website: "https://other.test/" }),
    },
    (root) => {
      const result = run(root, ["--check", "--no-probe"]);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /duplicate host "seller\.test"/);
    },
  );
});

test("a missing required frontmatter field is refused", () => {
  const broken = seller().replace(/^name: Seller Test\n/m, "");
  withFixture({ "sellers/seller.test.md": broken }, (root) => {
    const result = run(root, ["--check", "--no-probe"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /missing required frontmatter field "name"/);
  });
});

test("a malformed filename and host are refused", () => {
  withFixture({ "sellers/Bad_Host.md": seller({ host: "Bad_Host", website: "https://bad.example/" }) }, (root) => {
    const result = run(root, ["--check", "--no-probe"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /filename "Bad_Host\.md" is not a lowercase host/);
    assert.match(result.stderr, /host "Bad_Host" is not a lowercase host/);
  });
});

test("a profile must say self-declared and link its measured page", () => {
  const noDeclared = seller({ body: `Measured on [402board](https://402board.com/seller/${PAY_TO.toLowerCase()}).` });
  withFixture({ "sellers/seller.test.md": noDeclared }, (root) => {
    const result = run(root, ["--check", "--no-probe"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /body must say "self-declared"/);
  });

  const wrongPage = seller({ body: "Self-declared; measured on [402board](https://402board.com/seller/0xdeadbeef)." });
  withFixture({ "sellers/seller.test.md": wrongPage }, (root) => {
    const result = run(root, ["--check", "--no-probe"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /body must link the measured seller page/);
    assert.match(result.stderr, new RegExp(`https://402board\\.com/seller/${PAY_TO.toLowerCase()}`));
  });
});

test("a profile added without regeneration makes the index stale", () => {
  withFixture({ "sellers/seller.test.md": seller() }, (root) => {
    prepared(root);
    writeFileSync(
      join(root, "sellers", "second.test.md"),
      seller({ host: "second.test", payTo: "0x2222222222222222222222222222222222222222", path: "/second" }),
    );
    const probe = writeProbe(root, { "seller.test": 402, "second.test": 402 });
    const result = run(root, ["--probe", probe]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /sellers\/INDEX\.md is stale/);
    assert.match(result.stderr, /sellers\/index\.json is stale/);
    assert.match(result.stderr, /README\.md seller count is stale/);
    assert.match(result.stderr, /sellers\/README\.md seller count is stale/);
    assert.match(result.stderr, /run node bin\/check-seller-index\.mjs --write/);
  });
});
