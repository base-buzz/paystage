import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import {
  checkLocalManifests,
  checkPublishManifest,
  evaluatePublishedServers,
  evaluateSearchAlias,
  latestByName,
  validateDeclaration,
} from "./check-registry-remotes.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ledger = JSON.parse(readFileSync(join(ROOT, "docs/registry/mcp-servers.json"), "utf8"));
const publishManifest = JSON.parse(readFileSync(join(ROOT, "docs/registry/publish/xyz.paystage-mcp/server.json"), "utf8"));
const canonicalManifest = JSON.parse(readFileSync(join(ROOT, "packages/mcp/server.json"), "utf8"));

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
const xyzRemoteDecl = () => ({
  namespace: "xyz.paystage",
  status: "compatibility-remote",
  transport: "remote",
  remotes: [{ type: "streamable-http", url: "https://api.paystage.xyz/mcp" }],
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
  assert.deepEqual(checkPublishManifest(publishManifest, canonicalManifest, ledger), []);
});

test("the xyz publish manifest is remote-only and must track the canonical release", () => {
  assert.ok(
    checkPublishManifest({ ...publishManifest, version: "0.0.1" }, canonicalManifest, ledger).some((p) => /does not match packages\/mcp\/server\.json version/.test(p)),
  );
  assert.ok(
    checkPublishManifest({ ...publishManifest, packages: [{ registryType: "npm", identifier: "@paystage/mcp", version: "0.8.19", transport: { type: "stdio" } }] }, canonicalManifest, ledger).some((p) => /must be remote-only/.test(p)),
  );
  assert.ok(
    checkPublishManifest({ ...publishManifest, remotes: [{ type: "streamable-http", url: "https://elsewhere.example/mcp" }] }, canonicalManifest, ledger).some((p) => /must carry streamable-http https:\/\/api\.paystage\.xyz\/mcp/.test(p)),
  );
});

test("search=paystage must resolve xyz.paystage/mcp with the hosted remote", () => {
  const old = evaluateSearchAlias([entry("xyz.paystage/mcp", "0.3.2", {}, true)]);
  assert.ok(old.problems.some((p) => /does not name the hosted remote/.test(p)), old.problems.join("\n"));

  const republished = evaluateSearchAlias([
    entry("xyz.paystage/mcp", "0.3.2", {}, false),
    entry("xyz.paystage/mcp", "0.8.19", { remotes: [{ type: "streamable-http", url: "https://api.paystage.xyz/mcp" }] }, true),
  ]);
  assert.deepEqual(republished.problems, []);
  assert.equal(republished.alias.version, "0.8.19");

  const absent = evaluateSearchAlias([entry("xyz.paystage/preflight", "0.2.2", {}, true)]);
  assert.ok(absent.problems.some((p) => /is absent from search=paystage/.test(p)), absent.problems.join("\n"));
});

test("#1152: a remote carrying our channel tag matches the ledger's published URL; a different path still fails", () => {
  const dir = mkdtempSync(join(tmpdir(), "registry-remotes-channel-"));
  try {
    const file = join(dir, "server.json");
    const manifest = JSON.parse(readFileSync(join(ROOT, "packages", "mcp", "server.json"), "utf8"));
    manifest.remotes = manifest.remotes.map((remote) => ({
      ...remote,
      url: `${remote.url}${remote.url.includes("?") ? "&" : "?"}channel=mcp-registry`,
    }));
    writeFileSync(file, JSON.stringify(manifest));
    assert.deepEqual(checkLocalManifests([file], ledger), []);
    manifest.remotes = manifest.remotes.map((remote) => ({ ...remote, url: "https://api.paystage.xyz/other" }));
    writeFileSync(file, JSON.stringify(manifest));
    assert.ok(checkLocalManifests([file], ledger).some((p) => /is not listed in docs\/registry\/mcp-servers\.json/.test(p)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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
  assert.ok(wrong.problems.some((p) => /not listed in docs\/registry\/mcp-servers\.json/.test(p)), wrong.problems.join("\n"));
});

test("the canonical remote entry and the xyz compatibility remote pass, and frozen stdio-only aliases carry a reason", () => {
  const ledgerSample = {
    servers: {
      "io.github.base-buzz/x402-payment-safety": remoteDecl(),
      "io.github.base-buzz/preflight": { ...stdioDecl(), namespace: "io.github.base-buzz" },
      "xyz.paystage/mcp": xyzRemoteDecl(),
      "xyz.paystage/preflight": {
        namespace: "xyz.paystage",
        status: "retired-dns-frozen",
        transport: "stdio-only",
        stdioOnlyReason: "Reads a local policy file and is stdio-only by design. Frozen under the retired xyz.paystage namespace.",
      },
    },
  };
  const entries = [
    entry("io.github.base-buzz/x402-payment-safety", "0.8.19", { remotes: [{ type: "streamable-http", url: "https://api.paystage.xyz/mcp" }] }, true),
    entry("io.github.base-buzz/preflight", "0.6.2", {}, true),
    entry("xyz.paystage/mcp", "0.8.19", { remotes: [{ type: "streamable-http", url: "https://api.paystage.xyz/mcp" }] }, true),
    entry("xyz.paystage/mcp", "0.3.2", {}, false),
    entry("xyz.paystage/preflight", "0.2.2", {}, true),
  ];
  const result = evaluatePublishedServers(entries, ledgerSample);
  assert.deepEqual(result.problems, []);
  assert.equal(result.summary.length, 4);

  const absent = evaluatePublishedServers([entry("io.github.base-buzz/preflight", "0.6.2", {}, true)], ledgerSample);
  assert.ok(absent.problems.some((p) => /x402-payment-safety is absent/.test(p)), absent.problems.join("\n"));
});

test("validateDeclaration rejects a stdio-only entry with no reason or a malformed remote", () => {
  assert.ok(validateDeclaration("io.github.base-buzz/preflight", { transport: "stdio-only" }).length > 0);
  assert.ok(validateDeclaration("io.github.base-buzz/x", { transport: "remote", remotes: [{ type: "streamable-http", url: "http://insecure.example/mcp" }] }).length > 0);
  assert.deepEqual(validateDeclaration("io.github.base-buzz/x", { transport: "remote", remotes: [{ type: "streamable-http", url: "https://api.paystage.xyz/mcp" }] }), []);
});
