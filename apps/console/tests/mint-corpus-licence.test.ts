import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import CorpusLicencePage from "@/app/mint/corpus/page";
import { CorpusDatasetCard } from "@/components/mint/CorpusDatasetCard";
import {
  ALLOWLIST,
  NON_ENDORSEMENT_NOTICE,
  NO_SUBLICENSE_NOTICE,
  PROVIDER_ATTRIBUTIONS,
  WAVE_ONE,
  attributionFor,
  buildLicenceBlock,
  corpusLicencePageData,
  allowlistEntry,
  nonEndorsementNoticeFor,
  shareAlikeNoticeFor,
  validateLicencePageData,
  type CorpusSource,
  type LicenceBlock,
  type ProviderAttributionsDoc,
} from "@/lib/mint/corpus-licence";

/**
 * #1303 / #1322 — the corpus licence page and its three-part licence block.
 *
 * The page's per-dataset facts are built by one rule from the committed allowlist and wave-one
 * corpus: attribution (provider statement when the portal has one, else the licence's standard
 * statement), the licence name and URL from the allowlist entry for the licence id, the changes
 * statement, the non-endorsement line when the licence carries that condition, and the share-alike
 * notice when it applies. #1322 locks the three parts: a bare attribution string is never the whole
 * block, the licence name/URL never comes from the portal's `license` text, and a test feeds a CC-BY
 * row and an OGL row through the builder.
 */

