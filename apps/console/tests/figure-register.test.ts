import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/* The register rules run under Node in `scripts/`; the guards there are plain `.mjs` on purpose. */
// @ts-ignore -- untyped Node module shared with scripts/check-figure-labels.mjs
import { SURFACES } from "../../../scripts/lib/figure-definitions.mjs";
import {
  // @ts-ignore -- untyped Node modules shared with scripts/check-figure-labels.mjs
  auditFigureRegister,
  auditPopulationRendered,
  auditPopulationSpecificLabels,
  collectDynamicFigures,
  collectPlacements,
  collectPopulations,
  collectTables,
  // @ts-ignore -- untyped Node modules shared with scripts/check-figure-labels.mjs
} from "../../../scripts/lib/figure-labels.mjs";
// @ts-ignore -- the generator is also the idempotence oracle for the committed register
import { buildRegister } from "../../../scripts/gen-figure-register.mjs";
// @ts-ignore -- the CLI's own audit, so the fixture arm is the one CI runs
import { auditSources } from "../../../scripts/check-figure-labels.mjs";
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
        entry({ id: "market.payees.concentration", window: "7-day market join", page: "/market/payees" }),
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
        entry({ id: "board.wallets7d", label: "Wallets 7d", unit: "count" }),
      ],
      sources: {
        "table.tsx": [
          "<table>",
          "<thead><tr><th data-figure=\"board.income7d\">Income</th><th data-figure=\"board.wallets7d\">Wallets</th></tr></thead>",
          "<tbody><tr data-row-key=\"a\"><td data-figure=\"board.wallets7d\">1</td><td>2</td></tr></tbody>",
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

describe("a figure renders its population and a generic label names which one (#1871)", () => {
  const figures = (entries: unknown[]) => entries as ReturnType<typeof entry>[];

  it("passes three income figures whose labels name their populations and which render their tuples", () => {
    const entries = figures([
      entry({ id: "income.observatory", label: "Income 7d · observatory payout-address transfers", population: "USDC transfers to payout addresses, all networks", page: "/lab" }),
      entry({ id: "income.payees", label: "Payee income 7d · 7-day market join", population: "payee income in the 7-day market join", page: "/market/payees" }),
      entry({ id: "income.split", label: "Counted income 7d · top-50 by chain split", population: "counted income for the top-50 sellers", page: "/market/chain-split" }),
    ]);
    const sources = {
      "lab.tsx": '<span data-figure="income.observatory">$586,811</span>\n<FigurePopulation id="income.observatory" />',
      "payees.tsx": '<span data-figure="income.payees">$246,456</span>\n<FigurePopulation id="income.payees" />',
      "split.tsx": '<span data-figure="income.split">$198,436</span>\n<FigurePopulation id="income.split" />',
    };
    expect(auditPopulationSpecificLabels(entries)).toEqual([]);
    expect(
      auditPopulationRendered({
        entries,
        placements: Object.entries(sources).flatMap(([file, text]) => collectPlacements(file, text)),
        populations: Object.entries(sources).flatMap(([file, text]) => collectPopulations(file, text)),
      }),
    ).toEqual([]);
  });

  it("fails three 'Income 7d' labels on different pages", () => {
    const problems = auditPopulationSpecificLabels(
      figures([
        entry({ id: "income.observatory", label: "Income 7d", page: "/lab" }),
        entry({ id: "income.payees", label: "Income 7d", page: "/market/payees" }),
        entry({ id: "income.split", label: "Income 7d", page: "/market/chain-split" }),
      ]),
    );
    expect(problems.filter((problem: string) => problem.includes('label "Income 7d"'))).toHaveLength(3);
    expect(problems[0]).toContain("must name its population");
  });

  it("fails a rendered figure with no population string beside it", () => {
    const entries = figures([entry({ id: "income.observatory", label: "Income 7d · observatory payout-address transfers" })]);
    const sources = { "lab.tsx": '<span data-figure="income.observatory">$586,811</span>' };
    const problems = auditPopulationRendered({
      entries,
      placements: Object.entries(sources).flatMap(([file, text]) => collectPlacements(file, text)),
      populations: Object.entries(sources).flatMap(([file, text]) => collectPopulations(file, text)),
    });
    expect(problems).toEqual([expect.stringContaining("without its population string")]);
  });

  it("fails a population rendered for an id that is not in the register", () => {
    const entries = figures([entry({ id: "income.observatory" })]);
    const sources = {
      "lab.tsx": '<span data-figure="income.observatory">{n}</span>\n<FigurePopulation id="income.observatory" />\n<FigurePopulation id="income.ghost" />',
    };
    const problems = auditPopulationRendered({
      entries,
      placements: Object.entries(sources).flatMap(([file, text]) => collectPlacements(file, text)),
      populations: Object.entries(sources).flatMap(([file, text]) => collectPopulations(file, text)),
    });
    expect(problems).toEqual([expect.stringContaining('"income.ghost", which is not in the register')]);
  });

  it("the two-income fixture renders distinct labels and the generic fixture fails (exit 0 vs 10)", () => {
    const fixture = (name: string) => {
      const register = JSON.parse(readFileSync(join(ROOT, "scripts/fixtures/figure-labels", name, "register.json"), "utf8"));
      const sources = JSON.parse(readFileSync(join(ROOT, "scripts/fixtures/figure-labels", name, "sources.json"), "utf8"));
      return auditSources({ register, sources });
    };
    expect(fixture("income-specific")).toEqual([]);
    expect(fixture("income-generic").filter((problem: string) => problem.includes("must name its population"))).toHaveLength(3);
    expect(fixture("missing-population")).toEqual([expect.stringContaining("without its population string")]);
  });

  it("every figure in the committed register renders its population on its surface", () => {
    const register = JSON.parse(readFileSync(REGISTER_FILE, "utf8"));
    const sources: Record<string, string> = {};
    for (const file of register.scanned) sources[file] = readFileSync(join(ROOT, file), "utf8");
    const problems = auditPopulationRendered({
      entries: register.figures,
      placements: Object.entries(sources).flatMap(([file, text]) => collectPlacements(file, text)),
      populations: Object.entries(sources).flatMap(([file, text]) => collectPopulations(file, text)),
    });
    expect(problems).toEqual([]);
  });
});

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
