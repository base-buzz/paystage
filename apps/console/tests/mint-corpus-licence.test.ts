import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import CorpusLicencePage from "@/app/mint/corpus/page";
import {
  ALLOWLIST,
  NON_ENDORSEMENT_NOTICE,
  NO_SUBLICENSE_NOTICE,
  NWT_ENGLISH_STATEMENT,
  NWT_FRENCH_STATEMENT,
  OGL_ADMITTED,
  PROVIDER_ATTRIBUTIONS,
  WAVE_ONE,
  attributionFor,
  buildLicenceBlock,
  corpusLicencePageData,
  allowlistEntry,
  nonEndorsementNoticeFor,
  oglInstrumentProblems,
  shareAlikeNoticeFor,
  validateLicencePageData,
  type CorpusSource,
  type LicenceBlock,
  type ProviderAttributionsDoc,
} from "@/lib/mint/corpus-licence";

/**
 * #1303 / #1317 — the corpus licence page and its attribution rule.
 *
 * The page's four per-dataset facts are built by one rule from the committed allowlist and wave-one
 * corpus: attribution (provider statement when the portal has one, else the licence's standard
 * statement), the licence link from the allowlist `licence_url`, the non-endorsement line when the
 * licence carries that condition, and the share-alike notice when it applies. The tests feed one
 * dataset of each shape through the builder and render the page, because an absent row is not a
 * negative answer.
 */

const blockFor = (id: string): LicenceBlock => {
  const source = WAVE_ONE.sources.find((entry) => entry.id === id);
  if (!source) throw new Error(`missing wave-one source ${id}`);
  return buildLicenceBlock(source);
};

const syntheticSource = (overrides: Partial<CorpusSource> = {}): CorpusSource => ({
  id: "fixture-01",
  portal: "data.gov.ie",
  engine: "CKAN",
  title: "Synthetic share-alike dataset",
  url: "https://example.gov.ie/data.csv",
  shape: "csv",
  dataset: {
    id: "fixture",
    name: "fixture",
    title: "Synthetic share-alike dataset",
    metadataUrl: "https://data.gov.ie/api/3/action/package_show?id=fixture",
  },
  licence: {
    field: "license_id",
    value: "CC-BY-SA-4.0",
    title: "CC-BY ShareAlike",
    fieldUrl: "https://data.gov.ie/api/3/action/package_show?id=fixture",
    readFrom: "catalogue_field",
    admitted: true,
    matchedId: "CC-BY-SA-4.0",
    licenceLabel: "CC-BY ShareAlike",
  },
  ...overrides,
});

