import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PaidFreePanel } from "@/components/board-site/PaidFreePanel";
import {
  PAID_FREE_CAPTURE,
  PAID_FREE_HOSTS,
  paidFreeCohortLine,
  paidFreeFlagLabel,
  paidFreeHostFor,
  paidFreeManifestTotal,
  paidFreeOverlapPaths,
  paidFreeReadDate,
  paidFreeSourcesLine,
  paidFreeStatusLabel,
  paidFreeSummaryLine,
  readPaidFreeCapture,
  summarizePaidFreeHosts,
  type PaidFreeHost,
} from "@/lib/host-paid-free";

/**
 * #1535 — the free list stays separate from the paid `resources[]`.
 *
 * The capture is the 2026-12-17 read of the 8 manifests that declare a `free*` field: paid 143,
 * free 35, overlap 0. These cases pin the counts, the "free is not the complement of paid" property,
 * the contradiction refusal and the rendered page's two separate lists.
 */
const R510_HOSTS: Array<[string, number, number, string, string]> = [
  ["trust.ioconnex.dev", 19, 12, "manifest resources[]", "manifest free_endpoints[]"],
  ["vaunt-dispatch-production.up.railway.app", 20, 5, "manifest resources[]", "manifest free[]"],
  ["api.moltrust.ch", 12, 3, "manifest endpoints[]", "manifest free[]"],
  ["x402-defi-yield-finder.yieldagent.workers.dev", 1, 3, "manifest endpoints[]", "manifest free[]"],
  ["x402-endpoint-checker.yieldagent.workers.dev", 1, 3, "manifest endpoints[]", "manifest free[]"],
  ["recipients-paywall.onrender.com", 10, 7, "manifest resources[]", "manifest free[]"],
  ["api.alaserver.com.br", 2, 2, "manifest endpoints[]", "manifest free[]"],
  ["api.quantoracle.dev", 78, 0, "manifest resources[]", "manifest freeTier (prose rate limit, not routes)"],
];

const textOf = (html: string): string => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const html = renderToStaticMarkup(createElement(PaidFreePanel));

