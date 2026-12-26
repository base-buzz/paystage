import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  RESOURCE_QUOTE_CAPTURE,
  RESOURCE_QUOTE_CLASSES,
  RESOURCE_QUOTE_ROUTES,
  classifyResourceQuote,
  descriptionModel,
  readResourceQuoteCapture,
  resourceQuoteClassDescription,
  resourceQuoteRoute,
  resourceQuoteRoutes,
  resourceQuoteSummary,
  type ResourceQuoteClass,
} from "@/lib/resource-quote";

interface FixtureCase {
  name: string;
  input: { calledUrl: string; resourceUrl?: string | null; description?: string | null };
  expect: {
    class: ResourceQuoteClass;
    flagged: boolean;
    same_host?: boolean | null;
    same_path?: boolean | null;
    same_scheme?: boolean | null;
    resource_host?: string | null;
    resource_path?: string | null;
    description_model?: string | null;
  };
}

const fixture = JSON.parse(
  readFileSync(join(__dirname, "fixtures/resource-quote/cases.json"), "utf8"),
) as { schema: string; cases: FixtureCase[] };

/**
 * #1653 — the 402board per-endpoint quote identity check.
 *
 * One classifier, seven classes. The fixture covers the four the row names (same, canonical-host,
 * path-diff and a v1-body quote with no resource.url) plus scheme, relative and identifier.
 */
describe("the per-endpoint quote identity classifier fixture", () => {
  it("covers every one of the seven classes", () => {
    const seen = new Set(fixture.cases.map((entry) => entry.expect.class));
    for (const cls of RESOURCE_QUOTE_CLASSES) expect(seen.has(cls), `fixture has no ${cls} case`).toBe(true);
  });

  it("covers the row's four named cases: same, canonical-host, path-diff and a v1-body quote", () => {
    for (const cls of ["same", "canonical-host", "path-diff", "no-resource-url"] as const) {
      expect(fixture.cases.some((entry) => entry.expect.class === cls), `fixture has no ${cls} case`).toBe(true);
    }
    const v1 = fixture.cases.find((entry) => entry.expect.class === "no-resource-url")!;
    expect(v1.input.resourceUrl).toBeNull();
  });

  for (const testCase of fixture.cases) {
    it(`classifies ${testCase.name}`, () => {
      const got = classifyResourceQuote(testCase.input);
      expect(got.class).toBe(testCase.expect.class);
      expect(got.flagged).toBe(testCase.expect.flagged);
      if (testCase.expect.same_host !== undefined) expect(got.same_host).toBe(testCase.expect.same_host);
      if (testCase.expect.same_path !== undefined) expect(got.same_path).toBe(testCase.expect.same_path);
      if (testCase.expect.same_scheme !== undefined) expect(got.same_scheme).toBe(testCase.expect.same_scheme);
      if (testCase.expect.resource_host !== undefined) expect(got.resource_host).toBe(testCase.expect.resource_host);
      if (testCase.expect.resource_path !== undefined) expect(got.resource_path).toBe(testCase.expect.resource_path);
      if (testCase.expect.description_model !== undefined) {
        expect(got.description_model).toBe(testCase.expect.description_model);
      }
    });
  }

  it("never turns a suffix or a generic sentence into a model", () => {
    expect(descriptionModel("Current AI model pricing lookup: input/output price per 1M tokens.")).toBeNull();
    expect(descriptionModel("Generate text embeddings for semantic search (up to 32 passages).")).toBeNull();
    expect(descriptionModel(null)).toBeNull();
    expect(descriptionModel("")).toBeNull();
  });

  it("describes every class in a sentence", () => {
    for (const cls of RESOURCE_QUOTE_CLASSES) expect(resourceQuoteClassDescription(cls).length).toBeGreaterThan(10);
  });
});

