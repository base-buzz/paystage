import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import MintPolicyPage from "@/app/mint/policy/page";
import MintReportPage from "@/app/mint/report/page";
import { ABUSE_FALLBACK_EMAIL, ABUSE_QUEUE_NAME } from "@/lib/mint/report";
import { MINT_TERMS_HASH, MINT_TERMS_TEXT, MINT_TERMS_VERSION } from "@/lib/mint/terms";

describe("the mint402 policy page", () => {
  const html = renderToStaticMarkup(createElement(MintPolicyPage));

  it("states what is and is not verified and keeps quality separate from legality", () => {
    expect(html).toContain("We wrap what you give us");
    expect(html).toContain("What we do verify");
    expect(html).toContain("What we do not verify");
    expect(html).toContain("Quality stays the market");
    expect(html).toContain("Legality is not a market question.");
    expect(html).toContain("no review queue, no approval step and no ranking");
    expect(html).toContain("source: seller-declared");
  });

  it("publishes the named queue, the response time and the named human decision", () => {
    expect(html).toContain(ABUSE_QUEUE_NAME);
    expect(html).toContain("4 hours");
    expect(html).toContain("3 days");
    expect(html).toContain("allowlisted operator on the project team");
    expect(html).toContain("no model is asked to judge the content");
    expect(html).toContain(ABUSE_FALLBACK_EMAIL);
  });

  it("renders the exact terms version and hash the mint records", () => {
    expect(html).toContain(MINT_TERMS_VERSION);
    // Break opportunities are `<wbr>` hints; the value a reader copies is still the whole hash.
    expect(html.replace(/<wbr\s*\/?>/g, "")).toContain(MINT_TERMS_HASH);
    expect(html).toContain(MINT_TERMS_TEXT.split("\n")[0]);
  });
});

describe("the mint402 report page", () => {
  const html = renderToStaticMarkup(createElement(MintReportPage));

  it("names the queue, the response windows and has the form fields", () => {
    expect(html).toContain(ABUSE_QUEUE_NAME);
    expect(html).toContain("4 hours");
    expect(html).toContain("3 days");
    expect(html).toContain("report-endpoint");
    expect(html).toContain("report-category");
    expect(html).toContain("report-detail");
  });
});
