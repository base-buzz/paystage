import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * **#984 — the MCP access section may only state what a named test proves.**
 *
 * `SECURITY.md` states what the MCP server reads from the host and what it never
 * reads. Two ways that copy can rot, the same two #979 pinned for the replay section:
 *
 *   1. a row is deleted or softened, and the page still reads as a guarantee; or
 *   2. the row survives but the test it names has been renamed, so the citation
 *      points at nothing.
 *
 * This test reads the real page, requires every row and both tables, and opens each
 * cited file to confirm the named test is still there.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const PAGE = join(ROOT, "SECURITY.md");
const HEADING = "## MCP server host access (stdio and hosted)";

/** Values the section must state, not just mention a heading about. */
const STATEMENTS: Array<{ name: string; needles: string[] }> = [
  { name: "both surfaces", needles: ["stdio", "hosted"] },
  { name: "policy variable", needles: ["PAYSTAGE_POLICY_PATH"] },
  { name: "rpc variable", needles: ["PAYSTAGE_RPC_URL"] },
  { name: "files", needles: ["policy.json", "package.json"] },
  { name: "network", needles: ["sepolia.api.paystage.xyz/faucet", "receipt-key.json", "api.hyperliquid.xyz/info"] },
  { name: "does not read", needles: ["home", "credential", "process list"] },
  { name: "no signing", needles: ["never signs", "holds no wallet"] },
  { name: "no subprocess", needles: ["child_process", "subprocess"] },
  { name: "hosted limits", needles: ["no filesystem", "RECEIPT_SIGNING_KEY_PKCS8", "SUPABASE_URL"] },
  { name: "difference", needles: ["stdio vs hosted"] },
];

/** Every table row that must exist, by claim, with the test each one cites. */
const EXPECTED_ROWS: Array<{ claim: string; file: string; test: string }> = [
  {
    claim: "env: PAYSTAGE_POLICY_PATH",
    file: "packages/mcp/tests/host-access.test.ts",
    test: "reads only PAYSTAGE_POLICY_PATH from the environment",
  },
  {
    claim: "env: PAYSTAGE_RPC_URL",
    file: "packages/mcp/tests/host-access.test.ts",
    test: "reads only PAYSTAGE_RPC_URL for the auth tools, and a blank value falls back to the public RPC",
  },
  {
    claim: "file: one policy JSON",
    file: "packages/mcp/tests/host-access.test.ts",
    test: "reads no file except the policy it is given",
  },
  {
    claim: "file: its own package.json",
    file: "packages/mcp/tests/host-access.test.ts",
    test: "reports its version from the package's own package.json",
  },
  {
    claim: "network: testnet faucet",
    file: "packages/mcp/tests/untested-tools.test.ts",
    test: "posts only to the faucet URL the caller names, and defaults to the PayStage Sepolia faucet",
  },
  {
    claim: "network: receipt key",
    file: "packages/mcp/tests/verify.test.ts",
    test: "fetches the receipt key from the published default URL unless the caller names keyUrl",
  },
  {
    claim: "network: Hyperliquid info",
    file: "packages/mcp/tests/host-access.test.ts",
    test: "fetches Hyperliquid only when no snapshot is supplied",
  },
  {
    claim: "network: RPC",
    file: "packages/mcp/tests/host-access.test.ts",
    test: "sends only eth_call to the RPC, never a write method",
  },
  {
    claim: "transport: stdio",
    file: "packages/mcp/tests/host-access.test.ts",
    test: "speaks JSON-RPC over stdin/stdout and opens no listening port",
  },
  {
    claim: "env: hosted Worker bindings",
    file: "packages/mcp/tests/host-access.test.ts",
    test: "reads only the Worker bindings, and falls back to process.env for the provenance key",
  },
  {
    claim: "network: hosted telemetry",
    file: "packages/mcp/tests/host-access.test.ts",
    test: "writes one telemetry event per tool call to Supabase",
  },
  {
    claim: "none: home, temp, or system paths",
    file: "packages/mcp/tests/host-access.test.ts",
    test: "reads no home directory, credential file, or process list",
  },
  {
    claim: "none: credentials, keys, signing",
    file: "packages/mcp/tests/host-access.test.ts",
    test: "has no signing path and reads no private key",
  },
  {
    claim: "none: subprocess or shell",
    file: "packages/mcp/tests/host-access.test.ts",
    test: "spawns no subprocess and writes no files",
  },
  {
    claim: "none: writes to disk",
    file: "packages/mcp/tests/host-access.test.ts",
    test: "spawns no subprocess and writes no files",
  },
  {
    claim: "none: a third outbound host",
    file: "packages/mcp/tests/host-access.test.ts",
    test: "contains exactly two outbound URLs in its own code",
  },
  {
    claim: "none: filesystem on the hosted surface",
    file: "apps/hosted/tests/mcp-endpoint.test.ts",
    test: "refuses policy_path on the hosted surface, because a Worker has no filesystem",
  },
  {
    claim: "none: receipt-key fetch on the hosted surface",
    file: "packages/mcp/tests/host-access.test.ts",
    test: "takes the receipt key from RECEIPT_SIGNING_KEY_PKCS8 instead of fetching it",
  },
];

