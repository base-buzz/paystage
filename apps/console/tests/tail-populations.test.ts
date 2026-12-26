import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { TailPopulationsPanel } from "@/components/TailPopulationsPanel";
import PriceIndexPage from "@/app/price-index/page";
import {
  OBSERVATORY_FIELDS,
  OBSERVATORY,
  SWEEP,
  TAIL_POPULATIONS,
  fieldProvenanceProblems,
  populationProvenanceProblems,
  probeVsSweepSentence,
} from "@/lib/tail-populations";

/**
 * #919 — the three tail populations, dated fields, and the probe-vs-sweep disagreement.
 *
 * The row exists because one "unmeasured tail" hid three facts and two observatory captures were
 * read as one series. The assertions below fail when a population label disappears, when a count is
 * published without its observation date or artefact, or when a field row loses its provenance.
 */

const markup = renderToStaticMarkup(createElement(TailPopulationsPanel));
const pageMarkup = renderToStaticMarkup(createElement(PriceIndexPage));

function populationTags(html: string): string[] {
  return [...html.matchAll(/<article[^>]*data-population="[^"]*"[^>]*>/g)].map((match) => match[0]);
}

function fieldTags(html: string): string[] {
  return [...html.matchAll(/<tr[^>]*data-field="[^"]*"[^>]*>/g)].map((match) => match[0]);
}

function attribute(tag: string, name: string): string | null {
  const match = new RegExp(`${name}="([^"]*)"`).exec(tag);
  return match?.[1] ?? null;
}

function textOf(html: string): string {
  return html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

describe("#919 the tail is published as three named populations", () => {
  it("names all three populations, in the data and in the rendered coverage block", () => {
    expect(TAIL_POPULATIONS.map((population) => population.label)).toEqual([
      "priced and never called",
      "not live",
      "never checked",
    ]);
    for (const label of ["priced and never called", "not live", "never checked"]) {
      expect(markup).toContain(label);
    }
    expect(populationTags(markup)).toHaveLength(3);
  });

  it("publishes the measured population with its count, date and artefact", () => {
    const card = populationTags(markup).find((tag) => attribute(tag, "data-population") === "never-checked");
    expect(card).toBeDefined();
    expect(attribute(card ?? "", "data-population-value")).toBe("350 of 5,073");
    expect(attribute(card ?? "", "data-observed-on")).toBe("2026-12-04");
    expect(attribute(card ?? "", "data-source")).toContain("provider-resources.generated.json");
    const body = markup.slice(markup.indexOf(card ?? ""), markup.indexOf("</article>", markup.indexOf(card ?? "")));
    expect(textOf(body)).toContain("Observed 2026-12-04");
    expect(textOf(body)).toContain("Source: provider-resources.generated.json");
  });

  it("says not measured for the two unsupported populations, with what measurement is missing", () => {
    for (const id of ["priced-never-called", "not-live"]) {
      const card = populationTags(markup).find((tag) => attribute(tag, "data-population") === id);
      expect(card).toBeDefined();
      expect(attribute(card ?? "", "data-population-value")).toBe("not measured");
      expect(attribute(card ?? "", "data-observed-on")).toBe("not measured");
      const start = markup.indexOf(card ?? "");
      const body = markup.slice(start, markup.indexOf("</article>", start));
      expect(textOf(body).toLowerCase()).toContain("not measured");
      expect(textOf(body).toLowerCase()).toContain("needs ");
    }
    // The two unmeasured counts must not be invented from the R154 figures or any other capture.
    const firstTwo = markup.slice(0, markup.indexOf('data-population="never-checked"'));
    expect(firstTwo).not.toMatch(/\b681\b/);
    expect(firstTwo).not.toMatch(/\b490\b/);
  });

  it("fails its own contract when a count loses its date or source, or a label disappears", () => {
    expect(populationProvenanceProblems(TAIL_POPULATIONS)).toEqual([]);
    expect(
      populationProvenanceProblems([
        { ...TAIL_POPULATIONS[2], observedOn: null },
        { ...TAIL_POPULATIONS[2], id: "never-checked", source: null },
        { ...TAIL_POPULATIONS[0], label: "" },
      ]),
    ).not.toEqual([]);
  });
});

describe("#919 every observatory-derived field carries its observation date", () => {
  it("renders every field with a date and an artefact on the same row", () => {
    const tags = fieldTags(markup);
    expect(tags).toHaveLength(OBSERVATORY_FIELDS.length);
    for (const tag of tags) {
      expect(attribute(tag, "data-observed-on"), tag).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(attribute(tag, "data-source"), tag).toBeTruthy();
    }
    expect(fieldProvenanceProblems(OBSERVATORY_FIELDS)).toEqual([]);
    expect(
      fieldProvenanceProblems([{ ...OBSERVATORY_FIELDS[0], observedOn: "" }]),
    ).not.toEqual([]);
  });

  it("dates each capture separately instead of presenting one series", () => {
    expect(OBSERVATORY.providers).toBe(5113);
    expect(OBSERVATORY.capturedOn).toBe("2026-12-06");
    expect(SWEEP.providersInSource).toBe(5073);
    expect(SWEEP.capturedOn).toBe("2026-12-01");
    expect(SWEEP.detailReadOn).toBe("2026-12-04");
    expect(SWEEP.unresolved).toBe(350);
    expect(markup).toContain("2026-12-06");
    expect(markup).toContain("2026-12-01");
    expect(markup).toContain("2026-12-04");
  });

  it("carries the coverage block into the page that publishes coverage", () => {
    expect(pageMarkup).toContain("data-tail-populations");
    expect(pageMarkup).toContain('data-population="never-checked"');
  });
});

describe("#919 the probe-vs-sweep agreement is stated as evidence", () => {
  it("names both figures, both dates, and denies they are one series", () => {
    const sentence = probeVsSweepSentence();
    expect(sentence).toContain("5,113");
    expect(sentence).toContain("5,073");
    expect(sentence).toContain("350");
    expect(sentence).toContain("2026-12-06");
    expect(sentence).toContain("2026-12-01");
    expect(sentence).toContain("2026-12-04");
    expect(sentence).toContain("different captures on different dates");
    expect(sentence).toContain("not a drift within one series");
    const paragraph = /<p[^>]*data-probe-vs-sweep[^>]*>([\s\S]*?)<\/p>/.exec(markup);
    expect(paragraph).not.toBeNull();
    const rendered = textOf(paragraph?.[1] ?? "");
    expect(rendered).toContain("5,113 hostnames (providers)");
    expect(rendered).toContain("5,073");
    expect(rendered).toContain("350");
    expect(rendered).toContain("not a drift within one series");
  });
});
