/**
 * #1063: the state-of-x402 page's registry figures are a checked manifest, not literals.
 *
 * The two failures the check exists for:
 *
 *   1. a percentage printed beside its own inputs that does not agree with them must exit 1;
 *   2. when the census changes, the generated copy the page renders must follow it — including the version tile
 *      when the new census carries versions.
 *
 * The page is imported twice: once with the committed manifest, once with a fixture mocked into the same import.
 * That proves the numbers on the page are the generated record's, not a second copy.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const PAGE_DIR = join(ROOT, "apps/console/src/app/state-of-x402");
const GENERATED = join(ROOT, "apps/console/src/lib/registry-census.generated.json");
const ORIGINS = join(ROOT, "apps/console/src/lib/origin-categories.generated.json");
const GENERATOR = join(ROOT, "scripts/gen-registry-census.mjs");
const CHECKER = join(ROOT, "scripts/check-issue-figures.mjs");

const run = (script: string, args: string[]) =>
  spawnSync(process.execPath, [script, ...args], { cwd: ROOT, encoding: "utf8" });

const withTemp = (fn: (dir: string) => void) => {
  const dir = mkdtempSync(join(tmpdir(), "state-of-x402-"));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

/** A raw census whose totals agree with its rows, so the generator has to derive the counts itself. */
const census = (
  rows: Array<{ name: string; version: string | null; remote: string | null; description: string; network: string }>,
  totals: { servers?: number; remote?: number; networks?: number; operators?: number },
  measuredAt: string,
) =>
  `${JSON.stringify(
    {
      measured_at: measuredAt,
      source: "https://fixture.example/discovery/resources",
      totals: { ...totals, servers: totals.servers ?? rows.length },
      servers: rows,
    },
    null,
    2,
  )}\n`;

const fourRows = () => {
  const rows = [
    { name: "https://a.example/x", version: null, remote: "https://a.example/x", description: "preflight guard", network: "eip155:8453" },
    { name: "https://b.example/x", version: null, remote: "https://b.example/x", description: "a tool", network: "eip155:8453" },
    { name: "https://c.example/x", version: null, remote: "https://c.example/x", description: "a tool", network: "eip155:8453" },
    { name: "https://d.example/x", version: null, remote: null, description: "a tool", network: "eip155:8453" },
  ];
  return census(rows, { remote: 3, networks: 1, operators: 3 }, "2026-12-01");
};

const changedCensus = () => {
  const rows = Array.from({ length: 10 }, (_, index) => ({
    name: `https://s${index}.example/x`,
    version: index < 6 ? "2.0.0" : index < 8 ? "1.0.0" : null,
    remote: index < 4 ? `https://s${index}.example/x` : null,
    description: index < 3 ? "preflight for agents" : "a tool",
    network: index % 2 === 0 ? "eip155:8453" : "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
  }));
  // Ten rows, eight the census counts as servers: the arithmetic field has to carry the two duplicates.
  return census(rows, { servers: 8, remote: 4, networks: 2, operators: 4 }, "2026-12-20");
};

afterEach(() => {
  vi.doUnmock("@/lib/registry-census.generated.json");
  vi.resetModules();
});

describe("the committed crawl", () => {
  it("renders the generated census and computes the remote share from remote / servers", async () => {
    const record = JSON.parse(readFileSync(GENERATED, "utf8"));
    const share = `${((record.registry.remote / record.registry.servers) * 100).toFixed(1)}%`;
    expect(record.registry.remoteSharePercent).toBe(share);

    vi.resetModules();
    const page = await import("./page");
    expect(page.metadata.description).toContain(`${record.registry.servers.toLocaleString("en-US")} x402 servers`);
    expect(page.metadata.description).toContain(share);
    expect(page.metadata.description).toContain(`${record.registry.safetyVocabulary.toLocaleString("en-US")} already using safety vocabulary`);
    expect(page.metadata.description).not.toContain("69%");

    const html = renderToStaticMarkup(page.default());
    expect(html).toContain(share);
    expect(html).toContain(record.registry.servers.toLocaleString("en-US"));
    expect(html).toContain(record.registry.remote.toLocaleString("en-US"));
    expect(html).toContain(record.registry.safetyVocabulary.toLocaleString("en-US"));
    expect(html).toContain("servers by version");
    expect(html).toContain("records no version");
    expect(html).not.toContain("69.3%");
  });

  it("has a manifest in step with the census and every printed figure agreeing with its inputs", () => {
    const generated = run(GENERATOR, ["--check"]);
    expect(generated.status, generated.stdout + generated.stderr).toBe(0);
    const checked = run(CHECKER, []);
    expect(checked.status, checked.stdout + checked.stderr).toBe(0);
  });
});

