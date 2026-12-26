import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import UnclaimedPricingPage from "@/app/unclaimed/page";
import {
  DATASET_CLASS_ORDER,
  DATASET_READ_DATE,
  DATASETS,
  TEXAS_DATASET,
  datasetAccessGaps,
} from "@/lib/unclaimed-datasets";
import manifest from "@/lib/unclaimed-datasets.generated.json";

/**
 * `/unclaimed` — Texas is a request-only dataset access class, not a second free observation (#1954).
 *
 * R857 (read 2026-12-24) measured `data.texas.gov 3un9-h9it` as a blobby view whose only blob is a
 * 1,112-byte README; the rows API answers 410, access is by email request with contact details,
 * what is sent is a zip of text files by report year refreshed during the first 7 working days of
 * each month, and the portal search is at ClaimItTexas.org. The registry row must state
 * `access_class: "request-only"` and the page must not turn it into a free file or a second free
 * observation.
 */
const html = renderToStaticMarkup(createElement(UnclaimedPricingPage));
const text = html
  .replace(/<script[\s\S]*?<\/script>/gi, " ")
  .replace(/<style[\s\S]*?<\/style>/gi, " ")
  .replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/gi, " ")
  .replace(/&amp;/gi, "&")
  .replace(/&ldquo;|&rdquo;|&quot;/gi, '"')
  .replace(/&rsquo;|&lsquo;|&#x27;|&apos;/gi, "'")
  .replace(/[\u2018\u2019]/g, "'")
  .replace(/[\u201c\u201d]/g, '"')
  .replace(/&mdash;|&ndash;/gi, "—")
  .replace(/\s+([,.;:!?])/g, "$1")
  .replace(/\s+/g, " ")
  .trim();

describe("/unclaimed — the Texas dataset registry row is request-only (R857, 2026-12-24)", () => {
  it("carries the R857 capture, dated 2026-12-24, with Texas as request-only", () => {
    expect(manifest.id).toBe("#1954");
    expect(DATASET_READ_DATE).toBe("2026-12-24");
    expect(DATASET_CLASS_ORDER).toEqual(["download", "api", "request-only", "search-only"]);
    expect(TEXAS_DATASET.state).toBe("TX");
    expect(TEXAS_DATASET.state_name).toBe("Texas");
    expect(TEXAS_DATASET.dataset).toBe("data.texas.gov 3un9-h9it");
    expect(TEXAS_DATASET.access_class).toBe("request-only");
    expect(DATASET_CLASS_ORDER).toContain(TEXAS_DATASET.access_class);
    expect(TEXAS_DATASET.read_date).toBe("2026-12-24");
    expect(TEXAS_DATASET.view_type).toBe("blobby");
    expect(TEXAS_DATASET.readme_only_blob).toBe(true);
    expect(TEXAS_DATASET.blob_filename).toBe("Unclaimed_Property_ReadMe.txt");
    expect(TEXAS_DATASET.blob_bytes).toBe(1112);
    expect(TEXAS_DATASET.rows_api_status).toContain("410");
    expect(TEXAS_DATASET.downloadable).toBe(false);
    expect(TEXAS_DATASET.row_count_downloadable).toBe(false);
    expect(TEXAS_DATASET.owner_columns_downloadable).toBe(false);
    expect(TEXAS_DATASET.free_observation).toBe(false);
    expect(TEXAS_DATASET.second_free_observation).toBe(false);
    expect(TEXAS_DATASET.request_email).toBe("up.dbrequests@cpa.texas.gov");
    expect(TEXAS_DATASET.required_contact_details).toEqual([
      "full contact name",
      "phone",
      "business name",
      "address",
      "TX PI licence (if applicable)",
    ]);
    expect(TEXAS_DATASET.delivery).toBe("zip of text files by report year");
    expect(TEXAS_DATASET.refresh).toMatch(/first 7 working days of each month/i);
    expect(TEXAS_DATASET.search_site).toBe("ClaimItTexas.org");
    expect(TEXAS_DATASET.search_url).toBe("https://claimittexas.org/");
    expect(TEXAS_DATASET.page_description).toContain("up.dbrequests@cpa.texas.gov");
    expect(TEXAS_DATASET.readme).toContain("FULL CONTACT NAME, PHONE NUMBER, BUSINESS NAME, FULL ADDRESS");
  });

  it("requires every registry row to state an access class, and reports a dropped or invented one", () => {
    expect(DATASETS.length).toBeGreaterThanOrEqual(1);
    expect(DATASETS.map((dataset) => dataset.state)).toContain("TX");
    expect(datasetAccessGaps(DATASETS)).toEqual([]);
    expect(datasetAccessGaps([{ ...TEXAS_DATASET, access_class: undefined }])).toEqual(["TX: no access_class"]);
    expect(datasetAccessGaps([{ ...TEXAS_DATASET, access_class: "free" as never }])).toEqual([
      'TX: access_class "free" is not one of download, api, request-only, search-only',
    ]);
  });

  it("renders the Texas row with data-texas-access-class=request-only and every R857 fact", () => {
    expect(html).toContain("data-dataset-registry");
    // The registry table reuses the state-table mobile card labels and keeps the dataset id on one line.
    expect(html).toContain('class="uqc-states"');
    expect(html).toContain('data-label="Dataset"');
    expect(html).toContain(".uqc table[data-dataset-registry] .uqc-state-url { white-space: nowrap; }");
    expect(html).toContain('data-state="TX"');
    expect(html).toContain('data-access-class="request-only"');
    expect(html).toContain('data-texas-access-class="request-only"');
    expect(html).toContain('data-read-date="2026-12-24"');
    expect(html).toContain("data-texas-request-only");

    expect(text).toContain("The dataset access registry: Texas is request-only");
    expect(text).toContain("Texas's data is request-only");
    expect(text).toContain("the portal search is at ClaimItTexas.org");
    expect(text).toContain("not a free file and not a second free observation");
    expect(text).toContain("blobby");
    expect(text).toContain("README-only blob");
    expect(text).toContain("Unclaimed_Property_ReadMe.txt");
    expect(text).toContain("1,112-byte README");
    expect(text).toContain("HTTP 410");
    expect(text).toContain("No row count or owner columns are downloadable");
    expect(text).toContain("up.dbrequests@cpa.texas.gov");
    expect(text).toContain("full contact name, phone, business name, address, TX PI licence (if applicable)");
    expect(text).toContain("zip of text files by report year");
    expect(text).toContain("during the first 7 working days of each month");
    expect(text).toContain("2026-12-24");
    expect(text).toContain("Chapter 1702, Texas Occupations Code");
  });

  it("never says Texas is a free file, a free download or a second free observation", () => {
    const clauses = text.split(/(?<=[.;!?])\s+/);
    const positive: string[] = [];
    for (const clause of clauses) {
      if (!/Texas|ClaimItTexas|3un9-h9it/i.test(clause)) continue;
      for (const match of clause.matchAll(/\bfree\b/gi)) {
        const before = clause.slice(0, match.index);
        if (!/\b(?:not|never|no|isn't|is not|neither)\b[^.;]{0,60}$/i.test(before)) positive.push(clause);
      }
    }
    expect(positive).toEqual([]);
    expect(text).not.toMatch(/Texas is a free file/i);
    expect(text).not.toMatch(/Texas is a second free observation/i);
    expect(text).not.toMatch(/Texas (?:has|offers|publishes|provides) (?:a )?free (?:file|download)/i);
    expect(text).not.toMatch(/download(?:able)? (?:the )?Texas (?:listing|dataset|file)/i);
  });
});
