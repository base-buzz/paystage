import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  CATALOG_ALIAS_SURFACE,
  MODEL_ALIAS_MAPS,
  MODEL_QUOTE_CLASSES,
  MODEL_QUOTE_IDENTITY_ROUTES,
  MODEL_QUOTE_IDENTITY_SNAPSHOT,
  catalogAliasHostShapes,
  catalogAliasHosts,
  catalogMapShapes,
  catalogPathDiffRows,
  classifyModelQuoteIdentity,
  declaredAliasFor,
  declaredMapShapes,
  extractDeclaredModelMap,
  extractQuotedModel,
  modelQuoteIdentityRoute,
  modelQuoteIdentityRows,
  modelQuoteIdentitySummary,
  normalizeModelQuotePath,
  resolveCalledId,
  sameModelFamily,
  type ModelQuoteClass,
} from "@/lib/model-quote-identity";

interface FixtureCase {
  name: string;
  input: {
    calledId: string;
    declaredAlias?: string | null;
    declaredTargets?: string[] | null;
    catalog?: unknown;
    quoteDescription?: string | null;
    quotedModel?: string | null;
    calledUrl?: string | null;
    resourceUrl?: string | null;
  };
  expect: {
    class: ModelQuoteClass;
    declared_alias: string | null;
    quoted_model: string | null;
    same_family: boolean;
    flagged: boolean;
    wrong_model: boolean;
    path_matches?: boolean | null;
    upto_normalized?: boolean;
    path_form?: string;
    path_class?: string;
    resolved_model?: string | null;
    declared_targets?: string[];
  };
}

interface CatalogCase {
  name: string;
  host: string;
  shape: string;
  payload: unknown;
  expect_map: Record<string, string[]>;
  expect_shapes: string[];
}

const fixture = JSON.parse(
  readFileSync(join(__dirname, "fixtures/model-quote-identity/cases.json"), "utf8"),
) as { schema: string; catalogs: CatalogCase[]; cases: FixtureCase[] };

/**
 * #1699 — the 402board per-model quote-identity reader.
 *
 * Five labels: match / alias / variant-diff / generic / different-family. Aliases resolve only
 * from a seller-published map (Taifoon catalog `reference_model`; Telnyx route→model map).
 * The fleet's 20 are same-family variant differences (`variant-diff`, never "wrong model"),
 * Taifoon's 12 slug aliases and Telnyx's 16 alias route names resolve to `alias`, modelprices'
 * 4 and Telnyx's 4 model-less descriptions are `generic`, and the `/upto` path is normalised.
 */
describe("the per-model quote identity classifier fixture", () => {
  it("covers every one of the five classes", () => {
    const seen = new Set(fixture.cases.map((entry) => entry.expect.class));
    for (const cls of MODEL_QUOTE_CLASSES) expect(seen.has(cls), `fixture has no ${cls} case`).toBe(true);
  });

  it("covers a same-family suffix case and a /upto path case", () => {
    expect(
      fixture.cases.some(
        (entry) => entry.expect.class === "variant-diff" && entry.expect.same_family === true && entry.expect.wrong_model === false,
      ),
    ).toBe(true);
    expect(fixture.cases.some((entry) => entry.expect.upto_normalized === true && entry.expect.path_form === "upto")).toBe(true);
  });

  for (const testCase of fixture.cases) {
    it(`classifies ${testCase.name}`, () => {
      const got = classifyModelQuoteIdentity(testCase.input);
      expect(got.class).toBe(testCase.expect.class);
      expect(got.called_id).toBe(testCase.input.calledId);
      expect(got.declared_alias).toBe(testCase.expect.declared_alias);
      expect(got.quoted_model).toBe(testCase.expect.quoted_model);
      expect(got.same_family).toBe(testCase.expect.same_family);
      expect(got.flagged).toBe(testCase.expect.flagged);
      expect(got.wrong_model).toBe(testCase.expect.wrong_model);
      if (testCase.expect.path_matches !== undefined) expect(got.path_matches).toBe(testCase.expect.path_matches);
      if (testCase.expect.upto_normalized !== undefined) expect(got.upto_normalized).toBe(testCase.expect.upto_normalized);
      if (testCase.expect.path_form !== undefined) expect(got.path_form).toBe(testCase.expect.path_form);
      if (testCase.expect.path_class !== undefined) expect(got.path_class).toBe(testCase.expect.path_class);
      if (testCase.expect.resolved_model !== undefined) expect(got.resolved_model).toBe(testCase.expect.resolved_model);
      if (testCase.expect.declared_targets !== undefined) expect(got.declared_targets).toEqual(testCase.expect.declared_targets);
    });
  }

  it("normalises the /upto path suffix before comparing called and quote paths", () => {
    expect(normalizeModelQuotePath("https://x402.telnyx.com/v1/chat/completions/_t/kimi-k3.1-pro/upto")).toBe(
      "/v1/chat/completions/_t/kimi-k3.1-pro",
    );
    expect(normalizeModelQuotePath("/v1/chat/completions/_t/kimi-k3.1-pro/")).toBe(
      "/v1/chat/completions/_t/kimi-k3.1-pro",
    );
  });

  it("does not turn a suffix strip into an alias when no seller map declares one", () => {
    const got = classifyModelQuoteIdentity({
      calledId: "openai/gpt-4.1-nano",
      declaredAlias: null,
      quoteDescription: "LLM inference — openai/gpt-4.1:batch via OpenRouter. $0.037/call.",
    });
    expect(got.class).toBe("variant-diff");
    expect(got.declared_alias).toBeNull();
  });
});

