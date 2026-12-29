/**
 * #2054: `POST /v1/screen/entity`.
 *
 * The committed index and manifest are the source for the two real-list hits and the non-hit. A
 * small injected fixture is used only where the committed index cannot exercise the contract:
 * exact identifier matches (the committed index has no identifier field) and the fuzzy band.
 *
 * What these tests protect:
 *  - identifier matches and name matches are separate arrays; a name-only hit never claims an
 *    identification;
 *  - every name hit carries a confidence, and no key in the response is a risk score;
 *  - every data field names a source and a date, and the UN / docket gaps are declared instead of
 *    being reported as clean or zero;
 *  - an empty/unknown query shape is a named 400, and an unavailable index is a 503 (never clean).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createApp, type AppEnv } from "../src/app.js";
import type {
  SanctionsIndex,
  SanctionsManifest,
  SanctionsRecord,
  ScreenSource,
} from "../src/routes/screen.js";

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

async function postEntity(body: unknown, options: Parameters<typeof createApp>[1] = {}) {
  const res = await app(options).request("/v1/screen/entity", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { res, text, body: JSON.parse(text) as Record<string, any> };
}

async function postRaw(text: string) {
  const res = await app().request("/v1/screen/entity", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: text,
  });
  const body = (await res.json()) as Record<string, any>;
  return { res, body };
}

function requireRecord(predicate: (record: SanctionsRecord) => boolean, label: string): SanctionsRecord {
  const record = INDEX.records.find(predicate);
  if (record === undefined) throw new Error(`the committed index no longer holds ${label}`);
  return record;
}

/** A distinctive OFAC record with no aliases, and the EU record the /v1/screen test already uses. */
const OFAC_RECORD = requireRecord(
  (record) => record.list === "ofac-sdn" && record.name.length > 30 && record.aliases.length === 0,
  "a distinctive OFAC record",
);
const EU_RECORD = requireRecord((record) => record.id === "eu-consolidated:7479", "eu-consolidated:7479");
const NO_HIT = "Zzzq Nonexistent Person Xyzzy";

const OFAC_SOURCE = MANIFEST.sources[OFAC_RECORD.list];
const EU_SOURCE = MANIFEST.sources[EU_RECORD.list];
if (OFAC_SOURCE === undefined || EU_SOURCE === undefined) {
  throw new Error("the committed manifest no longer names the OFAC or EU source");
}

/** The sha used in a fixture manifest; it is not presented as a hash of any real list. */
const FIXTURE_SHA = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

const FIXTURE_OFAC: SanctionsRecord = {
  id: "ofac-sdn:12345",
  name: "Acme Holdings Limited",
  aliases: ["Acme Holdings Ltd"],
  list: "ofac-sdn",
  listVersion: OFAC_SOURCE.listVersion as string,
  sourceDate: OFAC_SOURCE.sourceDate as string,
  sourceSha256: OFAC_SOURCE.sha256 as string,
  kind: "entity",
  identifiers: [
    { type: "registration-number", value: "REG-123" },
    { type: "imo", value: "IMO 9876543" },
  ],
};

const FIXTURE_EU: SanctionsRecord = {
  id: "eu-consolidated:9999",
  name: "Different Person Limited",
  aliases: [],
  list: "eu-consolidated",
  listVersion: EU_SOURCE.listVersion as string,
  sourceDate: EU_SOURCE.sourceDate as string,
  sourceSha256: EU_SOURCE.sha256 as string,
  kind: "entity",
};

const FIXTURE_INDEX: SanctionsIndex = {
  schemaVersion: 1,
  lists: {},
  records: [FIXTURE_OFAC, FIXTURE_EU],
};

const FIXTURE_MANIFEST: SanctionsManifest = {
  ...MANIFEST,
  builtAt: "2026-12-26T00:00:00.000Z",
  index: { path: "docs/state/sanctions/index.json", sha256: FIXTURE_SHA, records: FIXTURE_INDEX.records.length },
};

const FIXTURE_SOURCE: ScreenSource = {
  load: async () => ({ index: FIXTURE_INDEX, manifest: FIXTURE_MANIFEST }),
};

/** Every key at any depth, so a "no risk score" assertion is not defeated by nesting. */
function objectKeys(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const entry of value) objectKeys(entry, out);
  } else if (value !== null && typeof value === "object") {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out.push(key);
      objectKeys(entry, out);
    }
  }
  return out;
}

