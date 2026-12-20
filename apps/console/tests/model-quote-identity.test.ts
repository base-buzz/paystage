import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  MODEL_ALIAS_MAPS,
  MODEL_QUOTE_CLASSES,
  MODEL_QUOTE_IDENTITY_ROUTES,
  MODEL_QUOTE_IDENTITY_SNAPSHOT,
  classifyModelQuoteIdentity,
  declaredAliasFor,
  extractQuotedModel,
  modelQuoteIdentityRoute,
  modelQuoteIdentityRows,
  modelQuoteIdentitySummary,
  normalizeModelQuotePath,
  sameModelFamily,
  type ModelQuoteClass,
} from "@/lib/model-quote-identity";

interface FixtureCase {
  name: string;
  input: {
    calledId: string;
    declaredAlias?: string | null;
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
  };
}

const fixture = JSON.parse(
  readFileSync(join(__dirname, "fixtures/model-quote-identity/cases.json"), "utf8"),
) as { schema: string; cases: FixtureCase[] };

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