describe("corpus licence block", () => {
  it("validates every wave-one dataset against the admitted allowlist", () => {
    const page = corpusLicencePageData();
    expect(page.blocks).toHaveLength(WAVE_ONE.sources.length);
    expect(page.blocks.map((block) => block.id)).toEqual(WAVE_ONE.sources.map((source) => source.id));
    expect(validateLicencePageData(page).problems).toEqual([]);
    expect(page.admitted).toHaveLength(23);
    expect(page.refused.map((entry) => entry.id)).toContain("SEE_TERMS_OF_USE");
    expect(page.shareAlikeIds).toEqual(["CC-BY-SA-4.0"]);
  });

  it("prints a CKAN OGL dataset with the licence's default statement, its licence link and the non-endorsement line", () => {
    const block = blockFor("wave1-01");
    expect(block.licenceId).toBe("uk-ogl");
    expect(block.attribution.source).toBe("licence_standard");
    expect(block.attribution.required).toBe(true);
    expect(block.attribution.text).toBe("Contains public sector information licensed under the Open Government Licence v3.0.");
    expect(block.licenceUrl).toBe("https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/");
    expect(block.nonEndorsement).toBe(NON_ENDORSEMENT_NOTICE);
    expect(block.shareAlike).toBeNull();
    expect(block.changes).toContain("does not alter the data");
  });

  it("prints a CC-BY CKAN dataset with the standard statement, the licence link and no non-endorsement line", () => {
    const block = blockFor("wave1-05");
    expect(block.licenceId).toBe("CC-BY-4.0");
    expect(block.attribution.source).toBe("licence_standard");
    expect(block.attribution.text).toContain("Creative Commons Attribution 4.0 International");
    expect(block.attribution.text).toMatch(/indicate if changes were made/);
    expect(block.licenceUrl).toBe("https://creativecommons.org/licenses/by/4.0/");
    expect(block.nonEndorsement).toBeNull();
    expect(block.shareAlike).toBeNull();
    expect(block.noAdditionalRestrictions).toContain("No additional restrictions");
  });

  it("prints the Socrata provider's attribution and link when the portal supplies one", () => {
    const block = blockFor("wave1-08");
    expect(block.portal).toBe("data.texas.gov");
    expect(block.licenceId).toBe("PDDL");
    expect(block.attribution.source).toBe("provider");
    expect(block.attribution.required).toBe(false);
    expect(block.attribution.text).toBe(PROVIDER_ATTRIBUTIONS.sources["wave1-08"].attribution);
    expect(block.attribution.text).toContain("Texas School for the Blind");
    expect(block.attribution.providerLink).toContain("tsbvi.edu");
    // A public-domain licence needs no licence link, and the page must not invent one.
    expect(block.licenceUrl).toBeNull();
  });

  it("feeds one synthetic Socrata row and one CKAN row through the builder, never using rights", () => {
    const socrataSource = syntheticSource({
      id: "fixture-socrata",
      portal: "data.texas.gov",
      engine: "Socrata",
      title: "Synthetic Socrata dataset",
      url: "https://data.texas.gov/api/views/fixture/rows.csv?accessType=DOWNLOAD",
      dataset: {
        id: "fixture-socrata",
        name: "fixture-socrata",
        title: "Synthetic Socrata dataset",
        metadataUrl: "https://data.texas.gov/api/views/fixture.json",
      },
      licence: {
        field: "licenseId",
        value: "PDDL",
        title: "Public Domain Dedication and License",
        fieldUrl: "https://data.texas.gov/api/views/fixture.json",
        readFrom: "catalogue_field",
        admitted: true,
        matchedId: "PDDL",
        licenceLabel: "Public Domain Dedication and License",
      },
    });
    const ckanSource = syntheticSource({
      id: "fixture-ckan",
      portal: "data.gov.uk",
      engine: "CKAN",
      title: "Synthetic CKAN dataset",
      url: "https://data.gov.uk/dataset/fixture.csv",
      licence: {
        field: "license_id",
        value: "uk-ogl",
        title: "UK Open Government Licence v3.0",
        fieldUrl: "https://data.gov.uk/api/3/action/package_show?id=fixture-ckan",
        readFrom: "catalogue_field",
        admitted: true,
        matchedId: "uk-ogl",
        licenceLabel: "UK Open Government Licence v3.0",
      },
    });
    const providerAttributions = {
      schema: 1,
      sources: {
        "fixture-socrata": {
          portal: "data.texas.gov",
          engine: "Socrata",
          attribution: "Texas Workforce Commission",
          attributionLink: "https://www.twc.texas.gov/",
          rights: "No restrictions on public use",
          readAt: "2026-12-15",
        },
        "fixture-ckan": {
          portal: "data.gov.uk",
          engine: "CKAN",
          attribution: null,
          attributionLink: null,
          rights: "No restrictions on public use",
          readAt: "2026-12-15",
        },
      },
    } as unknown as ProviderAttributionsDoc;

    const socrata = buildLicenceBlock(socrataSource, { allowlist: ALLOWLIST, providerAttributions });
    expect(socrata.attribution.source).toBe("provider");
    expect(socrata.attribution.text).toBe("Texas Workforce Commission");
    expect(socrata.attribution.providerLink).toBe("https://www.twc.texas.gov/");
    expect(socrata.attribution.text).not.toContain("No restrictions on public use");

    const ckan = buildLicenceBlock(ckanSource, { allowlist: ALLOWLIST, providerAttributions });
    expect(ckan.attribution.source).toBe("licence_standard");
    expect(ckan.attribution.text).toBe(
      "Contains public sector information licensed under the Open Government Licence v3.0.",
    );
    expect(ckan.attribution.providerLink).toBeNull();
    expect(ckan.attribution.text).not.toContain("No restrictions on public use");
  });

  it("never uses a `rights` field as attribution: fallback is the licence's standard statement", () => {
    const entry = allowlistEntry("cc-by", ALLOWLIST);
    if (!entry) throw new Error("cc-by missing from allowlist");
    const provider = {
      attribution: null,
      attributionLink: null,
      rights: "No restrictions on public use",
    } as unknown as { attribution: string | null; attributionLink: string | null };
    const attribution = attributionFor(entry, provider);
    expect(attribution.source).toBe("licence_standard");
    expect(attribution.text).toContain("Creative Commons Attribution");
    expect(attribution.text).not.toContain("No restrictions on public use");
  });

  it("prints the share-alike notice only for a share-alike licence", () => {
    const block = buildLicenceBlock(syntheticSource());
    expect(block.licenceId).toBe("CC-BY-SA-4.0");
    expect(block.shareAlike).toContain("Share-alike");
    expect(block.shareAlike).toContain("CC-BY ShareAlike");
    expect(block.shareAlike).toMatch(/derivative database/);
    expect(block.nonEndorsement).toBeNull();
    expect(block.licenceUrl).toBe("https://creativecommons.org/licenses/by-sa/4.0/");
    expect(block.attribution.source).toBe("licence_standard");
  });

  it("prints the non-sublicensable notice for ODC-BY and me-custom", () => {
    const odc = blockFor("wave1-06");
    expect(odc.licenceId).toBe("odc-by");
    expect(odc.sublicensable).toBe(NO_SUBLICENSE_NOTICE);
    expect(odc.licenceUrl).toBe("https://opendatacommons.org/licenses/by/1-0/");
    const me = allowlistEntry("me-custom", ALLOWLIST);
    if (!me) throw new Error("me-custom missing from allowlist");
    expect(me.conditions.sublicensable).toBe(false);
    expect(nonEndorsementNoticeFor(me)).toBe(NON_ENDORSEMENT_NOTICE);
  });

  it("derives the share-alike notice from the condition flag, never from the label alone", () => {
    const realized = shareAlikeNoticeFor({
      id: "CC-BY-SA-4.0",
      label: "CC-BY ShareAlike",
      conditions: {
        attribution_required: true,
        share_alike: true,
        sublicensable: true,
        no_endorsement: false,
        no_additional_restrictions: true,
      },
      standard_attribution: "x",
    });
    expect(realized).toContain("CC-BY ShareAlike");
    const nonShareAlike = shareAlikeNoticeFor({
      id: "CC-BY-4.0",
      label: "CC-BY ShareAlike",
      conditions: {
        attribution_required: true,
        share_alike: false,
        sublicensable: true,
        no_endorsement: false,
        no_additional_restrictions: true,
      },
      standard_attribution: "x",
    });
    expect(nonShareAlike).toBeNull();
  });

  it("records and renders the eight OGLs as eight instruments with version, governing law, courts and own statements", () => {
    expect(oglInstrumentProblems(ALLOWLIST)).toEqual([]);
    const statements = new Set<string>();
    for (const id of OGL_ADMITTED) {
      const entry = allowlistEntry(id, ALLOWLIST);
      if (!entry) throw new Error(`missing OGL id ${id}`);
      expect(typeof entry.licence_version).toBe("string");
      expect(typeof entry.licence_version_sentence).toBe("string");
      expect(typeof entry.governing_law).toBe("string");
      expect("courts" in entry).toBe(true);
      expect(typeof entry.licence_language).toBe("string");
      expect(entry.standard_attribution).toBeTruthy();
      statements.add(entry.standard_attribution ?? "");

      const source = syntheticSource({
        id: `fixture-${id}`,
        title: `Fixture ${id}`,
        licence: {
          field: "license_id",
          value: id,
          title: entry.label ?? id,
          fieldUrl: "https://example.test/api/3/action/package_show?id=fixture",
          readFrom: "catalogue_field",
          admitted: true,
          matchedId: id,
          licenceLabel: entry.label ?? id,
        },
      });
      const block = buildLicenceBlock(source);
      expect(block.licenceId).toBe(id);
      expect(block.attribution.source).toBe("licence_standard");
      expect(block.attribution.text).toBe(entry.standard_attribution);
      expect(block.licenceVersion).toBe(entry.licence_version);
      expect(block.licenceVersionSentence).toBe(entry.licence_version_sentence);
      expect(block.governingLaw).toBe(entry.governing_law);
      expect(block.courts).toBe(entry.courts);
      expect(block.licenceLanguage).toBe("en");
      if (id === "uk-ogl") {
        expect(block.licenceVersion).toBe("3.0");
        expect(block.attribution.text).toContain("v3.0");
        expect(block.courts).toBeNull();
      } else {
        expect(block.attribution.text).not.toMatch(/v3\.0/i);
        expect(block.courts).toMatch(/courts of/);
      }
    }
    expect(statements.size).toBe(8);
    expect(allowlistEntry("nwt-tno", ALLOWLIST)?.standard_attribution).toBe(NWT_ENGLISH_STATEMENT);
    expect(allowlistEntry("nwt-tno", ALLOWLIST)?.licence_url).toBe(
      "https://gnwt.ca/your-government/open-government/open-government-licence-northwest-territories",
    );
  });

  it("refuses a missing OGL field, one shared 'OGL v3.0' label, and English NWT on a French-only text", () => {
    for (const field of ["licence_version", "governing_law", "courts"] as const) {
      const missing = structuredClone(ALLOWLIST);
      const entry = missing.admitted.find((row) => row.id === "bc-oglbc");
      if (!entry) throw new Error("bc-oglbc missing");
      delete entry[field];
      const problems = oglInstrumentProblems(missing).join("\n");
      expect(problems).toContain("bc-oglbc");
      expect(problems).toContain(field);
    }

    const shared = structuredClone(ALLOWLIST);
    for (const id of OGL_ADMITTED) {
      const entry = shared.admitted.find((row) => row.id === id);
      if (!entry) throw new Error(`missing ${id}`);
      entry.label = "OGL v3.0";
      entry.standard_attribution = "Contains public sector information licensed under the Open Government Licence v3.0.";
    }
    const sharedProblems = oglInstrumentProblems(shared);
    expect(sharedProblems.length).toBeGreaterThan(0);
    expect(sharedProblems.join("\n")).toMatch(/share one|v3\.0/i);
    const page = corpusLicencePageData({ allowlist: shared });
    expect(validateLicencePageData(page).problems.join("\n")).toMatch(/share one|v3\.0/i);

    const frenchOnly = structuredClone(ALLOWLIST);
    const nwt = frenchOnly.admitted.find((row) => row.id === "nwt-tno");
    if (!nwt) throw new Error("nwt-tno missing");
    nwt.licence_url = "https://www.gov.nt.ca/en/open-government-licence-northwest-territories";
    nwt.licence_language = "fr";
    nwt.standard_attribution = NWT_ENGLISH_STATEMENT;
    expect(oglInstrumentProblems(frenchOnly).join("\n")).toMatch(/nwt-tno[^]*English[^]*French|French[^]*English/);

    const frenchOk = structuredClone(ALLOWLIST);
    const nwtFrench = frenchOk.admitted.find((row) => row.id === "nwt-tno");
    if (!nwtFrench) throw new Error("nwt-tno missing");
    nwtFrench.licence_url = "https://www.gov.nt.ca/en/licence-de-gouvernement-ouvert-des-territoires-du-nord-ouest";
    nwtFrench.licence_language = "fr";
    nwtFrench.standard_attribution = NWT_FRENCH_STATEMENT;
    expect(oglInstrumentProblems(frenchOk)).toEqual([]);
  });

  it("refuses a source whose licence id is not admitted rather than filling an empty block", () => {
    const blocked = syntheticSource({
      licence: {
        field: "license_id",
        value: "SEE_TERMS_OF_USE",
        title: "See Terms of Use",
        fieldUrl: "https://example.gov.ie/api/3/action/package_show?id=fixture",
        readFrom: "catalogue_field",
        admitted: false,
        matchedId: null,
        licenceLabel: null,
      },
    });
    expect(() => buildLicenceBlock(blocked)).toThrow(/not on the admitted allowlist/);
  });
});

