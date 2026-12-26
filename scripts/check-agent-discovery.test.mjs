#!/usr/bin/env node
/**
 * Negative fixture for `check-agent-discovery.mjs` (#951).
 *
 * A guard that cannot fail is a guard nobody should trust. These tests build a small fixture tree from the real
 * declaration files, prove all eight assertions pass, then delete or break one declaration at a time and assert the
 * failure names the file and the host — a missing discovery file must be a red line, never a skip.
 *
 *   node --test scripts/check-agent-discovery.test.mjs
 *
 * No network, no dependencies beyond Node.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  DISCOVERY_FILES,
  SURFACES,
  evaluateDiscoverySources,
  evaluateDiscoverySetAlignment,
  evaluateX402SourceParity,
} from "./check-agent-discovery.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The files source mode reads, by relative path. Copying only these keeps the fixture small and explicit. */
const FILES = [
  "apps/hosted/src/app.ts",
  "apps/hosted/src/routes/well-known.ts",
  "apps/hosted/src/routes/well-known-mcp.ts",
  "apps/hosted/src/routes/well-known-manifest.ts",
  "apps/hosted/src/x402-discovery.ts",
  "apps/hosted/src/generated/x402-sellers.generated.json",
  "apps/console/src/middleware.ts",
  "apps/console/src/app/agent-manifest.json/route.ts",
  "apps/console/src/app/x402/discovery/route.ts",
  "apps/console/src/app/agent-registration.json/route.ts",
  "apps/console/src/lib/agent-manifest.ts",
  "apps/console/public/.well-known/mcp.json",
  "packages/mcp/src/tools.ts",
  "docs/discovery-files.md",
];

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "agent-discovery-"));
  for (const file of FILES) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    cpSync(join(ROOT, file), join(root, file));
  }
  return root;
}

function reader(root) {
  return (relative) => {
    try {
      return readFileSync(join(root, relative), "utf8");
    } catch {
      return null;
    }
  };
}

