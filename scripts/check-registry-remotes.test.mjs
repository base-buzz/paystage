import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import {
  checkLocalManifests,
  evaluatePublishedServers,
  latestByName,
  validateDeclaration,
} from "./check-registry-remotes.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ledger = JSON.parse(readFileSync(join(ROOT, "registry/mcp-servers.json"), "utf8"));

const remoteDecl = (url = "https://api.paystage.xyz/mcp") => ({
  namespace: "io.github.base-buzz",
  status: "canonical",
  transport: "remote",
  remotes: [{ type: "streamable-http", url }],
});
const stdioDecl = (reason = "Local policy evaluation reads a file on disk; there is no hosted endpoint.") => ({
  namespace: "io.github.base-buzz",
  status: "canonical",
  transport: "stdio-only",
  stdioOnlyReason: reason,
});

function entry(name, version, extra = {}, isLatest = false) {
  return {
    server: { name, version, ...extra },
    _meta: { "io.modelcontextprotocol.registry/official": { isLatest } },
  };
}

test("the committed ledger and every local server.json satisfy the rule", () => {
  const packagesDir = join(ROOT, "packages");
  const manifests = readdirSync(packagesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => join(packagesDir, d.name, "server.json"));
  const files = manifests.filter((f) => {
    try {
      readFileSync(f);
      return true;
    } catch {
      return false;
    }
  });
  assert.deepEqual(checkLocalManifests(files, ledger), []);
  assert.ok(files.length >= 5);
});

test("a local manifest with no remotes and no reason fails", () => {
  const dir = mkdtempSync(join(tmpdir(), "registry-remotes-"));
  try {
    const file = join(dir, "server.json");
    writeFileSync(file, JSON.stringify({ name: "io.github.base-buzz/preflight", version: "1.0.0" }));
    const problems = checkLocalManifests([file], ledger);
    assert.ok(problems.some((p) => /no stated stdio-only reason/.test(p)), problems.join("\n"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("latestByName prefers the official isLatest flag, then the highest version", () => {
  const latest = latestByName([
    entry("io.github.base-buzz/x402-payment-safety", "0.8.19", { remotes: [] }, false),
    entry("io.github.base-buzz/x402-payment-safety", "0.8.18", { remotes: [] }, true),
    entry("other.example/tool", "9.9.9"),
  ]);
  assert.equal(latest.size, 1);
  assert.equal(latest.get("io.github.base-buzz/x402-payment-safety").version, "0.8.18");
});

test("a published stdio-only server needs a stated reason", () => {
  const missing = evaluatePublishedServers(
    [
      entry("io.github.base-buzz/x402-payment-safety", "0.8.19", { remotes: [{ type: "streamable-http", url: "https://api.paystage.xyz/mcp" }] }, true),
      entry("io.github.base-buzz/preflight", "0.6.2", {}, true),
    ],
    {
      servers: {
        "io.github.base-buzz/x402-payment-safety": remoteDecl(),
        "io.github.base-buzz/preflight": stdioDecl("short"),
      },
    },
  );
  assert.ok(missing.problems.some((p) => /preflight@0\.6\.2/.test(p) && /stated stdio-only reason/.test(p)), missing.problems.join("\n"));
  assert.ok(
    missing.problems.some((p) => /preflight: stdio-only declaration must state why/.test(p)),
    missing.problems.join("\n"),
  );
});

test("a published entry with remotes passes only when the ledger names the same remote", () => {
  const entries = [
    entry(
      "io.github.base-buzz/x402-payment-safety",
      "0.8.19",
      { remotes: [{ type: "streamable-http", url: "https://api.paystage.xyz/mcp" }] },
      true,
    ),
  ];
  const ok = evaluatePublishedServers(entries, { servers: { "io.github.base-buzz/x402-payment-safety": remoteDecl() } });
  assert.deepEqual(ok.problems, []);

  const wrong = evaluatePublishedServers(entries, {
    servers: { "io.github.base-buzz/x402-payment-safety": remoteDecl("https://elsewhere.example/mcp") },
  });
  assert.ok(wrong.problems.some((p) => /not listed in registry\/mcp-servers\.json/.test(p)), wrong.problems.join("\n"));
});

test("the canonical remote entry is required, and a stdio-only server with a reason passes", () => {
  const ledgerSample = {
    servers: {
      "io.github.base-buzz/x402-payment-safety": remoteDecl(),
      "io.github.base-buzz/preflight": { ...stdioDecl(), namespace: "io.github.base-buzz" },
      "xyz.paystage/mcp": {
        namespace: "xyz.paystage",
        status: "retired-dns-frozen",
        transport: "stdio-only",
        stdioOnlyReason: "Frozen retired DNS entry; the proof private key is not held, so it cannot be republished. Canonical entry carries the remote.",
      },
    },
  };
  const entries = [
    entry("io.github.base-buzz/x402-payment-safety", "0.8.19", { remotes: [{ type: "streamable-http", url: "https://api.paystage.xyz/mcp" }] }, true),
    entry("io.github.base-buzz/preflight", "0.6.2", {}, true),
    entry("xyz.paystage/mcp", "0.3.2", {}, true),
    entry("xyz.paystage/mcp", "0.2.2", {}, false),
  ];
  const result = evaluatePublishedServers(entries, ledgerSample);
  assert.deepEqual(result.problems, []);
  assert.equal(result.summary.length, 3);

  const absent = evaluatePublishedServers([entry("io.github.base-buzz/preflight", "0.6.2", {}, true)], ledgerSample);
  assert.ok(absent.problems.some((p) => /x402-payment-safety is absent/.test(p)), absent.problems.join("\n"));
});

test("validateDeclaration rejects a stdio-only entry with no reason or a malformed remote", () => {
  assert.ok(validateDeclaration("io.github.base-buzz/preflight", { transport: "stdio-only" }).length > 0);
  assert.ok(validateDeclaration("io.github.base-buzz/x", { transport: "remote", remotes: [{ type: "streamable-http", url: "http://insecure.example/mcp" }] }).length > 0);
  assert.deepEqual(validateDeclaration("io.github.base-buzz/x", { transport: "remote", remotes: [{ type: "streamable-http", url: "https://api.paystage.xyz/mcp" }] }), []);
});