describe("corpus licence page", () => {
  const html = renderToStaticMarkup(createElement(CorpusLicencePage));

  it("renders every wave-one dataset with the four licence facts", () => {
    expect(html).toContain("What the corpus owes each dataset it carries.");
    expect(html).toContain("Attribution");
    expect(html).toContain("Non-endorsement");
    expect(html).toContain("Share-alike");
    expect(html).toContain("Contains public sector information licensed under the Open Government Licence v3.0.");
    expect(html).toContain("https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/");
    expect(html).toContain("Contains information licensed under the Open Government Licence – Canada.");
    expect(html).toContain("https://open.canada.ca/en/open-government-licence-canada");
    expect(html).toContain("https://creativecommons.org/licenses/by/4.0/");
    expect(html).toContain("Texas School for the Blind and Visually Impaired");
    expect(html).toContain("https://www.tsbvi.edu/about/facts-visual-impairment-texas/student-data-program");
    expect(html).not.toContain("No restrictions on public use");
    for (const source of WAVE_ONE.sources) {
      expect(html).toContain(source.id);
      expect(html).toContain(source.title.replaceAll("&", "&amp;").replaceAll("'", "&#x27;"));
    }
  });

  it("renders the UK 3.0 and Canada 2.0 instruments with their own law and courts", () => {
    expect(html).toContain("This is version 3.0 of the Open Government Licence.");
    expect(html).toContain("This is version 2.0 of the Open Government Licence – Canada.");
    expect(html).toContain(
      "This licence is governed by the laws of the jurisdiction in which the Information Provider has its principal place of business",
    );
    expect(html).toContain("No courts clause is stated in this licence.");
    expect(html).toContain("Legal proceedings related to this licence may only be brought in the courts of Ontario or the Federal Court of Canada.");
    expect(html).toContain("eight separate instruments");
    expect(html).not.toContain("OGL v3.0");
  });

  it("states the non-endorsement line, the share-alike notice and the refused ids", () => {
    expect(html).toContain(NON_ENDORSEMENT_NOTICE);
    expect(html).toContain("Share-alike");
    expect(html).toContain("CC-BY-SA-4.0");
    expect(html).toContain("Same-licence notice");
    expect(html).toContain("SEE_TERMS_OF_USE");
    expect(html).toContain("notspecified");
    expect(html).toContain("licence not stated");
    expect(html).toContain("not legal advice");
  });

  it("prints an explicit absence for conditions a dataset's licence does not carry", () => {
    expect(html).toContain("No share-alike condition in this licence.");
    expect(html).toContain("No non-endorsement condition in this licence.");
  });

  it("never prints a bare attribution string as the whole block", () => {
    const first = html.indexOf('id="wave1-01"');
    const next = html.indexOf('id="wave1-02"');
    expect(first).toBeGreaterThan(-1);
    expect(next).toBeGreaterThan(first);
    const card = html.slice(first, next);
    expect(card).toContain("Licence");
    expect(card).toContain("Attribution");
    expect(card).toContain("Non-endorsement");
    expect(card).toContain("Share-alike");
    expect(card).toContain("Changes");
  });

  it("has a clean `/corpus` entry on mint402.xyz and a link from the mint home page", () => {
    const config = readFileSync(join(import.meta.dirname, "..", "next.config.ts"), "utf8");
    expect(config).toContain('mintRewrite("/corpus", `${MINT_PREFIX}/corpus`)');
    const home = readFileSync(join(import.meta.dirname, "..", "src", "app", "mint", "page.tsx"), "utf8");
    expect(home).toContain('href="/mint/corpus"');
  });
});