describe("the dated per-model quote identity snapshot (#1699)", () => {
  const summary = modelQuoteIdentitySummary();
  const fleet = modelQuoteIdentityRows("fleet");
  const taifoon = modelQuoteIdentityRows("taifoon");
  const telnyx = modelQuoteIdentityRows("telnyx");
  const modelprices = modelQuoteIdentityRows("modelprices");

  it("carries called_id, declared_alias and one of the five classes on every per-model route", () => {
    expect(MODEL_QUOTE_IDENTITY_ROUTES.length).toBe(617 + MODEL_QUOTE_IDENTITY_SNAPSHOT.routes.length);
    for (const route of MODEL_QUOTE_IDENTITY_ROUTES) {
      expect(typeof route.called_id).toBe("string");
      expect(route.called_id.length).toBeGreaterThan(0);
      expect(route.declared_alias === null || typeof route.declared_alias === "string").toBe(true);
      expect(MODEL_QUOTE_CLASSES).toContain(route.class);
      expect(typeof route.upto_normalized).toBe("boolean");
    }
    expect(MODEL_QUOTE_IDENTITY_SNAPSHOT.measured_on).toBe("2026-12-19");
    expect(MODEL_QUOTE_IDENTITY_SNAPSHOT.row).toBe(1699);
  });

  it("calls the fleet's 20 same-family suffix differences variant-diff, not wrong-model", () => {
    expect(fleet).toHaveLength(617);
    expect(fleet.filter((route) => route.class === "match")).toHaveLength(597);
    expect(summary.sellers.fleet.classes["variant-diff"]).toBe(20);
    expect(summary.sellers.fleet.classes["different-family"]).toBe(0);
    const variant = fleet.filter((route) => route.class === "variant-diff");
    expect(variant).toHaveLength(20);
    for (const route of variant) {
      expect(route.declared_alias).toBeNull();
      expect(route.same_family).toBe(true);
      expect(route.flagged).toBe(true);
      expect(route.wrong_model).toBe(false);
    }
    const nano = modelQuoteIdentityRoute("fleet", "openai/gpt-4.1-nano");
    expect(nano?.class).toBe("variant-diff");
    expect(nano?.quoted_model).toBe("openai/gpt-4.1:batch");
    const tee = modelQuoteIdentityRoute("fleet", "deepseek/deepseek-v4.1-flash-1214:tee");
    expect(tee?.class).toBe("variant-diff");
    expect(tee?.quoted_model).toBe("deepseek/deepseek-v4.1-flash-1214:batch");
  });

  it("resolves Taifoon's 12 slug aliases from the catalog reference_model", () => {
    const aliasEntries = MODEL_ALIAS_MAPS.taifoon.entries;
    const aliasIds = aliasEntries.filter((entry) => entry.status === 402).map((entry) => entry.id!);
    expect(aliasIds).toHaveLength(12);
    for (const id of aliasIds) {
      const declared = declaredAliasFor("taifoon", id);
      expect(declared).toBe(aliasEntries.find((entry) => entry.id === id)?.reference_model);
      const route = modelQuoteIdentityRoute("taifoon", id)!;
      expect(route.declared_alias).toBe(declared);
      expect(route.declared_alias_source).toBe("reference_model");
      expect(route.class).toBe("alias");
      expect(route.wrong_model).toBe(false);
    }
    expect(summary.sellers.taifoon.alias_names).toBe(12);
    const inferenceAliasRoutes = taifoon.filter(
      (route) => route.host === "inference.taifoon.dev" && route.declared_alias !== null,
    );
    expect(inferenceAliasRoutes).toHaveLength(12);
    expect(inferenceAliasRoutes.every((route) => route.class === "alias")).toBe(true);
  });

  it("resolves Telnyx's 16 alias route names from the documented route→model map; 4 operations are generic", () => {
    expect(MODEL_ALIAS_MAPS.telnyx.entries).toHaveLength(16);
    expect(summary.sellers.telnyx.alias_names).toBe(16);
    expect(telnyx).toHaveLength(32);
    expect(summary.sellers.telnyx.classes.alias).toBe(28);
    expect(summary.sellers.telnyx.classes.generic).toBe(4);
    expect(summary.sellers.telnyx.classes["different-family"]).toBe(0);
    expect(telnyx.every((route) => route.declared_alias_source === "route-model-map")).toBe(true);
    const mid = modelQuoteIdentityRoute("telnyx", "mid")!;
    expect(mid.declared_alias).toBe("moonshotai/Kimi-K2.6");
    expect(mid.class).toBe("alias");
    const mini = modelQuoteIdentityRoute("telnyx", "mini")!;
    expect(mini.declared_alias).toBe("MiniMaxAI/MiniMax-M2.7");
    expect(mini.class).toBe("alias");
    const generic = telnyx.filter((route) => route.class === "generic");
    expect(generic.map((route) => route.called_id).sort()).toEqual([
      "kimi-k3.1-pro-thinking",
      "kimi-k3.1-pro-thinking",
      "kimi-long",
      "kimi-long",
    ]);
  });

  it("classes modelprices' 4 generic routes as generic and leaves no different-family in this snapshot", () => {
    expect(modelprices).toHaveLength(4);
    expect(modelprices.every((route) => route.class === "generic")).toBe(true);
    expect(modelprices.every((route) => route.declared_alias === null)).toBe(true);
    expect(modelQuoteIdentityRows("taifoon").filter((route) => route.host === "inference.taifoon.dev" && route.called_id === "dolphin-mistral-24b-venice-edition")).toHaveLength(1);
    expect(modelQuoteIdentityRoute("taifoon", "dolphin-mistral-24b-venice-edition")?.class).toBe("generic");
    expect(modelQuoteIdentityRoute("taifoon", "deepseek-v3.1-base")?.class).toBe("variant-diff");
    expect(summary.classes["different-family"]).toBe(0);
  });

  it("normalises the /upto path so Telnyx's near-cap quote is a path form, not a different model", () => {
    const quotedUpto = telnyx.filter((route) => (route.resource_url ?? "").endsWith("/upto"));
    expect(quotedUpto.length).toBeGreaterThan(0);
    for (const route of quotedUpto) {
      expect(route.path_matches).toBe(true);
      expect(route.upto_normalized).toBe(true);
      expect(route.path_form).toBe("upto");
      expect(route.class === "alias" || route.class === "generic").toBe(true);
    }
    expect(summary.path_mismatches).toBe(0);
    const glm = modelQuoteIdentityRoute("telnyx", "glm-5.2")!;
    expect(glm.called_url).toContain("/_t/glm-5.2");
    expect(glm.resource_url).toContain("/_t/glm-5.2/upto");
    expect(glm.path_matches).toBe(true);
    expect(glm.upto_normalized).toBe(true);
    expect(glm.class).toBe("alias");
  });

  it("extracts a quoted model from the description or returns null for a generic one", () => {
    expect(extractQuotedModel("LLM inference — openai/gpt-4.1:batch via OpenRouter.")).toBe("openai/gpt-4.1:batch");
    expect(extractQuotedModel("OpenAI-compatible LLM chat completions API by Taifoon (base URL https://inference.taifoon.dev/v1): 57 models.")).toBeNull();
    expect(sameModelFamily("openai/gpt-4.1-nano", "openai/gpt-4.1:batch")).toBe(true);
    expect(sameModelFamily("openai/gpt-4.1-nano", "anthropic/claude-sonnet-5")).toBe(false);
  });
});