const plainText = (html: string): string => html.replace(/<[^>]+>/g, "");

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

  it("feeds a CC-BY row and an OGL row through the builder and carries the three licence parts", () => {
    const ccBySource = syntheticSource({
      id: "fixture-cc-by",
      portal: "data.ny.gov",
      engine: "Socrata",
      title: "Synthetic CC-BY Socrata dataset",
      url: "https://data.ny.gov/api/views/fixture/rows.csv?accessType=DOWNLOAD",
      dataset: {
        id: "fixture-cc-by",
        name: "fixture-cc-by",
        title: "Synthetic CC-BY Socrata dataset",
        metadataUrl: "https://data.ny.gov/api/views/fixture.json",
      },
      licence: {
        field: "licenseId",
        value: "CC-BY-4.0",
        // The portal's `license` field can be a pointer, not a licence (Chicago ydr8-5enu, R418).
        title: "See Terms of Use",
        fieldUrl: "https://data.ny.gov/api/views/fixture.json",
        readFrom: "catalogue_field",
        admitted: true,
        matchedId: "CC-BY-4.0",
        licenceLabel: "See Terms of Use",
      },
    });
    const oglSource = syntheticSource({
      id: "fixture-ogl",
      portal: "data.gov.uk",
      engine: "CKAN",
      title: "Synthetic OGL CKAN dataset",
      url: "https://data.gov.uk/dataset/fixture.csv",
      dataset: {
        id: "fixture-ogl",
        name: "fixture-ogl",
        title: "Synthetic OGL CKAN dataset",
        metadataUrl: "https://data.gov.uk/api/3/action/package_show?id=fixture-ogl",
      },
      licence: {
        field: "license_id",
        value: "uk-ogl",
        title: "See Terms of Use",
        fieldUrl: "https://data.gov.uk/api/3/action/package_show?id=fixture-ogl",
        readFrom: "catalogue_field",
        admitted: true,
        matchedId: "uk-ogl",
        licenceLabel: "See Terms of Use",
      },
    });
    const providerAttributions = {
      schema: 1,
      sources: {
        "fixture-cc-by": {
          portal: "data.ny.gov",
          engine: "Socrata",
          attribution: "City of Chicago",
          attributionLink: "http://www.cityofchicago.org",
          readAt: "2026-12-15",
        },
        "fixture-ogl": {
          portal: "data.gov.uk",
          engine: "CKAN",
          attribution: null,
          attributionLink: null,
          readAt: "2026-12-15",
        },
      },
    } as unknown as ProviderAttributionsDoc;

    const ccBy = buildLicenceBlock(ccBySource, { allowlist: ALLOWLIST, providerAttributions });
    expect(ccBy.attribution.source).toBe("provider");
    expect(ccBy.attribution.text).toBe("City of Chicago");
    expect(ccBy.attribution.providerLink).toBe("http://www.cityofchicago.org");
    expect(ccBy.licenceId).toBe("CC-BY-4.0");
    expect(ccBy.licenceLabel).toBe("Creative Commons Attribution 4.0");
    expect(ccBy.licenceLabel).not.toContain("See Terms of Use");
    expect(ccBy.licenceUrl).toBe("https://creativecommons.org/licenses/by/4.0/");
    expect(ccBy.changes).toContain("None");
    expect(ccBy.changes).toContain("does not alter the data");
    expect(ccBy.attribution.text).not.toBe("See Terms of Use");
    expect(ccBy.attribution.text).not.toBe(ccBy.licenceLabel);

    const ccByHtml = renderToStaticMarkup(createElement(CorpusDatasetCard, { block: ccBy }));
    expect(ccByHtml).toContain("Attribution");
    expect(ccByHtml).toContain("City of Chicago");
    expect(plainText(ccByHtml)).toContain("http://www.cityofchicago.org");
    expect(ccByHtml).toContain("CC-BY-4.0");
    expect(ccByHtml).toContain("Creative Commons Attribution 4.0");
    expect(ccByHtml).toContain('href="https://creativecommons.org/licenses/by/4.0/"');
    expect(plainText(ccByHtml)).toContain("https://creativecommons.org/licenses/by/4.0/");
    expect(ccByHtml).toContain("Changes");
    expect(ccByHtml).toContain("does not alter the data");
    expect(ccByHtml).not.toContain("See Terms of Use");

    const ogl = buildLicenceBlock(oglSource, { allowlist: ALLOWLIST, providerAttributions });
    expect(ogl.attribution.source).toBe("licence_standard");
    expect(ogl.attribution.required).toBe(true);
    expect(ogl.attribution.text).toBe(
      "Contains public sector information licensed under the Open Government Licence v3.0.",
    );
    expect(ogl.attribution.providerLink).toBeNull();
    expect(ogl.licenceId).toBe("uk-ogl");
    expect(ogl.licenceLabel).toBe("UK Open Government Licence");
    expect(ogl.licenceUrl).toBe("https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/");
    expect(ogl.changes).toContain("None");
    expect(ogl.changes).toContain("does not alter the data");

    const oglHtml = renderToStaticMarkup(createElement(CorpusDatasetCard, { block: ogl }));
    expect(oglHtml).toContain("Contains public sector information licensed under the Open Government Licence v3.0.");
    expect(oglHtml).toContain('href="https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/"');
    expect(plainText(oglHtml)).toContain("https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/");
    expect(oglHtml).toContain("UK Open Government Licence");
    expect(oglHtml).toContain("Changes");
    expect(oglHtml).toContain("does not alter the data");
  });

  it("does not repeat a licence id the label already names", () => {
    const block = blockFor("wave1-08");
    expect(block.licenceId).toBe("PDDL");
    expect(block.licenceLabel).toBe("Open Data Commons PDDL");
    const card = renderToStaticMarkup(createElement(CorpusDatasetCard, { block }));
    expect(plainText(card)).toContain("Open Data Commons PDDL");
    expect(plainText(card)).not.toMatch(/PDDL\s+PDDL/);
    expect(card).not.toContain("<code>PDDL</code>");
  });

  it("requires a structured licence_url for every admitted id whose licence requires attribution", () => {
    const missing = ALLOWLIST.admitted
      .filter((entry) => entry.conditions.attribution_required && !entry.licence_url)
      .map((entry) => entry.id);
    expect(missing).toEqual([]);
    for (const id of [
      "CC-BY-4.0",
      "cc-by",
      "qc-cc-by",
      "CC-BY-SA-4.0",
      "odc-by",
      "uk-ogl",
      "ca-ogl-lgo",
      "yk-oglyk",
      "ns-oglns",
      "nwt-tno",
      "ab-ogla",
      "bc-oglbc",
      "nb-oglnb",
    ]) {
      expect(allowlistEntry(id, ALLOWLIST)?.licence_url, id).toMatch(/^https?:\/\//);
    }
    const broken = structuredClone(ALLOWLIST);
    const ukOgl = broken.admitted.find((entry) => entry.id === "uk-ogl");
    if (!ukOgl) throw new Error("uk-ogl missing from allowlist");
    delete ukOgl.licence_url;
    const problems = validateLicencePageData(corpusLicencePageData({ allowlist: broken })).problems;
    expect(problems.some((problem) => problem.includes("uk-ogl") && problem.includes("no licence_url"))).toBe(true);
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
    for (const source of WAVE_ONE.sources) {
      expect(html).toContain(source.id);
      expect(html).toContain(source.title.replaceAll("&", "&amp;").replaceAll("'", "&#x27;"));
    }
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
    expect(card).toContain("does not alter the data");
    expect(card).toContain('href="https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/"');
    expect(plainText(card)).toContain("https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/");
  });

  it("has a clean `/corpus` entry on mint402.xyz and a link from the mint home page", () => {
    const config = readFileSync(join(import.meta.dirname, "..", "next.config.ts"), "utf8");
    expect(config).toContain('mintRewrite("/corpus", `${MINT_PREFIX}/corpus`)');
    const home = readFileSync(join(import.meta.dirname, "..", "src", "app", "mint", "page.tsx"), "utf8");
    expect(home).toContain('href="/mint/corpus"');
  });
});