describe("#1535 the free list is kept separate from the paid resources[]", () => {
  it("pins the 8-host capture: paid 143, free 35, overlap 0, read 2026-12-17", () => {
    expect(paidFreeReadDate()).toBe("2026-12-17");
    expect(paidFreeManifestTotal()).toBe(342);
    const totals = summarizePaidFreeHosts();
    expect(totals).toMatchObject({
      hosts: 8,
      paid: 143,
      free: 35,
      overlap: 0,
      withFree: 7,
      withRateLimitProse: 1,
      contradictions: 0,
    });
    expect(paidFreeCohortLine()).toBe("8 of 342 manifests declare a free list · 8 hosts, 0 overlap · read 2026-12-17");
    expect(PAID_FREE_CAPTURE.summary).toMatchObject({ hosts: 8, paidRoutes: 143, freeRoutes: 35, overlapRoutes: 0 });
  });

  it("each host states paid N · free M · overlap 0 with each list's own source", () => {
    for (const [host, paid, free, paidSource, freeSource] of R510_HOSTS) {
      const record = paidFreeHostFor(host);
      expect(record, host).not.toBeNull();
      expect(paidFreeSummaryLine(record!), `${host} summary`).toBe(`paid ${paid} · free ${free} · overlap 0`);
      expect(record!.paidCount).toBe(paid);
      expect(record!.freeCount).toBe(free);
      expect(record!.paidSource).toBe(paidSource);
      expect(record!.freeSource).toBe(freeSource);
      expect(paidFreeSourcesLine(record!)).toContain(`paid source: ${paidSource}`);
      expect(paidFreeSourcesLine(record!)).toContain(`free source: ${freeSource}`);
      expect(paidFreeStatusLabel(record!)).toBe("separate");
      expect(paidFreeOverlapPaths(record!)).toEqual([]);
    }
  });

  it("the free list is neither a subset nor the complement of the paid list", () => {
    const trust = paidFreeHostFor("trust.ioconnex.dev")!;
    const paid = new Set(trust.paid.map((route) => route.path));
    const free = new Set(trust.free.map((route) => route.path));
    // not a subset: some free paths are not paid
    expect([...free].some((path) => !paid.has(path))).toBe(true);
    // not a complement: no free path is paid, and a paid path is not free just because it is not declared
    expect([...free].filter((path) => paid.has(path))).toEqual([]);
    for (const path of ["/health", "/legal/terms", "/reputation/challenge"]) {
      expect(free.has(path), `${path} is declared free`).toBe(true);
      expect(paid.has(path), `${path} is not in resources[]`).toBe(false);
    }
    expect(paid.has("/credential/issue")).toBe(true);
    expect(free.has("/credential/issue")).toBe(false);
  });

  it("reads a prose freeTier as a rate limit, not as routes", () => {
    const quantoracle = paidFreeHostFor("api.quantoracle.dev")!;
    expect(quantoracle.freeCount).toBe(0);
    expect(quantoracle.rateLimit).toHaveLength(1);
    expect(quantoracle.rateLimit[0].text).toBe("1,000 calls/IP/day, no API key");
    expect(quantoracle.free).toEqual([]);
  });

  it("refuses a capture whose overlap is not kept in both lists and flagged", () => {
    const bad = structuredClone(PAID_FREE_CAPTURE) as unknown as { hosts: PaidFreeHost[] };
    const host = bad.hosts[0];
    host.overlapCount = 1;
    host.label = `paid ${host.paidCount} · free ${host.freeCount} · overlap 1`;
    host.status = "contradiction";
    host.overlap = [{ path: host.free[0].path }];
    expect(() => readPaidFreeCapture(bad)).toThrow(/overlap .* is not kept in both lists/);
    host.paid.push({ method: "GET", path: host.free[0].path });
    expect(() => readPaidFreeCapture(bad)).toThrow(/is not flagged/);
    host.flags.push({ type: "paid-free-overlap", path: host.free[0].path });
    expect(readPaidFreeCapture(bad).hosts[0].overlapCount).toBe(1);
  });

  it("labels the flags in words a reader can act on", () => {
    expect(paidFreeFlagLabel({ type: "paid-free-overlap" })).toBe("in both lists");
    expect(paidFreeFlagLabel({ type: "free-route-answers-402" })).toBe("declared free · answers 402");
  });

  it("renders two separate lists per host, the summary, the sources and the dated cohort line", () => {
    const page = textOf(html);
    expect(html).toContain("data-paid-free-panel");
    expect(html).toContain("data-paid-free-cohort");
    expect(page).toContain("8 of 342 manifests declare a free list · 8 hosts, 0 overlap · read 2026-12-17");
    expect(page).toContain("paid 19 · free 12 · overlap 0");
    expect(page).toContain("paid source: manifest resources[]");
    expect(page).toContain("free source: manifest free_endpoints[]");
    expect(page).toContain("Free is not");
    expect(page).toContain("Rate limit, not routes:");
    for (const host of PAID_FREE_HOSTS) {
      expect(html).toContain(`data-host-paid-free="${host.host}"`);
      expect(html).toContain(`data-paid-free-overlap="${host.overlapCount}"`);
      expect(html).toContain(`data-paid-free-list="paid"`);
      expect(html).toContain(`data-paid-free-list="free"`);
    }
    expect(html.match(/data-paid-free-list="paid"/g)).toHaveLength(PAID_FREE_HOSTS.length);
    expect(html.match(/data-paid-free-list="free"/g)).toHaveLength(PAID_FREE_HOSTS.length);
    expect(page).toContain("143 paid routes");
    expect(page).toContain("35 free routes");
    expect(page).toContain("0 in both lists");
  });
});