describe("fixtures", () => {
  it("fails when a percentage disagrees with its stated numerator and denominator", () => {
    withTemp((dir) => {
      const sourcePath = join(dir, "census.json");
      const generatedPath = join(dir, "registry-census.generated.json");
      writeFileSync(sourcePath, fourRows());

      const generated = run(GENERATOR, ["--census", sourcePath, "--out", generatedPath]);
      expect(generated.status, generated.stdout + generated.stderr).toBe(0);

      const record = JSON.parse(readFileSync(generatedPath, "utf8"));
      expect(record.registry.remoteSharePercent).toBe("75.0%");
      // The exact defect the row names: the inputs are still 3/4, but the printed copy says 80.0%.
      record.registry.remoteSharePercent = "80.0%";
      record.copy.percentages[0].text = "80.0%";
      record.copy.stats[1].note = record.copy.stats[1].note.replace("75.0%", "80.0%");
      writeFileSync(generatedPath, JSON.stringify(record, null, 2) + "\n");

      const checked = run(CHECKER, ["--generated", generatedPath, "--origins", ORIGINS, "--page-dir", PAGE_DIR]);
      expect(checked.status, checked.stdout + checked.stderr).toBe(1);
      expect(checked.stderr).toMatch(/remoteSharePercent|disagree/);
      expect(checked.stderr).toContain("80.0%");
    });
  });

  it("fails on a typed percentage in the page copy", () => {
    withTemp((dir) => {
      writeFileSync(join(dir, "page.tsx"), 'export const bad = "70%";\n');
      const checked = run(CHECKER, ["--generated", GENERATED, "--origins", ORIGINS, "--page-dir", dir]);
      expect(checked.status, checked.stdout + checked.stderr).toBe(1);
      expect(checked.stderr).toMatch(/typed percentage/);
    });
  });

  it("refuses a census whose server total exceeds its rows", () => {
    withTemp((dir) => {
      const sourcePath = join(dir, "census.json");
      writeFileSync(sourcePath, census(
        [{ name: "https://a.example/x", version: null, remote: null, description: "a tool", network: "eip155:8453" }],
        { servers: 2, remote: 0, networks: 1, operators: 0 },
        "2026-12-01",
      ));
      const generated = run(GENERATOR, ["--census", sourcePath, "--out", join(dir, "out.json")]);
      expect(generated.status).toBe(1);
      expect(generated.stderr).toMatch(/claims 2 servers but has only 1 rows/);
    });
  });

  it("follows a changed census into the generated page, including its version counts", async () => {
    const dir = mkdtempSync(join(tmpdir(), "state-of-x402-"));
    try {
      const sourcePath = join(dir, "census.json");
      const generatedPath = join(dir, "registry-census.generated.json");
      writeFileSync(sourcePath, changedCensus());
      const generated = run(GENERATOR, ["--census", sourcePath, "--out", generatedPath]);
      expect(generated.status, generated.stdout + generated.stderr).toBe(0);

      const record = JSON.parse(readFileSync(generatedPath, "utf8"));
      expect(record.source.measuredDate).toBe("2026-12-20");
      expect(record.registry.rows).toBe(10);
      expect(record.registry.duplicates).toBe(2);
      expect(record.registry.servers).toBe(8);
      expect(record.registry.remote).toBe(4);
      expect(record.registry.remoteSharePercent).toBe("50.0%");
      expect(record.registry.versionCounts).toEqual({ "2.0.0": 6, "1.0.0": 2 });
      expect(record.registry.unversioned).toBe(2);
      expect(record.copy.stats.map((stat: { value: string }) => stat.value)).toEqual(["8", "4", "3", "6"]);

      vi.resetModules();
      vi.doMock("@/lib/registry-census.generated.json", () => ({ default: record }));
      const page = await import("./page");
      expect(page.metadata.description).toContain("8 x402 servers");
      expect(page.metadata.description).toContain("50.0%");
      expect(page.metadata.description).toContain("3 already using safety vocabulary");
      const html = renderToStaticMarkup(page.default());
      expect(html).toContain("50.0%");
      expect(html).toContain("2 duplicates not counted as servers");
      expect(html).toContain("servers on 2.0.0");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
