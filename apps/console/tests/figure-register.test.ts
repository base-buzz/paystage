import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/* The register rules run under Node in `scripts/`; the guards there are plain `.mjs` on purpose. */
// @ts-ignore -- untyped Node module shared with scripts/check-figure-labels.mjs
import { OUT_OF_SCOPE, SURFACES } from "../../../scripts/lib/figure-definitions.mjs";
// @ts-ignore -- untyped Node module shared with scripts/check-figure-labels.mjs
import { auditFigureRegister, auditFigureScope, collectDynamicFigures, collectPlacements, collectTables } from "../../../scripts/lib/figure-labels.mjs";
// @ts-ignore -- the generator is also the idempotence oracle for the committed register
import { auditValues, buildRegister } from "../../../scripts/gen-figure-register.mjs";
// @ts-ignore -- the #690 guard now reads the register for its item 3b
import { auditNetworkCoverage } from "../../../scripts/lib/network-coverage.mjs";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const REGISTER_FILE = join(ROOT, "apps/console/src/lib/figure-register.generated.json");

function entry(overrides: Record<string, string>) {
  return {
    id: "fixture.figure",
    label: "concentration",
    population: "payees",
    unit: "share",
    window: "7 days",
    source: "a committed capture",
    page: "/fixture",
    ...overrides,
  };
}

function audit({ entries, sources }: { entries: ReturnType<typeof entry>[]; sources: Record<string, string> }) {
  const placements: unknown[] = [];
  const tables: unknown[] = [];
  const dynamic: unknown[] = [];
  for (const [file, text] of Object.entries(sources)) {
    placements.push(...collectPlacements(file, text));
    tables.push(...collectTables(file, text));
    dynamic.push(...collectDynamicFigures(file, text));
  }
  return auditFigureRegister({ entries, placements, tables, dynamic });
}

describe("a label may name exactly one definition (#1101 / R306)", () => {
  it("fails two 'concentration' entries on different windows", () => {
    const problems = audit({
      entries: [
        entry({ id: "market.payees.concentration", window: "market join (volume captured 2026-12-05)", page: "/market/payees" }),
        entry({ id: "market.chainSplit.payerConcentration", window: "6 hours", page: "/market/chain-split" }),
      ],
      sources: {
        "payees.tsx": '<span data-figure="market.payees.concentration">{n}</span>',
        "split.tsx": '<span data-figure="market.chainSplit.payerConcentration">{n}</span>',
      },
    });
    expect(problems).toEqual([expect.stringContaining('label "concentration" names 2 different definitions')]);
  });

  it("passes two entries that share a label and the whole tuple", () => {
    const problems = audit({
      entries: [entry({ id: "a" }), entry({ id: "b", page: "/other" })],
      sources: {
        "a.tsx": '<span data-figure="a">{n}</span>',
        "b.tsx": '<span data-figure="b">{n}</span>',
      },
    });
    expect(problems).toEqual([]);
  });
});

describe("every rendered figure carries a register id (#1101 / R307)", () => {
  it("fails a register entry with no data-figure placement", () => {
    const problems = audit({
      entries: [entry({ id: "market.payees.count", label: "Distinct payees", unit: "count" })],
      sources: { "payees.tsx": "<span>{formatCount(market.totals.payees)}</span>" },
    });
    expect(problems).toEqual([expect.stringContaining('has no data-figure placement')]);
  });

  it("fails a data-figure whose id is not in the register", () => {
    const problems = audit({
      entries: [entry({ id: "market.payees.count", label: "Distinct payees", unit: "count" })],
      sources: {
        "payees.tsx": '<span data-figure="market.payees.count">{n}</span><span data-figure="market.payees.unknown">{m}</span>',
      },
    });
    expect(problems.some((problem: string) => problem.includes('"market.payees.unknown"') && problem.includes("not in the register"))).toBe(true);
  });
});