test("the real declarations satisfy all eight source assertions", () => {
  const root = fixture();
  try {
    const { assertions, problems } = evaluateDiscoverySources(reader(root));
    assert.equal(assertions.length, 8);
    assert.deepEqual(problems, []);
    // Every surface/file pair is present exactly once — four files on two hosts.
    assert.equal(new Set(assertions.map((a) => a.name)).size, 8);
    assert.deepEqual(
      assertions.map((a) => `${a.name}`),
      SURFACES.flatMap((surface) => DISCOVERY_FILES.map((file) => `${surface.host} ${file.path}`)),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a missing console route is red and names the file and host", () => {
  const root = fixture();
  try {
    rmSync(join(root, "apps/console/src/app/agent-registration.json/route.ts"));
    const { problems } = evaluateDiscoverySources(reader(root));
    assert.equal(problems.length, 1);
    assert.match(problems[0], /paystage\.xyz \/\.well-known\/agent-registration\.json/);
    assert.match(problems[0], /route\.ts is missing/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a dropped worker mount is red rather than silently unserved", () => {
  const root = fixture();
  try {
    const app = readFileSync(join(root, "apps/hosted/src/app.ts"), "utf8");
    writeFileSync(
      join(root, "apps/hosted/src/app.ts"),
      app.replace("app.route(\"/\", wellKnownManifestRoutes);", ""),
    );
    const { problems } = evaluateDiscoverySources(reader(root));
    assert.equal(problems.length, 1);
    assert.match(problems[0], /api\.paystage\.xyz \/\.well-known\/paystage\.json/);
    assert.match(problems[0], /none of .* is mounted in apps\/hosted\/src\/app\.ts/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a body with the wrong shape is red", () => {
  const root = fixture();
  try {
    const mcp = JSON.parse(readFileSync(join(root, "apps/console/public/.well-known/mcp.json"), "utf8"));
    delete mcp.transports;
    writeFileSync(join(root, "apps/console/public/.well-known/mcp.json"), JSON.stringify(mcp));
    const { problems } = evaluateDiscoverySources(reader(root));
    assert.equal(problems.length, 1);
    assert.match(problems[0], /paystage\.xyz \/\.well-known\/mcp\.json/);
    assert.match(problems[0], /not name \+ non-empty transports/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("both hosts build the x402 document from one shared source", () => {
  const root = fixture();
  try {
    const parity = evaluateX402SourceParity(reader(root));
    assert.equal(parity.ok, true, parity.detail);
    assert.match(parity.detail, /x402-discovery\.ts/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an apex route that goes back to a hand-typed copy is red", () => {
  const root = fixture();
  try {
    writeFileSync(
      join(root, "apps/console/src/app/x402/discovery/route.ts"),
      [
        'import { NextResponse } from "next/server";',
        "const RESOURCES = [",
        '  "https://api.paystage.xyz/v1/evaluate_mcp_payment",',
        "];",
        "export function GET() { return NextResponse.json({ version: 1, resources: RESOURCES }); }",
      ].join("\n"),
    );
    const parity = evaluateX402SourceParity(reader(root));
    assert.equal(parity.ok, false);
    assert.ok(parity.problems.some((problem) => /does not call buildX402Discovery/.test(problem)));
    assert.ok(parity.problems.some((problem) => /carries its own resource list/.test(problem)));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/**
 * #1857: a followed redirect is one card read, not zero.
 *
 * The fixture is a request log from the api host: canonical 308 -> pinned 200, a direct pinned fetch, a redirect
 * a client did not follow, and two non-card paths. Counting only 200s at the canonical path scores the first
 * client zero; counting every request scores it two. One is the number that describes a card read.
 */
test("a followed 308 counts one card read, and the pinned path is counted too", async () => {
  const { countCardReads, isMcpCardPath, MCP_CARD_PATHS } = await import("./check-agent-discovery.mjs");
  const fixture = JSON.parse(readFileSync(join(ROOT, "scripts/fixtures/discovery/card-read-redirect.json"), "utf8"));
  const reads = countCardReads(fixture.requests);

  // Four card requests that carried a card: the followed pair (one), a direct pinned fetch (one), the unfollowed
  // redirect (not a read), and the server-card URL is not the card these counters cover.
  assert.equal(reads.length, 3);
  assert.deepEqual(reads.map((read) => [read.path, read.status, read.followed, read.counted]), [
    ["/.well-known/mcp/v0.8.19.json", 200, true, true],
    ["/.well-known/mcp/v0.8.19.json", 200, false, true],
    ["/.well-known/mcp.json", 308, false, false],
  ]);
  // One read per client session, never two for one fetch.
  assert.equal(reads.filter((read) => read.counted).length, 2);
  assert.equal(reads.filter((read) => read.path === "/.well-known/mcp.json" && read.counted).length, 0);
  assert.equal(reads.find((read) => read.followed)?.path, "/.well-known/mcp/v0.8.19.json");

  // The pinned path is a card path, so a counter that lists the card cannot silently drop it.
  for (const path of MCP_CARD_PATHS.filter((entry) => !entry.includes("<version>"))) {
    assert.equal(isMcpCardPath(path), true, path);
  }
  assert.equal(isMcpCardPath("/.well-known/mcp/v1.2.3-canary.4.json"), true);
  assert.equal(isMcpCardPath("/.well-known/x402"), false);
  assert.equal(isMcpCardPath("/.well-known/mcp/server-card.json"), false);
  assert.equal(isMcpCardPath(null), false);
});
test("the documented asserted set matches the probe's six or explains why the probe covers more", () => {
  const root = fixture();
  try {
    const real = evaluateDiscoverySetAlignment(reader(root));
    assert.equal(real.ok, true, real.detail);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a divergent asserted set without the explanatory sentence is red (#1247)", () => {
  const root = fixture();
  try {
    writeFileSync(
      join(root, "docs/discovery-files.md"),
      [
        "| File | The source |",
        "| --- | --- |",
        "| `/.well-known/paystage.json` | manifest |",
        "| `/.well-known/x402` | x402 |",
        "| `/.well-known/mcp.json` | card |",
        "| `/.well-known/agent-registration.json` | registration |",
      ].join("\n"),
    );
    const broken = evaluateDiscoverySetAlignment(reader(root));
    assert.equal(broken.ok, false);
    assert.match(broken.detail, /diverge without the sentence/);
    assert.ok(broken.problems.some((problem) => /probe has \/llms\.txt/.test(problem)));

    writeFileSync(
      join(root, "docs/discovery-files.md"),
      [
        "| File | The source |",
        "| --- | --- |",
        "| `/.well-known/paystage.json` | manifest |",
        "| `/.well-known/x402` | x402 |",
        "| `/.well-known/mcp.json` | card |",
        "| `/.well-known/agent-registration.json` | registration |",
        "",
        "This page asserts the four files our hosts declare; the probe covers six because llms.txt, sitemap.xml and /openapi.json are general crawler conventions.",
      ].join("\n"),
    );
    const explained = evaluateDiscoverySetAlignment(reader(root));
    assert.equal(explained.ok, true, explained.detail);
    assert.match(explained.detail, /states why the probe covers 6/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
