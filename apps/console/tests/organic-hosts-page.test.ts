import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import OrganicHostsPage from "@/app/market/organic-hosts/page";
import { ORGANIC_HOSTS } from "@/lib/organic-hosts";

/**
 * The rendered organic-host page (#1883).
 *
 * The table must show all three states and the channel where it exists, and a no-root host
 * must keep its status instead of reading as a quiet seller.
 */
const html = renderToStaticMarkup(createElement(OrganicHostsPage));

describe("the organic-host page", () => {
  it("renders one row per bar host, each with its state", () => {
    const rows = [...html.matchAll(/data-host="([^"]+)" data-reachability="([^"]+)"/g)];
    expect(rows).toHaveLength(ORGANIC_HOSTS.summary.hosts);
    expect(new Set(rows.map((m) => m[2]))).toEqual(new Set(["signal", "serves-no-signal", "no-root"]));
  });

  it("shows the channel where one exists, as a link", () => {
    const withMailto = ORGANIC_HOSTS.rows.find((row) => row.channels.includes("mailto"))!;
    expect(html).toContain(`href="mailto:`);
    expect(html).toContain(withMailto.host);
    const xRow = ORGANIC_HOSTS.rows.find((row) => row.channels.includes("x"))!;
    expect(html).toContain(`data-channel="x"`);
    expect(xRow.signals.find((s) => s.type === "x")!.value).toMatch(/^@/);
  });

  it("keeps a 404 root visible as a status", () => {
    expect(html).toContain("HTTP 404");
    expect(html).toContain('data-reachability="no-root"');
  });

  it("renders the summary figures from the view, not from typed numbers", () => {
    expect(html).toContain(`data-figure="organic.hosts"`);
    expect(html).toContain(String(ORGANIC_HOSTS.summary.hosts));
    expect(html).toContain("data-organic-groups");
  });
});