describe("a table column resolves to exactly one figure (#1101 / R311)", () => {
  it("fails a cell that overrides its column's figure", () => {
    const problems = audit({
      entries: [
        entry({ id: "board.income7d", label: "Income 7d", unit: "USD" }),
        entry({ id: "board.addresses7d", label: "Addresses 7d", unit: "count" }),
      ],
      sources: {
        "table.tsx": [
          "<table>",
          "<thead><tr><th data-figure=\"board.income7d\">Income</th><th data-figure=\"board.addresses7d\">Addresses</th></tr></thead>",
          "<tbody><tr data-row-key=\"a\"><td data-figure=\"board.addresses7d\">1</td><td>2</td></tr></tbody>",
          "</table>",
        ].join("\n"),
      },
    });
    expect(problems.some((problem: string) => problem.includes("cells resolve to more than one figure"))).toBe(true);
  });

  it("fails a column table whose rows omit data-row-key", () => {
    const problems = audit({
      entries: [entry({ id: "board.income7d", label: "Income 7d", unit: "USD" })],
      sources: {
        "table.tsx": "<table><thead><tr><th data-figure=\"board.income7d\">Income</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>",
      },
    });
    expect(problems.some((problem: string) => problem.includes("without data-row-key"))).toBe(true);
  });
});

describe("the register's scope is stated and enforced (#1917)", () => {
  it("derives 3 scanned pages + 10 components from a 110-page app", () => {
    const { record } = buildRegister();
    expect(record.scope.scannedPages).toHaveLength(3);
    expect(record.scope.components).toHaveLength(10);
    /* The app page count drifts as pages land on main; the statement must derive it, not type a snapshot. */
    expect(record.scope.appPages).toBeGreaterThan(3);
    expect(record.scope.statement).toContain("3 app pages");
    expect(record.scope.statement).toContain("10 components");
    expect(record.scope.pages).toHaveLength(4);
    expect(record.scope.statement).toContain("rendering 4 routes");
    expect(record.scope.statement).toContain(
      `${record.scope.appPages - 3} of the app's ${record.scope.appPages} pages are out of scope`,
    );
  });

  it("passes the real tree: every literal id is registered or declared", () => {
    const register = JSON.parse(readFileSync(REGISTER_FILE, "utf8"));
    expect(register.scope.outOfScope.map((item: { file: string }) => item.file)).toEqual(
      OUT_OF_SCOPE.map((item: { file: string }) => item.file),
    );
  });

  it("fails an undeclared data-figure id", () => {
    const problems = auditFigureScope({
      entries: [{ id: "fixture.known" }],
      scanned: ["page.tsx"],
      sources: { "page.tsx": '<span data-figure="fixture.known">1</span><span data-figure="x402stats">2</span>' },
    });
    expect(problems).toEqual([expect.stringContaining('data-figure "x402stats", which is not in the register and is not declared out of scope')]);
  });

  it("fails a declaration that no longer renders its id, and a registered id on an unscanned surface", () => {
    const problems = auditFigureScope({
      entries: [{ id: "observatory.income" }],
      outOfScope: [{ file: "before-payload/page.tsx", ids: ["x402stats"] }],
      scanned: ["lab/page.tsx"],
      sources: {
        "before-payload/page.tsx": '<article data-figure="observatory">1</article>',
        "other/page.tsx": '<span data-figure="observatory.income">2</span>',
      },
    });
    expect(problems).toEqual([
      'before-payload/page.tsx:1 renders data-figure "observatory", which is not in the register and is not declared out of scope',
      'other/page.tsx:1 renders registered figure "observatory.income" on a surface the register does not scan',
      'before-payload/page.tsx: declared out of scope with "x402stats", but it no longer renders it',
    ]);
  });

  it("exits 10 at the CLI on a fixture page with an unknown data-figure id", () => {
    const check = join(ROOT, "scripts/check-figure-labels.mjs");
    const fixture = join(ROOT, "scripts/fixtures/figure-labels/unknown-id");
    const result = spawnSync(process.execPath, [check, "--fixture", fixture], { encoding: "utf8" });
    expect(result.status).toBe(10);
    expect(result.stderr).toContain('data-figure "fixture.unknown", which is not in the register');
  });
});

