import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

// The import script is plain ESM outside the app tree; no types are needed to test its parser.
import { parseSeeds } from "../../../scripts/import-seeds.mjs";

const FIXTURE = new URL("./fixtures/research-seeds-two.md", import.meta.url);

describe("parseSeeds", () => {
  it("parses the two-seed fixture without inventing or rewriting anything", () => {
    const { seeds, errors } = parseSeeds(readFileSync(FIXTURE, "utf8"));

    expect(errors).toEqual([]);
    expect(seeds).toHaveLength(2);
    expect(seeds[0]).toMatchObject({
      id: "D1",
      lever: "D",
      question: "What do agents actually ask for that nobody sells?",
      settled_by: "the demand log clustered by category",
      feeds: "#665/#666",
      status: "open",
      produced_rows: [],
      source: "import:docs/research-seeds.md",
    });
    expect(seeds[1]).toMatchObject({ id: "D2", lever: "D", feeds: "#676" });
    // the markdown emphasis survives: the parser is not a copy editor
    expect(seeds[1].question).toContain("**access barrier**");
  });

  it("reports a seed with no settled_by rather than filling one in", () => {
    const markdown = [
      "## R — reach",
      "",
      "| # | seed | settled by | feeds |",
      "|---|---|---|---|",
      "| R-1 | Which directories index sellers? | fetch each directory | #651 |",
      "| R-2 | Does a weekly post beat a feature announcement? |  | #653 |",
    ].join("\n");

    const { seeds, errors } = parseSeeds(markdown);

    expect(seeds.map((seed) => seed.id)).toEqual(["R-1"]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ id: "R-2", line: 6 });
    expect(errors[0].reason).toContain("no settled_by");
  });

  it("reports a duplicate id and keeps the first row", () => {
    const markdown = [
      "## T — trust",
      "",
      "| # | seed | settled by | feeds |",
      "|---|---|---|---|",
      "| T1 | First version? | a | #1 |",
      "| T1 | Second version? | b | #2 |",
    ].join("\n");

    const { seeds, errors } = parseSeeds(markdown);

    expect(seeds).toHaveLength(1);
    expect(seeds[0].question).toBe("First version?");
    expect(errors[0].reason).toContain("duplicate id");
  });

  it("reports a row whose id disagrees with its section", () => {
    const markdown = [
      "## D — demand",
      "",
      "| # | seed | settled by | feeds |",
      "|---|---|---|---|",
      "| R-1 | Wrong section? | a | #1 |",
    ].join("\n");

    const { seeds, errors } = parseSeeds(markdown);

    expect(seeds).toHaveLength(0);
    expect(errors[0].reason).toContain("section D");
  });
});