interface Row {
  claim: string;
  evidence: string;
  file: string;
  test: string;
}

function readPage(): string {
  expect(existsSync(PAGE), `security page is missing: ${PAGE}`).toBe(true);
  return readFileSync(PAGE, "utf8");
}

/** The section alone, so a row elsewhere on the page cannot satisfy this test. */
function mcpSection(page: string): string {
  const start = page.indexOf(HEADING);
  expect(start, `security page no longer has the heading: ${HEADING}`).toBeGreaterThanOrEqual(0);
  const next = page.indexOf("\n## ", start + HEADING.length);
  const section = next === -1 ? page.slice(start) : page.slice(start, next);
  expect(section.trim().length).toBeGreaterThan(0);
  return section;
}

/** Parse `| claim | what | evidence | \`file\` | \`test name\` |` rows from the section. */
function parseRows(section: string): Row[] {
  const rows: Row[] = [];
  for (const line of section.split("\n")) {
    if (!line.startsWith("|")) continue;
    const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
    if (cells.length !== 5) continue;
    if (cells[0] === "Access" || cells[0].startsWith("---")) continue;
    const fileCell = cells[3].match(/`([^`]+)`/);
    const testCell = cells[4].match(/`([^`]+)`/);
    if (!fileCell || !testCell) continue;
    rows.push({
      claim: cells[0].replace(/`/g, ""),
      evidence: cells[2],
      file: fileCell[1],
      test: testCell[1],
    });
  }
  return rows;
}

function hasTest(source: string, name: string): boolean {
  return [
    `it("${name}"`,
    `it('${name}'`,
    `test("${name}"`,
    `test('${name}'`,
    `it(\`${name}\``,
  ].some((needle) => source.includes(needle));
}

describe("security page: MCP host access and its tests (#984)", () => {
  it("keeps both tables and the values that make the section checkable", () => {
    const section = mcpSection(readPage()).toLowerCase();
    expect(section).toContain("### what it reads");
    expect(section).toContain("### what it does not read");
    for (const statement of STATEMENTS) {
      for (const needle of statement.needles) {
        expect(
          section,
          `the ${statement.name} statement is missing "${needle}" from the MCP section`,
        ).toContain(needle.toLowerCase());
      }
    }
  });

  it("keeps every claim, its evidence, and the test that pins it", () => {
    const rows = parseRows(mcpSection(readPage()));
    expect(rows.length, "the MCP claim -> proof tables have no parsable rows").toBeGreaterThanOrEqual(
      EXPECTED_ROWS.length,
    );

    for (const expected of EXPECTED_ROWS) {
      const row = rows.find((candidate) => candidate.claim === expected.claim);
      expect(row, `missing MCP access row for claim: ${expected.claim}`).toBeDefined();
      expect(row!.file, `wrong test file for claim: ${expected.claim}`).toBe(expected.file);
      expect(row!.test, `wrong test name for claim: ${expected.claim}`).toBe(expected.test);
      expect(row!.evidence.length, `empty evidence for claim: ${expected.claim}`).toBeGreaterThan(0);
      expect(
        row!.evidence.includes(".ts") || row!.evidence.includes("source scan"),
        `evidence for "${expected.claim}" is neither a file:line nor a named source scan: ${row!.evidence}`,
      ).toBe(true);
    }
  });

  it("every cited test name still exists in its named file", () => {
    for (const row of parseRows(mcpSection(readPage()))) {
      const testFile = resolve(ROOT, row.file);
      expect(existsSync(testFile), `cited test file does not exist: ${row.file}`).toBe(true);
      expect(
        hasTest(readFileSync(testFile, "utf8"), row.test),
        `SECURITY.md cites "${row.test}" in ${row.file}, but that test name is not in the file`,
      ).toBe(true);
    }
  });
});