/**
 * #1803 — alias-aware quote identity from the catalog side.
 *
 * R665 measured the alias surface on 13 census hosts, published under `reference_model`, a
 * top-level or per-entry `aliases`, `alias`, `upstream`, `root`/`parent`, or a
 * `routes[].model` map. Every shape resolves the called id to its declared target, and the
 * labels stay separate: `alias` is a declared map, `variant-diff` is a suffix/tier
 * difference, and a differing `resource.url` path is `path-diff` with both paths kept.
 */
describe("the catalog-side map shapes (#1803)", () => {
  it("has one fixture per map shape R665 found", () => {
    const shapes = new Set(fixture.catalogs.map((entry) => entry.shape));
    for (const shape of ["aliases", "upstream", "root", "routes[].model", "reference_model", "alias"]) {
      expect(shapes.has(shape), `no catalog fixture for ${shape}`).toBe(true);
    }
    const topLevel = fixture.catalogs.find((entry) => entry.host === "api.xfuel.app")!;
    expect(declaredMapShapes(topLevel.payload)).toEqual(["alias_patterns", "aliases"]);
  });

  for (const catalog of fixture.catalogs) {
    it(`resolves ${catalog.shape} on ${catalog.host}`, () => {
      expect(extractDeclaredModelMap(catalog.payload)).toEqual(catalog.expect_map);
      expect(declaredMapShapes(catalog.payload)).toEqual(catalog.expect_shapes);
      for (const [called, targets] of Object.entries(catalog.expect_map)) {
        const got = resolveCalledId(called, extractDeclaredModelMap(catalog.payload));
        expect(got.resolved).not.toBeNull();
        expect(targets).toContain(got.resolved);
      }
    });
  }

  it("keeps a top-level aliases map and its alias_patterns apart", () => {
    const payload = {
      aliases: { "xfuel/auto": "gpt-4o" },
      alias_patterns: ["gpt-*", "claude-*"],
      data: [{ id: "xfuel/auto" }],
    };
    const map = extractDeclaredModelMap(payload);
    expect(map["xfuel/auto"]).toEqual(["gpt-4o"]);
    // A glob pattern names no single target, so it is never resolved as an alias.
    expect(Object.keys(map).some((id) => id.includes("*"))).toBe(false);
  });

  it("terminates on a cyclic declared map", () => {
    const got = resolveCalledId("a", { a: ["b"], b: ["a"] });
    expect(got.chain).toEqual(["a", "b"]);
    expect(got.resolved).toBe("b");
  });

  it("keeps alias (declared map) separate from variant-diff (suffix/tier)", () => {
    const alias = classifyModelQuoteIdentity({
      calledId: "akash/openai/gpt-oss-120b",
      catalog: { aliases: { "akash/openai/gpt-oss-120b": "gpt-4.1" } },
      quotedModel: "gpt-4.1",
    });
    expect(alias.class).toBe("alias");
    expect(alias.resolved_model).toBe("gpt-4.1");
    expect(alias.wrong_model).toBe(false);

    const variant = classifyModelQuoteIdentity({ calledId: "@cf/cloudflare/clef", quotedModel: "@cf/cloudflare/clef-flash" });
    expect(variant.class).toBe("variant-diff");
    expect(variant.declared_targets).toEqual([]);
    expect(variant.flagged).toBe(true);
    expect(variant.wrong_model).toBe(false);

    const declaredVariant = classifyModelQuoteIdentity({
      calledId: "@cf/cloudflare/clef",
      catalog: { routes: [{ path: "/v1/decision/clef", model: "@cf/cloudflare/clef" }] },
      quotedModel: "@cf/cloudflare/clef-flash-0731",
    });
    expect(declaredVariant.class).toBe("variant-diff");
  });

  it("counts a different base family as the mismatch", () => {
    const got = classifyModelQuoteIdentity({
      calledId: "glm-5.3",
      catalog: { data: [{ id: "glm-5.3", upstream: "@cf/zai-org/glm-5.3" }] },
      quotedModel: "anthropic/claude-sonnet-5",
    });
    expect(got.class).toBe("different-family");
    expect(got.wrong_model).toBe(true);
    expect(got.flagged).toBe(true);
  });
});