describe("each figure's value is stored and --check compares it to its file (#1917)", () => {
  it("stores a value for every committed-file figure and names its file, field and hash", () => {
    const register = JSON.parse(readFileSync(REGISTER_FILE, "utf8"));
    const withFile = register.figures.filter((figure: { valueFrom: unknown }) => figure.valueFrom !== null);
    expect(withFile.length).toBeGreaterThan(0);
    for (const figure of withFile) {
      /* A stored value may legitimately be JSON null (a field that is present and null); valueFrom is the tell. */
      expect("value" in figure, `${figure.id}: valueFrom set but no value stored`).toBe(true);
      expect(figure.valueFrom.file).toMatch(/\.json$/);
      expect(figure.valueFrom.field).not.toBe("");
      expect(figure.valueFrom.sha256).toMatch(/^[0-9a-f]{64}$/);
      const digest = register.data.find((item: { file: string }) => item.file === figure.valueFrom.file);
      expect(digest?.sha256, `${figure.id}: value file is not in the register's data hashes`).toBe(figure.valueFrom.sha256);
    }
    const live = register.figures.filter((figure: { valueFrom: unknown }) => figure.valueFrom === null);
    for (const figure of live) expect(figure.value, `${figure.id}: a live figure stores nothing`).toBeNull();
  });

  it("audits every stored value against its file, and fails one that disagrees", () => {
    const register = JSON.parse(readFileSync(REGISTER_FILE, "utf8"));
    expect(auditValues(register.figures)).toEqual([]);
    const tampered = register.figures.map((figure: { id: string; value: unknown }) =>
      figure.id === "board.settledListings" ? { ...figure, value: 1 } : figure,
    );
    expect(auditValues(tampered)).toEqual([expect.stringContaining("board.settledListings: stored value 1 ≠")]);
  });

  it("fails a value with no valueFrom rather than passing it unchecked", () => {
    expect(auditValues([{ id: "fixture.live", value: null, valueFrom: null }])).toEqual([]);
    expect(auditValues([{ id: "fixture.orphan", value: 7 }])).toEqual([
      expect.stringContaining("fixture.orphan: a value with no valueFrom cannot be checked against a file"),
    ]);
  });
});

describe("the real tree passes", () => {
  it("re-derives the committed register from the pages' data files", () => {
    const committed = readFileSync(REGISTER_FILE, "utf8");
    expect(buildRegister().text).toBe(committed);
  });

  it("has no label with two definitions and no figure without a placement", () => {
    const register = JSON.parse(readFileSync(REGISTER_FILE, "utf8"));
    const sources: Record<string, string> = {};
    for (const file of register.scanned) sources[file] = readFileSync(join(ROOT, file), "utf8");
    const problems = auditFigureRegister({
      entries: register.figures,
      placements: Object.entries(sources).flatMap(([file, text]) => collectPlacements(file, text)),
      tables: Object.entries(sources).flatMap(([file, text]) => collectTables(file, text)),
      dynamic: Object.entries(sources).flatMap(([file, text]) => collectDynamicFigures(file, text)),
    });
    expect(problems).toEqual([]);
  });

  it("names the accepts and address concentration figures with different denominators and windows (#1100)", () => {
    const register = JSON.parse(readFileSync(REGISTER_FILE, "utf8"));
    type Figure = { id: string; label: string; population: string; window: string };
    const figures = register.figures as Figure[];
    const accepts = figures.find((figure) => figure.id === "board.acceptsConcentration");
    const addresses = figures.find((figure) => figure.id === "board.addressConcentration");
    expect(accepts?.label).toBe("Accepts concentration");
    expect(addresses?.label).toBe("Address concentration · 6 hours");
    expect(accepts?.population).toContain("accepts");
    expect(addresses?.population).toContain("transfers");
    expect(accepts?.window).not.toBe(addresses?.window);
    expect(figures.find((figure) => figure.id === "board.addresses7d")?.label).toBe("Addresses 7d");
    /* The bare label the board used to publish is gone; two denominators never share it. */
    expect(figures.some((figure) => figure.label.trim().toLowerCase() === "concentration")).toBe(false);
  });

  it("scans the components, not just the pages (R309)", () => {
    const scanned = SURFACES.flatMap((surface: { scanFiles: string[] }) => surface.scanFiles);
    expect(scanned).toEqual(
      expect.arrayContaining([
        "apps/console/src/components/MarketObservatoryPanel.tsx",
        "apps/console/src/components/MarketSupplyPanel.tsx",
        "apps/console/src/components/X402ShareFigure.tsx",
        "apps/console/src/components/board-site/MarketSections.tsx",
      ]),
    );
  });

  it("covers every page the register names with the register page's anchors", () => {
    const register = JSON.parse(readFileSync(REGISTER_FILE, "utf8"));
    const method = readFileSync(join(ROOT, "apps/console/src/app/method/page.tsx"), "utf8");
    for (const figure of register.figures) {
      expect(method).toContain('id={`figure-${entry.id}`}');
      expect(figure.page.startsWith("/")).toBe(true);
    }
    expect(register.figures.length).toBeGreaterThan(0);
  });
});