describe("the dated 559-envelope capture (#1653, R609)", () => {
  const summary = resourceQuoteSummary();

  it("validates and carries the R609 population", () => {
    expect(RESOURCE_QUOTE_CAPTURE.schema).toBe("402board-resource-quotes/v1");
    expect(RESOURCE_QUOTE_CAPTURE.row).toBe(1653);
    expect(RESOURCE_QUOTE_CAPTURE.measured_on).toBe("2026-12-18");
    expect(RESOURCE_QUOTE_CAPTURE.still_402).toBe(559);
    expect(RESOURCE_QUOTE_ROUTES).toHaveLength(559);
    expect(readResourceQuoteCapture()).toBe(RESOURCE_QUOTE_CAPTURE);
    expect(summary.total).toBe(559);
  });

  it("re-classifies every row from its URLs to the same class the capture recorded", () => {
    RESOURCE_QUOTE_ROUTES.forEach((route, index) => {
      expect(route.class, `${route.host} disagrees with the capture`).toBe(RESOURCE_QUOTE_CAPTURE.rows[index].class);
    });
  });

  it("reports the classes the row names: 10 path-diff, 2 relative-path, 57 canonical hosts, 7 scheme, 24 no-resource-url, 3 identifier", () => {
    expect(summary.classes["path-diff"]).toBe(10);
    expect(summary.classes.relative).toBe(3);
    expect(summary.classes["canonical-host"]).toBe(57);
    expect(summary.classes.scheme).toBe(7);
    expect(summary.classes["no-resource-url"]).toBe(24);
    expect(summary.classes.identifier).toBe(3);
    expect(summary.classes.same).toBe(455);
    expect(summary.flagged).toBe(13);
  });

  it("labels the 7 hergertsynthora subhosts as canonical mappings and flags the other path diffs", () => {
    expect(summary.canonical_mapping_hosts).toBe(7);
    const mappings = RESOURCE_QUOTE_CAPTURE.summary.canonical_mapping_hosts;
    for (const host of mappings) {
      const route = resourceQuoteRoute(host)!;
      expect(route.class).toBe("path-diff");
      expect(route.resource_host).toBe("api.hergertsynthora.com");
      const subhost = host.split(".")[0];
      expect(route.resource_path).toContain(subhost);
    }
    expect(RESOURCE_QUOTE_CAPTURE.summary.path_diff_other_hosts.sort()).toEqual(
      ["codex-autonomous-worker.rwdburley.chatgpt.site", "www.aidatatools.dev"].sort(),
    );
    expect(RESOURCE_QUOTE_CAPTURE.summary.placeholder_hosts).toEqual(["www.aurelianflo.com"]);
  });

  it("splits the relative rows into one same-path and two diff-path hosts", () => {
    expect(RESOURCE_QUOTE_CAPTURE.summary.relative_same_path_hosts).toEqual(["x402-data-tools.prd.arrays.org"]);
    expect(RESOURCE_QUOTE_CAPTURE.summary.relative_diff_path_hosts.sort()).toEqual(
      ["nexus-m2m-gateway.rakhmadaa.workers.dev", "xibzsthfrbomefnvbicb.supabase.co"].sort(),
    );
    for (const host of RESOURCE_QUOTE_CAPTURE.summary.relative_diff_path_hosts) {
      expect(resourceQuoteRoute(host)!.flagged).toBe(true);
    }
    expect(resourceQuoteRoute("x402-data-tools.prd.arrays.org")!.flagged).toBe(true);
  });

  it("records a canonical host as a note, never as a mismatch", () => {
    for (const route of resourceQuoteRoutes("canonical-host")) {
      expect(route.same_path).toBe(true);
      expect(route.same_host).toBe(false);
      expect(route.flagged).toBe(false);
    }
    expect(resourceQuoteRoutes("scheme").every((route) => route.same_path === true && route.flagged === false)).toBe(true);
  });

  it("keeps no-resource-url as cannot-be-checked, and names the v1-body majority", () => {
    expect(summary.no_resource_url_v1_body).toBe(20);
    const rows = resourceQuoteRoutes("no-resource-url");
    expect(rows).toHaveLength(24);
    expect(rows.every((route) => route.resource_url === null)).toBe(true);
    expect(rows.every((route) => route.class !== "path-diff")).toBe(true);
    expect(rows.filter((route) => !route.header)).toHaveLength(20);
  });

  it("records the identifier rows as service names with no path to compare", () => {
    const rows = resourceQuoteRoutes("identifier");
    expect(rows.map((route) => route.resource_url).sort()).toEqual(["bigquery", "embeddings", "generativelanguage"]);
    expect(rows.every((route) => !route.flagged && route.resource_path === null)).toBe(true);
  });

  it("keeps the 20/457 fleet model mismatch out of the census path", () => {
    expect(summary.classes).not.toHaveProperty("model-mismatch");
    expect(RESOURCE_QUOTE_CAPTURE.summary.description_model_mismatches_in_sample).toBe(0);
  });

  it("refuses a capture whose class counts disagree with its rows", () => {
    const broken = structuredClone(RESOURCE_QUOTE_CAPTURE);
    broken.classes.same = 0;
    expect(() => readResourceQuoteCapture(broken)).toThrow(/classes\.same/);
  });
});