describe("the path-diff label (#1803)", () => {
  it("shows both paths for every Telnyx path-diff and never calls it a model mismatch", () => {
    const rows = catalogPathDiffRows();
    expect(rows).toHaveLength(16);
    for (const row of rows) {
      expect(row.host).toBe("x402.telnyx.com");
      expect(row.path_class).toBe("path-diff");
      expect(row.path_matches).toBe(false);
      expect(row.called_path).toBe("/v1/chat/completions");
      expect(row.quote_path).toMatch(/^\/v1\/chat\/completions\/_t\//);
    }
  });

  it("keeps a path-diff beside a match or an alias class, not instead of it", () => {
    const match = classifyModelQuoteIdentity({
      calledId: "moonshotai/Kimi-K3.1-Pro",
      quotedModel: "moonshotai/Kimi-K3.1-Pro",
      calledUrl: "https://x402.telnyx.com/v1/chat/completions",
      resourceUrl: "https://x402.telnyx.com/v1/chat/completions/_t/kimi-k3.1-pro",
    });
    expect(match.class).toBe("match");
    expect(match.path_class).toBe("path-diff");
    expect(match.path_form).toBe("mismatch");
    const alias = classifyModelQuoteIdentity({
      calledId: "mid",
      declaredAlias: "moonshotai/Kimi-K2.6",
      quotedModel: "moonshotai/Kimi-K2.6",
      calledUrl: "https://x402.telnyx.com/v1/chat/completions",
      resourceUrl: "https://x402.telnyx.com/v1/chat/completions/_t/mid",
    });
    expect(alias.class).toBe("alias");
    expect(alias.path_class).toBe("path-diff");
  });

  it("reports unknown when one path is missing", () => {
    const got = classifyModelQuoteIdentity({ calledId: "glm-5.3", quotedModel: "glm-5.3", calledUrl: "https://x/v1/chat" });
    expect(got.path_class).toBe("unknown");
    expect(got.path_matches).toBeNull();
  });
});

describe("the 13-host catalog inventory (#1803)", () => {
  it("names the 13 hosts and their map shape", () => {
    expect(CATALOG_ALIAS_SURFACE).not.toBeNull();
    const hosts = catalogAliasHosts();
    expect(hosts).toHaveLength(13);
    expect(new Set(hosts.map((entry) => entry.host)).size).toBe(13);
    expect(hosts.filter((entry) => entry.host.endsWith(".gedx402.com"))).toHaveLength(10);
    // The source says 11 GEDX402 shards but its 13-host list names 10; both are kept rather than
    // silently correcting one to the other.
    expect(CATALOG_ALIAS_SURFACE!.gedx_shards).toBe(11);
    expect(CATALOG_ALIAS_SURFACE!.gedx_hosts_named).toBe(10);
    expect(catalogAliasHostShapes()).toEqual(["aliases", "routes[].model"]);
    for (const entry of hosts) expect(entry.map_shape.length).toBeGreaterThan(0);
  });

  it("records every published map shape with an example", () => {
    const shapes = catalogMapShapes();
    const names = shapes.map((entry) => entry.shape);
    for (const shape of ["reference_model", "aliases", "alias", "upstream", "root", "parent", "routes[].model"]) {
      expect(names, shape).toContain(shape);
    }
    for (const entry of shapes) expect(entry.example.length).toBeGreaterThan(0);
  });

  it("carries the measured 546-quote tally", () => {
    const surface = CATALOG_ALIAS_SURFACE!;
    expect(surface.census_hosts).toBe(13);
    expect(surface.mapped_entries).toBe(1372);
    expect(surface.quotes.total).toBe(546);
    expect(surface.quotes.path_same).toBe(530);
    expect(surface.quotes.path_diff).toBe(16);
    expect(surface.quotes.path_diff_hosts).toEqual(["x402.telnyx.com"]);
    expect(surface.wrong_model).toBe(0);
    expect(modelQuoteIdentitySummary().catalog?.path_diff).toBe(16);
  });
});
