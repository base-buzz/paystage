/**
 * #806: `POST /v1/screen` must let a buyer check the answer without trusting the route.
 *
 * The fixtures are the **committed** index and manifest, read from disk: the names, list versions,
 * hashes and build timestamp asserted here are the ones a buyer can open in `docs/state/sanctions/`.
 * The one injected fixture is the missing-index case, because the committed files are present.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createApp, type AppEnv } from "../src/app.js";
import { fuzzyScore, normalizeName, type SanctionsIndex, type SanctionsManifest, type ScreenSource } from "../src/routes/screen.js";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const INDEX = JSON.parse(
  readFileSync(`${ROOT}docs/state/sanctions/index.json`, "utf8"),
) as SanctionsIndex;
const MANIFEST = JSON.parse(
  readFileSync(`${ROOT}docs/state/sanctions/manifest.json`, "utf8"),
) as SanctionsManifest;

const env: AppEnv = { PAYSTAGE_PAYTO: "0x000000000000000000000000000000000000dEaD" };

function app(options: Parameters<typeof createApp>[1] = {}) {
  return createApp(env, { protect: false, ...options });
}

async function post(name: unknown, options: Parameters<typeof createApp>[1] = {}) {
  const res = await app(options).request("/v1/screen", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name }),
  });
  const text = await res.text();
  return { res, text, body: JSON.parse(text) };
}

/** The row the test screens. It is a public list entry, quoted from `index.json`, nothing more. */
const RECORD = INDEX.records.find((record) => record.id === "eu-consolidated:7479");
if (RECORD === undefined) throw new Error("the committed index no longer holds eu-consolidated:7479");
const SOURCE = MANIFEST.sources[RECORD.list];
if (SOURCE === undefined) throw new Error(`the manifest no longer names ${RECORD.list}`);
const VERSIONS = Object.fromEntries(
  Object.entries(MANIFEST.sources).map(([id, source]) => [id, source.listVersion]),
);

describe("POST /v1/screen", () => {
  it("returns a match with the list, list version, source hash and index timestamp from the committed files", async () => {
    const { res, body } = await post(RECORD.name);
    expect(res.status).toBe(200);
    expect(body.verdict).toBe("match");
    expect(body.matchBand).toBe("exact");
    expect(body.matches.length).toBeGreaterThan(0);

    const hit = body.matches[0];
    expect(hit).toMatchObject({
      list: RECORD.list,
      listLabel: SOURCE.label,
      listVersion: SOURCE.listVersion,
      sourceUrl: SOURCE.url,
      sourceSha256: SOURCE.sha256,
      indexBuiltAt: MANIFEST.builtAt,
      recordId: RECORD.id,
      name: RECORD.name,
      matchedOn: "name",
      band: "exact",
      score: 1,
    });
    // The figures a buyer checks against the committed files, by value.
    expect(hit.listVersion).toBe("eu-consolidated@2026-12-07+aff5a5c36440");
    expect(hit.sourceSha256).toBe(
      "aff5a5c3644080bf6a2c1f9dcb6d6189bed48cd1734dd0a6b6fc78d90743c7c6",
    );
    expect(hit.indexBuiltAt).toBe("2026-12-09T06:40:07Z");
  });

  it("matches an alias and says the alias matched, so no hit is unsigned", async () => {
    const alias = RECORD.aliases[0];
    if (alias === undefined) throw new Error("the committed record has no aliases");
    const { body } = await post(alias);
    expect(body.verdict).toBe("match");
    expect(body.matches[0]).toMatchObject({
      recordId: RECORD.id,
      matchedOn: "alias",
      matchedValue: alias,
      band: "exact",
    });
  });

  it("returns no-match with the versions that were checked, never an empty answer", async () => {
    const { res, body } = await post("Zzzq Nonexistent Person Xyzzy");
    expect(res.status).toBe(200);
    expect(body.verdict).toBe("no-match");
    expect(body.versionsChecked).toEqual(VERSIONS);
    expect(Object.keys(body.versionsChecked)).toHaveLength(3);
    expect(body.indexBuiltAt).toBe(MANIFEST.builtAt);
  });

  it("answers 503 with a named reason when the index is missing, and never no-match", async () => {
    const missing: ScreenSource = {
      load: async () => ({ index: null, manifest: null }),
    };
    const { res, body } = await post(RECORD.name, { screenSource: missing });
    expect(res.status).toBe(503);
    expect(body.error).toBe("screen_index_unavailable");
    expect(body.status).toBe(503);
    expect(body.verdict).toBeUndefined();
    expect(body.versionsChecked).toBeUndefined();
    expect(body.detail).toMatch(/index\.json|manifest\.json/);
  });

  it("answers 503 rather than no-match when a source is a declared gap", async () => {
    const gapped: SanctionsManifest = {
      ...MANIFEST,
      gaps: [{ source: "uk-sanctions-list", url: "https://example.invalid/uk.csv", error: "HTTP 404" }],
      sources: {
        ...MANIFEST.sources,
        "uk-sanctions-list": { ...(MANIFEST.sources["uk-sanctions-list"] as (typeof MANIFEST.sources)[string]), status: "gap", listVersion: null },
      },
    };
    const { res, body } = await post(RECORD.name, {
      screenSource: { load: async () => ({ index: INDEX, manifest: gapped }) },
    });
    expect(res.status).toBe(503);
    expect(body.error).toBe("screen_index_unavailable");
    expect(body.detail).toMatch(/gap|uk-sanctions-list/);
  });

  it("rejects a missing, empty or non-string name with a named 400", async () => {
    for (const [name, code] of [
      ["", "screen_name_required"],
      ["   ", "screen_name_required"],
      [undefined, "screen_name_required"],
      [42, "screen_name_invalid"],
    ] as const) {
      const { res, body } = await post(name);
      expect(res.status).toBe(400);
      expect(body.error).toBe(code);
      expect(body.field).toBe("name");
    }
  });

  it("returns identical bytes for the same input twice", async () => {
    const instance = app();
    const body = JSON.stringify({ name: RECORD.name });
    const one = await instance.request("/v1/screen", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });
    const two = await instance.request("/v1/screen", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });
    expect(await one.text()).toBe(await two.text());
  });
});

describe("name normalisation and the fuzzy band", () => {
  it("ignores case, punctuation, diacritics and whitespace", () => {
    expect(normalizeName("  AL-Nu'aymi, Abd  al-Rahman ")).toBe("al nuaymi abd al rahman");
    expect(normalizeName("José María")).toBe("jose maria");
  });

  it("labels a fuzzy hit only for a whole token set in either direction", () => {
    expect(fuzzyScore("vladimir putin", "vladimir vladimirovich putin")).toBeGreaterThanOrEqual(0.8);
    expect(fuzzyScore("putin", "vladimir vladimirovich putin")).toBe(0);
    expect(fuzzyScore("unrelated invented name", "vladimir vladimirovich putin")).toBe(0);
  });
});
