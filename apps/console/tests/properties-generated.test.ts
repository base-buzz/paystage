import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The page imports `server-only` through the properties query; the test needs neither a server nor a database.
vi.mock("server-only", () => ({}));

import { PropertiesTable } from "@/components/admin/PropertiesTable";
import rawArtefact from "@/lib/properties.generated.json";
import type { PropertyArtefact } from "@/lib/properties-query";

/**
 * #992 — `/properties` is the generated artefact, row for row.
 *
 * The guard this file adds is the one the row asked for: **a property whose success sentence disappears from the artefact must render
 * `missing` and name it**, not a blank cell and not a stand-in. The test re-derives the artefact from the committed fixture (so a
 * hand-edited sentence fails against the record it claims to quote), renders the table, and tampers with a clone to prove the
 * missing branch. Nothing here asserts a sentence typed into this file: the expected values come from the artefact.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../../..");
const FIXTURE = join(ROOT, "scripts/fixtures/properties-records.json");
const OUT = join(ROOT, "apps/console/src/lib/properties.generated.json");
const EMITTER = join(ROOT, "apps/console/scripts/emit-properties.mjs");

const requireFromTest = createRequire(import.meta.url);
const { deriveProperties } = requireFromTest("../../../scripts/lib/properties-sources.mjs") as {
  deriveProperties: (document: unknown) => PropertyArtefact;
};

const ARTEFACT = rawArtefact as unknown as PropertyArtefact;
const UNCONFIGURED = { state: "not_configured" } as const;

function render(properties: readonly PropertyArtefact["properties"][number][]): string {
  return renderToStaticMarkup(PropertiesTable({ properties, loop: UNCONFIGURED, costNote: "not measured yet" }));
}

describe("the generated properties artefact (#992)", () => {
  it("is exactly what re-deriving the committed fixture produces", () => {
    const fixture = JSON.parse(readFileSync(FIXTURE, "utf8"));
    expect(deriveProperties(fixture)).toEqual(ARTEFACT);
  });

  it("carries all seven properties in the plan's order", () => {
    expect(ARTEFACT.properties.map((property) => property.domain)).toEqual([
      "paystage.xyz",
      "402board.com",
      "vouchguard.app",
      "intel402.xyz",
      "the402pump.fun",
      "mint402.xyz",
      "sift402.com",
    ]);
    expect(ARTEFACT.counts.properties).toBe(7);
  });

  it("carries the four facts with a source on every one", () => {
    for (const property of ARTEFACT.properties) {
      for (const [name, fact] of Object.entries(property)) {
        if (!fact || typeof fact !== "object" || !("source" in fact)) continue;
        expect(fact.source, `${property.domain} ${name} has no source`).toMatch(/docs\/(plan|state)\//);
      }
    }
    // The state the plan names for the two properties that are not plainly live survives derivation.
    expect(ARTEFACT.properties.find((property) => property.domain === "intel402.xyz")?.state.value).toBe(
      "live-but-promise-broken",
    );
    expect(ARTEFACT.properties.find((property) => property.domain === "mint402.xyz")?.state.value).toBe(
      "registered-no-site",
    );
    // The review's revenue fact is read from its "true only for" sentence, not curated.
    expect(ARTEFACT.properties.filter((property) => property.revenue.value).map((property) => property.domain)).toEqual([
      "mint402.xyz",
    ]);
  });

  it("renders one row per property with the success sentence verbatim from the artefact", () => {
    const markup = render(ARTEFACT.properties);
    expect((markup.match(/data-property="/g) ?? []).length).toBe(7);
    for (const property of ARTEFACT.properties) {
      expect(markup).toContain(property.domain);
      expect(markup, `${property.domain} lost its sentence`).toContain(property.successSentence.value as string);
      // Each figure traces to a file: the cell prints the source the artefact carried.
      expect(markup).toContain(property.successSentence.source);
    }
  });

  it("says `missing` and names the fact when a success sentence disappears", () => {
    const tampered = structuredClone(ARTEFACT);
    const property = tampered.properties.find((candidate) => candidate.domain === "paystage.xyz");
    expect(property).toBeDefined();
    const sentence = property?.successSentence.value as string;
    if (property) {
      property.successSentence = {
        value: null as unknown as string,
        missing: true,
        name: "success sentence",
        source: `${property.recordFile} · success looks like (absent)`,
      };
    }

    const markup = render(tampered.properties);
    expect(markup).toContain('data-property-missing="success sentence"');
    expect(markup).toContain("<strong>missing</strong>");
    expect(markup).toContain("success sentence is not in the record");
    // The absent sentence must not survive anywhere in the markup for that property.
    expect(markup).not.toContain(sentence);
  });

  it("says `missing` and names first date for every property today", () => {
    const markup = render(ARTEFACT.properties);
    expect((markup.match(/data-property-missing="first date"/g) ?? []).length).toBe(7);
    expect(ARTEFACT.counts.missingFacts).toBe(7);
  });

  it("types no editorial fact into the page", () => {
    const page = readFileSync(join(ROOT, "apps/console/src/app/(admin)/properties/page.tsx"), "utf8");
    expect(page).toContain("properties.generated.json");
    for (const property of ARTEFACT.properties) {
      expect(page, `${property.domain}'s sentence is typed into the page`).not.toContain(
        property.successSentence.value as string,
      );
    }
  });
});

describe("the properties emitter and its --check", () => {
  it("passes --check against the committed artefact", () => {
    const result = spawnSync(process.execPath, [EMITTER, "--check"], { encoding: "utf8" });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("matches the record");
  });

  it("fails --check when a success sentence disappears from the artefact", () => {
    const scratch = mkdtempSync(join(tmpdir(), "properties-992-"));
    const artefact = JSON.parse(readFileSync(OUT, "utf8"));
    const paystage = artefact.properties.find((property: { domain: string }) => property.domain === "paystage.xyz");
    delete paystage.successSentence.value;
    const tamperedOut = join(scratch, "properties.generated.json");
    writeFileSync(tamperedOut, `${JSON.stringify(artefact, null, 2)}\n`);

    const result = spawnSync(process.execPath, [EMITTER, "--check", "--fixture", FIXTURE, "--out", tamperedOut], {
      encoding: "utf8",
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("does not match the record");
  });
});