/**
 * The #690 guard's item 3b (extended here): every coverage figure on the market surfaces has a
 * `data-figure`, and every `data-figure` resolves to a register entry. The real `check-network-coverage.mjs`
 * currently stops earlier on a pre-existing missing input (`docs/research/r57-chain-coverage.md` left the
 * public tree in 7ee4d890), so this exercises the extension on a self-contained fixture.
 */
function coverageFixture() {
  const sourceSentence = "income is all USDC received by its payout address on Base, whatever the source";
  const definitions = {
    transfers7d: `${sourceSentence}; USDC transfers to payout addresses, source-reported, chain undocumented, not an x402 call count`,
    income7dUsd: sourceSentence,
  };
  const figureIds = [
    "observatory.providers",
    "observatory.withTransfer",
    "observatory.top10Share",
    "observatory.income",
    "observatory.reported",
    "observatory.organic",
    "x402share.count",
    "board.settlements7d",
    "board.income7d",
    "board.index7d",
  ];
  return {
    observatoryJson: JSON.stringify({ income7dUsd: { definitions } }),
    observatorySourceJson: `${JSON.stringify({ at: "2026-12-17", definitions, prices: {} })}\n`,
    x402Json: JSON.stringify({ asset: { network: "eip155:8453" } }),
    networkModel:
      "market-observatory.generated.json x402-share.generated.json " +
      "source-reported, chain undocumented Base only not derivable from this capture " +
      sourceSentence +
      " Ethereum eip155:5042 eip155:4663 Solana",
    lab: [
      "source-reported, chain undocumented",
      "Base only",
      "not derivable from this capture",
      "split",
      "COMMITTED_OBSERVATORY_COVERAGE.statement",
      ...["observatory.providers", "observatory.withTransfer", "observatory.top10Share", "observatory.income", "observatory.reported", "observatory.organic"].map(
        (id) => `data-network-coverage="${id}" data-figure="${id}"`,
      ),
      'CoverageLabel id="x402share"',
      'figureId="x402share.count"',
    ].join("\n"),
    board: [
      "COMMITTED_OBSERVATORY_COVERAGE.statement",
      "OBSERVATORY_INCOME_SOURCE_SENTENCE",
      "OBSERVATORY_UNREAD_CHAINS_LABEL",
      'data-network-coverage="board.settlements"',
      'data-network-coverage="board.income"',
      'data-network-coverage="board.index"',
      'data-figure="board.settlements7d"',
      'data-figure="board.income7d"',
      'data-figure="board.index7d"',
    ].join("\n"),
    chainSplit: "OBSERVATORY_TRANSFERS7D_NOTE",
    intel402: [
      'data-network-coverage="intel402.prices"',
      'data-network-coverage="intel402.origins"',
      'data-network-coverage="intel402.callers"',
      "Base only coverage unstated",
    ].join("\n"),
    research: "92,633.79 45,007.71 28,243.83 19,354.62",
    listings: "multi-chain",
    organic: "multi-chain",
    pricedIntel402Pages: [],
    figureRegister: JSON.stringify({ figures: figureIds.map((id) => ({ id })) }),
  };
}

describe("the network-coverage guard's item 3b reads the register (#1101)", () => {
  it("passes when every coverage figure has a data-figure and the register holds it", () => {
    expect(auditNetworkCoverage(coverageFixture())).toEqual([]);
  });

  it("fails when a registered coverage figure loses its data-figure", () => {
    const files = coverageFixture();
    files.lab = files.lab.replace(' data-figure="observatory.income"', "");
    const problems = auditNetworkCoverage(files);
    expect(problems.some((problem: string) => problem.includes("observatory.income") && problem.includes("no data-figure"))).toBe(true);
  });

  it("fails when a data-figure is not in the register", () => {
    const files = coverageFixture();
    files.board = files.board.replace('data-figure="board.index7d"', 'data-figure="board.unregistered"');
    const problems = auditNetworkCoverage(files);
    expect(problems.some((problem: string) => problem.includes("board.unregistered") && problem.includes("not in the figures register"))).toBe(true);
  });
});