describe("POST /v1/screen/entity — committed index", () => {
  it("returns an OFAC hit with list, source, date, listVersion, record id and index build time", async () => {
    const { res, body } = await postEntity({ name: OFAC_RECORD.name });
    expect(res.status).toBe(200);
    expect(body.sanctions_hit.hit).toBe(true);
    expect(body.sanctions_hit.count).toBeGreaterThanOrEqual(1);

    const hit = (body.name_matches as Array<Record<string, any>>).find(
      (entry) => entry.recordId === OFAC_RECORD.id,
    );
    expect(hit, "the committed OFAC record was not returned").toBeDefined();
    expect(hit).toMatchObject({
      list: OFAC_RECORD.list,
      listLabel: OFAC_SOURCE.label,
      source: OFAC_SOURCE.url,
      date: OFAC_RECORD.sourceDate,
      listVersion: OFAC_RECORD.listVersion,
      sourceSha256: OFAC_RECORD.sourceSha256,
      indexBuiltAt: MANIFEST.builtAt,
      recordId: OFAC_RECORD.id,
      name: OFAC_RECORD.name,
      matchedOn: "name",
      matchType: "name",
      matchBand: "exact",
      confidence: 1,
      confidenceBasis: "exact_normalised_name",
      matchedIdentifier: null,
      identifiers: [],
    });
    expect(body.identifier_matches).toEqual([]);
    expect(body.identifier_matching).toMatchObject({ available: false, checked: true, recordsWithIdentifiers: 0 });
    expect(body.identifier_matching.indexFields).not.toContain("identifiers");
    expect(body.sanctions_hit.listsChecked["ofac-sdn"]).toMatchObject({
      label: OFAC_SOURCE.label,
      source: OFAC_SOURCE.url,
      date: OFAC_SOURCE.sourceDate,
      listVersion: OFAC_SOURCE.listVersion,
    });
  });

  it("returns an EU hit and reports all three checked lists while naming UN as not checked", async () => {
    const { body } = await postEntity({ name: EU_RECORD.name });
    expect(body.name_matches.some((hit: Record<string, any>) => hit.recordId === EU_RECORD.id)).toBe(true);
    expect(Object.keys(body.sanctions_hit.listsChecked).sort()).toEqual([
      "eu-consolidated",
      "ofac-sdn",
      "uk-sanctions-list",
    ]);
    expect(body.sanctions_hit.builtAt).toBe(MANIFEST.builtAt);

    const un = (body.sanctions_hit.listsNotChecked as Array<Record<string, any>>).find(
      (entry) => entry.id === "un-consolidated",
    );
    expect(un, "UN must be declared as not checked").toBeDefined();
    if (un === undefined) throw new Error("UN is missing from listsNotChecked");
    expect(un).toMatchObject({
      status: "not-included",
      source: "https://scsanctions.un.org/resources/xml/en/consolidated.xml",
      licenceUrl: "https://www.un.org/en/about-us/terms-of-use",
    });
    expect(String(un.reason)).toMatch(/non-commercial|redistribut/i);
    expect(un.observed.records).toBeGreaterThan(0);
  });

  it("gives an alias an exact-match confidence of 0.85 and says it matched the alias", async () => {
    const alias = EU_RECORD.aliases[0];
    if (alias === undefined) throw new Error("the committed EU record has no aliases");
    const { body } = await postEntity({ name: alias });
    const hit = (body.name_matches as Array<Record<string, any>>).find(
      (entry) => entry.recordId === EU_RECORD.id,
    );
    expect(hit, "the alias did not return the committed EU record").toBeDefined();
    expect(hit).toMatchObject({
      matchedOn: "alias",
      matchedName: alias,
      matchType: "name",
      matchBand: "exact",
      confidence: 0.85,
      confidenceBasis: "exact_normalised_alias",
    });
  });

  it("is honest about the committed index carrying no identifier field", async () => {
    const { body } = await postEntity({
      name: EU_RECORD.name,
      identifiers: [{ type: "passport", value: "X1234567" }],
    });
    expect(body.identifier_matches).toEqual([]);
    expect(body.identifier_matching).toMatchObject({
      available: false,
      checked: true,
      recordsWithIdentifiers: 0,
      supplied: [{ type: "passport", value: "X1234567" }],
    });
    expect(String(body.identifier_matching.note)).toMatch(/carry no identifier field|validated and echoed/i);
    expect(body.name_matches.length).toBeGreaterThan(0);
    for (const hit of body.name_matches as Array<Record<string, any>>) {
      expect(hit.matchType).toBe("name");
      expect(hit.identifiers).toEqual([]);
    }
  });

  it("returns a clean no-hit with listsChecked, the docket gap, offshore links, provenance and caveats", async () => {
    const { res, body } = await postEntity({
      name: NO_HIT,
      identifiers: [{ type: "ofac-sdn-number", value: "999999999" }],
    });
    expect(res.status).toBe(200);
    expect(body.sanctions_hit).toMatchObject({
      hit: false,
      count: 0,
      returned: 0,
      truncated: false,
      nameMatchBand: null,
      identifier_match_count: 0,
      name_match_count: 0,
    });
    expect(body.name_matches).toEqual([]);
    expect(body.identifier_matches).toEqual([]);
    expect(body.sanctions_hit.listsChecked["ofac-sdn"].source).toBe(OFAC_SOURCE.url);
    expect(body.sanctions_hit.listsNotChecked.some((entry: any) => entry.id === "un-consolidated")).toBe(true);

    expect(body.active_dockets).toMatchObject({
      requested: true,
      count: null,
      status: "gap",
      source: "https://archive.org/details/federal-court-dockets",
      sourceUrl: "https://archive.org/details/federal-court-dockets",
      dateRead: "2026-12-26",
    });
    expect(body.active_dockets.licence).toMatch(/not CC0/i);
    expect(body.active_dockets.query.executed).toBe(false);
    expect(String(body.active_dockets.note)).toMatch(/not CC0|no docket count/i);

    expect(body.offshore_links.length).toBeGreaterThanOrEqual(2);
    expect(body.offshore_links.map((link: any) => link.registry)).toEqual(
      expect.arrayContaining(["OpenCorporates", "ICIJ Offshore Leaks Database"]),
    );
    for (const link of body.offshore_links as Array<Record<string, any>>) {
      expect(link.registry.length).toBeGreaterThan(0);
      expect(link.url).toMatch(/^https:\/\//);
      expect(link.source).toMatch(/^https:\/\//);
      expect(link.date).toBe("2026-12-26");
    }

    const caveats = String(body.caveats.join(" "));
    expect(caveats).toMatch(/name match is not an identification/i);
    expect(caveats).toMatch(/not a finding of wrongdoing/i);
    expect(caveats).toMatch(/No numeric risk score/i);
    expect(caveats).toMatch(/UN Security Council Consolidated List is not in the committed index/i);
  });

  it("gives every data field a provenance URL with source and read dates", async () => {
    const { body } = await postEntity({ name: EU_RECORD.name });
    const fields = new Set<string>(
      (body.provenance_urls as Array<{ fields: string[] }>).flatMap((entry) => entry.fields),
    );
    for (const field of ["sanctions_hit", "identifier_matches", "name_matches", "active_dockets", "offshore_links"]) {
      expect(fields.has(field), `no provenance for ${field}`).toBe(true);
    }
    for (const entry of body.provenance_urls as Array<Record<string, any>>) {
      expect(entry.url).toMatch(/^https:\/\//);
      expect(String(entry.date).length).toBeGreaterThan(0);
      expect(String(entry.dateRead).length).toBeGreaterThan(0);
      expect(Array.isArray(entry.fields)).toBe(true);
    }
    for (const hit of body.sanctions_hit.hits as Array<Record<string, any>>) {
      expect(hit.source).toMatch(/^https:\/\//);
      expect(hit.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(hit.sourceSha256).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("never emits a numeric risk score, at any depth", async () => {
    const { body } = await postEntity({ name: EU_RECORD.name });
    const keys = objectKeys(body);
    expect(keys.filter((key) => /risk|score/i.test(key))).toEqual([]);
    expect(JSON.stringify(body)).not.toMatch(/"risk[_A-Za-z]*score"|"riskScore"|"risk_score"/);
  });

  it("keeps identifier matches and name matches separate in a fixture that carries identifiers", async () => {
    const { body } = await postEntity(
      {
        name: "Acme Holdings Limited",
        identifiers: [{ type: "registration-number", value: "reg-123" }],
        jurisdiction: "GB",
      },
      { screenSource: FIXTURE_SOURCE },
    );
    expect(body.identifier_matches).toHaveLength(1);
    expect(body.identifier_matches[0]).toMatchObject({
      recordId: "ofac-sdn:12345",
      matchType: "exact",
      matchedOn: "identifier",
      matchedName: null,
      confidence: 1,
      confidenceBasis: "exact_identifier",
      matchedIdentifier: { type: "registration-number", value: "REG-123" },
    });
    expect(body.identifier_matches[0].identifiers).toHaveLength(2);
    expect(body.name_matches).toHaveLength(1);
    expect(body.name_matches[0]).toMatchObject({
      recordId: "ofac-sdn:12345",
      matchType: "name",
      matchedOn: "name",
      matchedName: "Acme Holdings Limited",
      confidence: 1,
      confidenceBasis: "exact_normalised_name",
    });
    expect(body.sanctions_hit.hit).toBe(true);
    expect(body.sanctions_hit.identifier_match_count).toBe(1);
    expect(body.sanctions_hit.name_match_count).toBe(1);
    expect(body.sanctions_hit.count).toBe(2);
    expect(body.identifier_matching).toMatchObject({ available: true, checked: true, recordsWithIdentifiers: 1 });
    expect(body.identifier_matching.indexFields).toContain("identifiers");
  });

  it("matches an identifier case-insensitively and does not turn an unrelated name into a name hit", async () => {
    const { body } = await postEntity(
      {
        name: "Totally Unrelated Entity",
        identifiers: [{ type: "imo", value: "imo 9876543" }],
      },
      { screenSource: FIXTURE_SOURCE },
    );
    expect(body.identifier_matches).toHaveLength(1);
    expect(body.identifier_matches[0]).toMatchObject({
      matchType: "exact",
      matchedOn: "identifier",
      matchedIdentifier: { type: "imo", value: "IMO 9876543" },
    });
    expect(body.name_matches).toEqual([]);
    expect(body.sanctions_hit).toMatchObject({
      hit: true,
      identifier_match_count: 1,
      name_match_count: 0,
      nameMatchBand: null,
    });
  });

  it("labels the fuzzy fallback with a bounded confidence, never an exact name", async () => {
    const { body } = await postEntity({ name: "Acme Holdings" }, { screenSource: FIXTURE_SOURCE });
    expect(body.name_matches).toHaveLength(1);
    const hit = body.name_matches[0];
    expect(hit).toMatchObject({
      matchType: "name",
      matchedOn: "name",
      matchBand: "fuzzy",
      confidenceBasis: "fuzzy_token_containment",
      matchedName: "Acme Holdings Limited",
    });
    expect(hit.confidence).toBeGreaterThan(0);
    expect(hit.confidence).toBeLessThanOrEqual(0.5);
  });

  it("uses an alias exact match at 0.85 and treats an identifier-only hit as exact", async () => {
    const alias = await postEntity({ name: "Acme Holdings Ltd" }, { screenSource: FIXTURE_SOURCE });
    expect(alias.body.name_matches).toHaveLength(1);
    expect(alias.body.name_matches[0]).toMatchObject({
      matchedOn: "alias",
      matchedName: "Acme Holdings Ltd",
      confidence: 0.85,
      confidenceBasis: "exact_normalised_alias",
      matchBand: "exact",
    });
    expect(alias.body.identifier_matches).toEqual([]);
  });
});

describe("POST /v1/screen/entity — request shape and section selection", () => {
  it("rejects a missing, empty, non-string or letterless name with a named 400", async () => {
    for (const [body, code, field] of [
      [{}, "entity_name_required", "name"],
      [{ name: "" }, "entity_name_required", "name"],
      [{ name: "   " }, "entity_name_required", "name"],
      [{ name: 42 }, "entity_query_invalid", "name"],
      [{ name: "!!!" }, "entity_query_invalid", "name"],
    ] as const) {
      const result = await postEntity(body);
      expect(result.res.status).toBe(400);
      expect(result.body.error).toBe(code);
      expect(result.body.field).toBe(field);
      expect(result.body.is_retriable).toBe(false);
    }
  });

  it("names the offending identifiers / jurisdiction / include field", async () => {
    for (const [body, code, field] of [
      [{ name: "Acme", include: ["bogus"] }, "entity_query_invalid", "include"],
      [{ name: "Acme", include: [] }, "entity_query_invalid", "include"],
      [{ name: "Acme", identifiers: "x" }, "entity_query_invalid", "identifiers"],
      [{ name: "Acme", identifiers: [{ type: "", value: "x" }] }, "entity_query_invalid", "identifiers[0].type"],
      [{ name: "Acme", identifiers: [{ type: "imo" }] }, "entity_query_invalid", "identifiers[0]"],
      [{ name: "Acme", jurisdiction: 5 }, "entity_query_invalid", "jurisdiction"],
    ] as const) {
      const result = await postEntity(body);
      expect(result.res.status).toBe(400);
      expect(result.body.error).toBe(code);
      expect(result.body.field).toBe(field);
    }
  });

  it("rejects a body that is not JSON", async () => {
    const { res, body } = await postRaw("{");
    expect(res.status).toBe(400);
    expect(body.error).toBe("invalid_json");
  });

  it("returns not-requested fields rather than a clean answer when sanctions are omitted", async () => {
    const { body } = await postEntity({ name: NO_HIT, include: ["offshore"] });
    expect(body.sanctions_hit).toMatchObject({
      requested: false,
      checked: false,
      hit: null,
      count: null,
      returned: 0,
    });
    expect(body.sanctions_hit.listsChecked).toEqual({});
    expect(body.sanctions_hit.builtAt).toBeNull();
    expect(body.sanctions_hit.index).toBeNull();
    expect(body.name_matches).toEqual([]);
    expect(body.identifier_matches).toEqual([]);
    expect(body.identifier_matching.checked).toBe(false);
    expect(body.active_dockets).toMatchObject({ requested: false, count: null, status: "not-requested" });
    expect(body.offshore_links.length).toBeGreaterThan(0);
  });

  it("omits offshore links and dockets when only sanctions are requested", async () => {
    const { body } = await postEntity({ name: NO_HIT, include: ["sanctions"] });
    expect(body.offshore_links).toEqual([]);
    expect(body.offshore_notes.join(" ")).toMatch(/not requested/i);
    expect(body.active_dockets.status).toBe("not-requested");
    expect(body.active_dockets.count).toBeNull();
    expect(body.sanctions_hit.checked).toBe(true);
    expect(body.sanctions_hit.hit).toBe(false);
  });

  it("maps a known jurisdiction to its official registry and encodes the name", async () => {
    const { body } = await postEntity({ name: "Acme Holdings Ltd", jurisdiction: "GB" });
    expect(body.offshore_links.map((link: any) => link.registry)).toEqual([
      "UK Companies House",
      "OpenCorporates",
      "ICIJ Offshore Leaks Database",
    ]);
    const official = body.offshore_links[0];
    expect(official.url).toBe(
      "https://find-and-update.company-information.service.gov.uk/search/companies?q=Acme%20Holdings%20Ltd",
    );
    const openCorporates = body.offshore_links.find((link: any) => link.registry === "OpenCorporates");
    expect(openCorporates.url).toContain("q=Acme%20Holdings%20Ltd");
    expect(openCorporates.url).toContain("jurisdiction_code=gb");
    expect(body.offshore_notes).toEqual([]);
  });

  it("says when no official registry is mapped and still provides the two search links", async () => {
    const { body } = await postEntity({ name: "Acme Holdings Ltd", jurisdiction: "Atlantis" });
    expect(body.offshore_links.some((link: any) => link.registry === "UK Companies House")).toBe(false);
    expect(body.offshore_links.map((link: any) => link.registry)).toEqual([
      "OpenCorporates",
      "ICIJ Offshore Leaks Database",
    ]);
    expect(body.offshore_notes.join(" ")).toMatch(/No official registry search URL is mapped/i);
  });

  it("returns 503, not a clean screen, when the index is missing", async () => {
    const missing: ScreenSource = { load: async () => ({ index: null, manifest: null }) };
    const { res, body } = await postEntity({ name: OFAC_RECORD.name }, { screenSource: missing });
    expect(res.status).toBe(503);
    expect(body.error).toBe("screen_index_unavailable");
    expect(body.is_retriable).toBe(true);
    expect(body.sanctions_hit).toBeUndefined();
  });

  it("returns identical bytes for the same input twice", async () => {
    const instance = app();
    const request = () =>
      instance.request("/v1/screen/entity", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: NO_HIT }),
      });
    const one = await request();
    const two = await request();
    expect(await one.text()).toBe(await two.text());
  });
});
