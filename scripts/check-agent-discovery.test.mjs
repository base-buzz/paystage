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
  evaluateToolSetParity,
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

test("the real declarations satisfy all eight source assertions plus the tool-set parity", () => {
  const root = fixture();
  try {
    const { assertions, problems } = evaluateDiscoverySources(reader(root));
    assert.equal(assertions.length, 9);
    assert.deepEqual(problems, []);
    // Every surface/file pair is present exactly once — four files on two hosts.
    assert.equal(new Set(assertions.map((a) => a.name)).size, 9);
    assert.deepEqual(
      assertions.slice(0, 8).map((a) => `${a.name}`),
      SURFACES.flatMap((surface) => DISCOVERY_FILES.map((file) => `${surface.host} ${file.path}`)),
    );
    assert.match(assertions[8].name, /\/\.well-known\/paystage\.json same tool set and count/);
    assert.equal(assertions[8].ok, true, assertions[8].detail);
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

/**
 * #2060: the manifest parity is exact and the count is checked.
 *
 * `evaluateToolSetParity` is pure, so each failure is tripped with no network and no tree. Order is not required (a
 * reversed apex passes); a missing tool, an extra tool and a wrong `tool_count` each fail and name what is wrong.
 */
const EXPECTED = ["evaluate_mcp_payment", "list_outstanding_auths", "evaluate_outstanding_auths"];

const toolSetParity = (overrides = {}) =>
  evaluateToolSetParity({
    apiTools: EXPECTED,
    apexTools: EXPECTED,
    apiToolCount: EXPECTED.length,
    apexToolCount: EXPECTED.length,
    expectedTools: EXPECTED,
    ...overrides,
  });

test("an exact tool set with true counts passes and order is not required (#2060)", () => {
  const exact = toolSetParity();
  assert.equal(exact.ok, true, exact.detail);
  assert.deepEqual(exact.problems, []);

  const reversed = toolSetParity({ apexTools: [...EXPECTED].reverse() });
  assert.equal(reversed.ok, true, reversed.detail);
});

test("a manifest missing a tool fails and names it (#2060)", () => {
  const missing = "evaluate_outstanding_auths";
  const result = toolSetParity({
    apexTools: EXPECTED.filter((tool) => tool !== missing),
    apexToolCount: EXPECTED.length - 1,
  });
  assert.equal(result.ok, false);
  assert.ok(
    result.problems.includes(`apex tools[] is missing ${missing} present on the api`),
    result.detail,
  );
  assert.ok(result.problems.includes(`apex tools[] is missing ${missing} from TOOL_NAMES`), result.detail);
});

test("a manifest adding an extra tool fails and names it (#2060)", () => {
  const extra = "evaluate_extra_tool";
  const result = toolSetParity({ apexTools: [...EXPECTED, extra], apexToolCount: EXPECTED.length + 1 });
  assert.equal(result.ok, false);
  assert.ok(result.problems.includes(`apex tools[] has extra ${extra} not on the api`), result.detail);
  assert.ok(result.problems.includes(`apex tools[] has extra ${extra} not in TOOL_NAMES`), result.detail);
});

test("a wrong tool_count fails against tools.length and TOOL_NAMES.length separately (#2060)", () => {
  // The stated count is wrong while the list is right: both count rules fire.
  const wrong = toolSetParity({ apiToolCount: 2 });
  assert.equal(wrong.ok, false);
  assert.ok(wrong.problems.includes("api tool_count 2 !== tools.length 3"), wrong.detail);
  assert.ok(wrong.problems.includes("api tool_count 2 !== TOOL_NAMES.length 3"), wrong.detail);

  // The list is short and the count matches it: tools.length passes, TOOL_NAMES.length still fails.
  const short = toolSetParity({ apiTools: EXPECTED.slice(0, 2), apiToolCount: 2 });
  assert.equal(short.ok, false);
  assert.ok(short.problems.includes("api tool_count 2 !== TOOL_NAMES.length 3"), short.detail);
  assert.ok(!short.problems.includes("api tool_count 2 !== tools.length 2"), short.detail);
});

test("source mode fails when the apex manifest drops a tool (#2060)", () => {
  const root = fixture();
  try {
    const file = join(root, "apps/console/src/lib/agent-manifest.ts");
    const source = readFileSync(file, "utf8");
    const broken = source.replace(/\n  \{\n    name: "evaluate_velocity",[\s\S]*?\n  \},/, "");
    assert.notEqual(broken, source, "fixture mutation did not match the evaluate_velocity entry");
    writeFileSync(file, broken);
    const { problems } = evaluateDiscoverySources(reader(root));
    assert.ok(
      problems.some((problem) => /apex tools\[\] is missing evaluate_velocity present on the api/.test(problem)),
      problems.join("\n"),
    );
    assert.ok(
      problems.some((problem) => /apex tools\[\] is missing evaluate_velocity from TOOL_NAMES/.test(problem)),
      problems.join("\n"),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("source mode fails when the apex manifest adds an extra tool (#2060)", () => {
  const root = fixture();
  try {
    const file = join(root, "apps/console/src/lib/agent-manifest.ts");
    const source = readFileSync(file, "utf8");
    const broken = source.replace(
      "\n];\n\nexport const PAYSTAGE_MANIFEST",
      [
        "",
        "  {",
        '    name: "evaluate_extra_tool",',
        '    package: "@paystage/mcp",',
        '    summary: "not registered by the server",',
        "    decisions: [],",
        '    input: "x",',
        '    output: "x",',
        '    network: "none",',
        "  },",
        "];",
        "",
        "export const PAYSTAGE_MANIFEST",
      ].join("\n"),
    );
    assert.notEqual(broken, source, "fixture mutation did not match the end of TOOLS");
    writeFileSync(file, broken);
    const { problems } = evaluateDiscoverySources(reader(root));
    assert.ok(
      problems.some((problem) => /apex tools\[\] has extra evaluate_extra_tool not on the api/.test(problem)),
      problems.join("\n"),
    );
    assert.ok(
      problems.some((problem) => /apex tools\[\] has extra evaluate_extra_tool not in TOOL_NAMES/.test(problem)),
      problems.join("\n"),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("source mode fails on a wrong tool_count in the API route (#2060)", () => {
  const root = fixture();
  try {
    const file = join(root, "apps/hosted/src/routes/well-known-manifest.ts");
    const source = readFileSync(file, "utf8");
    const broken = source.replace("tool_count: TOOL_NAMES.length,", "tool_count: 9,");
    assert.notEqual(broken, source, "fixture mutation did not match the tool_count line");
    writeFileSync(file, broken);
    const { problems } = evaluateDiscoverySources(reader(root));
    assert.ok(problems.some((problem) => /api tool_count 9 !== tools\.length 10/.test(problem)), problems.join("\n"));
    assert.ok(
      problems.some((problem) => /api tool_count 9 !== TOOL_NAMES\.length 10/.test(problem)),
      problems.join("\n"),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("source mode reads and checks an apex tool_count when one is stated (#2060)", () => {
  const root = fixture();
  try {
    const file = join(root, "apps/console/src/lib/agent-manifest.ts");
    const source = readFileSync(file, "utf8");
    const broken = source.replace("  tools: TOOLS,\n", "  tools: TOOLS,\n  tool_count: 9,\n");
    assert.notEqual(broken, source, "fixture mutation did not match the tools line");
    writeFileSync(file, broken);
    const { problems } = evaluateDiscoverySources(reader(root));
    assert.ok(problems.some((problem) => /apex tool_count 9 !== tools\.length 10/.test(problem)), problems.join("\n"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
