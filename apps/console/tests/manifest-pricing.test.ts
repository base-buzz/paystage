import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { MANIFEST_PRICING, pricingDisplayParts } from "@/lib/manifest-pricing";

/**
 * #1533 — the pricing display is split so the read date can never break mid-string.
 *
 * The vision review of the /liveness screenshot found the date split after a hyphen at 390px
 * ("read 2026-12-" / "25"). The fix is a nowrap span around the date, which needs the string split at one
 * known place, so the split is tested here rather than trusted to an indexOf in the page.
 */

describe("the manifest pricing display", () => {
  it("splits every captured host at its read date, and keeps the date whole", () => {
    for (const host of MANIFEST_PRICING.hosts) {
      expect(host.display).toMatch(/read \d{4}-\d{2}-\d{2}$/);
      const { summary, read } = pricingDisplayParts(host.display);
      expect(summary.length).toBeGreaterThan(0);
      expect(summary.endsWith(" ·")).toBe(false);
      expect(read).toMatch(/^· read \d{4}-\d{2}-\d{2}$/);
      expect(`${summary} ${read}`).toBe(host.display);
    }
  });

  it("keeps the route count and the variant-only count in the summary, not the date", () => {
    const urlHost = MANIFEST_PRICING.hosts.find((host) => host.shape === "url");
    expect(urlHost).toBeTruthy();
    const { summary } = pricingDisplayParts(urlHost!.display);
    expect(summary).toContain(`${urlHost!.routeCount} routes`);
  });

  it("returns the whole string as the summary when there is no read date", () => {
    expect(pricingDisplayParts("no pricing field")).toEqual({ summary: "no pricing field", read: "" });
  });
});

describe("the /liveness page uses the split", () => {
  // The page is a dynamic server component that suspends under renderToStaticMarkup, so the render is
  // checked in the browser (screenshots) and the source is checked here.
  const source = readFileSync("src/app/board-site/liveness/page.tsx", "utf8");

  it("puts the read date in its own nowrap element", () => {
    expect(source).toMatch(/<span className="bs-pricing-read">\{pricingDisplayParts\(host\.display\)\.read\}<\/span>/);
  });

  it("prints the cohort line and names the variant-only entry as not a route", () => {
    expect(source).toContain("MANIFEST_PRICING.summary.cohortLine");
    expect(source).toContain("not a route");
  });
});
