import { existsSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/**
 * #1023 — `/lab`'s Permit2 panel quotes the committed scan file, and nothing else.
 *
 * The assertions are deliberately independent of `buildPermit2View`: this file reads
 * `docs/state/permit2-usage.json` itself, recomputes the two lines from its fields, and
 * compares them with the text the page actually rendered. A hard-coded figure, a stale
 * figure, or a dropped window fails here even if the module and the page agree with each
 * other.
 *
 * The absent/window-missing cases are exercised through the same presentational component
 * the page uses, so "not scanned" is a rendered property rather than a helper's return
 * value. The file-existence assertion makes deleting the scan file fail the suite instead
 * of silently turning the panel into a blank.
 */

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase", () => ({
  selectRowsStrict: async () => ({ ok: true, rows: [] }),
}));

import LabPage from "@/app/lab/page";
import { Permit2Panel } from "@/components/Permit2Panel";
import {
  buildPermit2View,
  PERMIT2_METHOD,
  PERMIT2_SCAN_URL,
} from "@/lib/lab-market";

const DATA_URL = new URL("../../../docs/state/permit2-usage.json", import.meta.url);
const fmt = (value: number) => value.toLocaleString("en-US");

function panelLine(html: string, marker: string): string {
  const at = html.indexOf(marker);
  expect(at).toBeGreaterThan(-1);
  const open = html.indexOf(">", at);
  const close = html.indexOf("</p>", open);
  expect(open).toBeGreaterThan(at);
  expect(close).toBeGreaterThan(open);
  return html
    .slice(open + 1, close)
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#x27;", "'");
}

type Scan = {
  permitCount?: number;
  firstCodeBlock?: number;
  lastScannedBlock?: number;
  updatedAt?: string;
  control?: {
    fromBlock?: number;
    toBlock?: number;
    permits?: number;
    distinctSpenders?: number;
    usdcPermits?: number;
    usdcUnlimited?: number;
    usdcAboveOneUsdc?: number;
    checkedAt?: string;
  } | null;
};

const raw = JSON.parse(readFileSync(DATA_URL, "utf8")) as Scan;

describe("the committed scan file", () => {
  it("exists and carries both windows and the USDC breakdown", () => {
    expect(existsSync(DATA_URL)).toBe(true);
    expect(Number.isSafeInteger(raw.permitCount)).toBe(true);
    expect(Number.isSafeInteger(raw.firstCodeBlock)).toBe(true);
    expect(Number.isSafeInteger(raw.lastScannedBlock)).toBe(true);
    expect(typeof raw.updatedAt).toBe("string");
    expect(Number.isSafeInteger(raw.control?.usdcPermits)).toBe(true);
    expect(Number.isSafeInteger(raw.control?.usdcUnlimited)).toBe(true);
    expect(Number.isSafeInteger(raw.control?.fromBlock)).toBe(true);
    expect(Number.isSafeInteger(raw.control?.toBlock)).toBe(true);
  });
});

describe("/lab renders the figures the scan file records, each with its window and scan date", () => {
  it("prints the x402 count and the market count as the JSON's own numbers", async () => {
    const html = renderToStaticMarkup(await LabPage());

    const count = raw.permitCount as number;
    const fromBlock = raw.firstCodeBlock as number;
    const toBlock = raw.lastScannedBlock as number;
    const date = String(raw.updatedAt).slice(0, 10);
    const expectedX402 =
      `x402 proxied settlements: ${fmt(count)} — blocks ${fmt(fromBlock)}..${fmt(toBlock)}, scanned ${date}`;
    expect(panelLine(html, "data-lab-permit2-x402")).toBe(expectedX402);

    const control = raw.control as NonNullable<Scan["control"]>;
    const permits = control.usdcPermits as number;
    const unlimited = control.usdcUnlimited as number;
    const percent = ((unlimited / permits) * 100).toFixed(1);
    const expectedMarket =
      `USDC Permit2 permits: ${fmt(permits)}, unlimited ${fmt(unlimited)} (${percent}%) — blocks ` +
      `${fmt(control.fromBlock as number)}..${fmt(control.toBlock as number)}, scanned ${date}`;
    expect(panelLine(html, "data-lab-permit2-market")).toBe(expectedMarket);
  });

  it("links the scan file and the method", async () => {
    const html = renderToStaticMarkup(await LabPage());
    expect(html).toContain(`href="${PERMIT2_SCAN_URL}"`);
    expect(html).toContain('href="#permit2-method"');
    // The method sentence contains `>`; React escapes it, so compare the escaped form's stable prefix.
    expect(html).toContain("Counts are Permit(address,address,address,uint160,uint48,uint48) logs on Permit2");
    expect(html).toContain("above 1 USDC is amount &gt; 1,000,000 atomic units");
  });

  it("keeps each figure inside the panel section with its date", async () => {
    const html = renderToStaticMarkup(await LabPage());
    const date = String(raw.updatedAt).slice(0, 10);
    const x = panelLine(html, "data-lab-permit2-x402");
    const m = panelLine(html, "data-lab-permit2-market");
    expect(x).toContain(`blocks ${fmt(raw.firstCodeBlock as number)}..${fmt(raw.lastScannedBlock as number)}`);
    expect(x).toContain(`scanned ${date}`);
    expect(m).toContain(`blocks ${fmt(raw.control?.fromBlock as number)}..${fmt(raw.control?.toBlock as number)}`);
    expect(m).toContain(`scanned ${date}`);
  });
});

describe("absent data is 'not scanned', never 0", () => {
  it("renders not scanned for both figures when the scan file is absent", () => {
    const html = renderToStaticMarkup(
      createElement(Permit2Panel, { view: buildPermit2View(null) }),
    );
    const x = panelLine(html, "data-lab-permit2-x402");
    const m = panelLine(html, "data-lab-permit2-market");
    expect(x).toBe("x402 proxied settlements: not scanned — the scan file is absent");
    expect(m).toBe("USDC Permit2 permits: not scanned — the scan file is absent");
    expect(x).not.toContain(": 0");
    expect(m).not.toContain(": 0");
  });

  it("renders not scanned when a window is missing, even if a count is present", () => {
    const view = buildPermit2View({
      permitCount: 0,
      updatedAt: "2026-12-13T03:06:49.926Z",
      control: { permits: 456 },
    });
    const html = renderToStaticMarkup(createElement(Permit2Panel, { view }));
    const x = panelLine(html, "data-lab-permit2-x402");
    const m = panelLine(html, "data-lab-permit2-market");
    expect(x).toContain("not scanned");
    expect(x).toContain("window is missing");
    expect(x).not.toContain("blocks");
    expect(m).toContain("not scanned");
    expect(m).not.toContain("blocks");
  });

  it("renders not scanned for the market figure when the control has no USDC breakdown", () => {
    const view = buildPermit2View({
      permitCount: 0,
      firstCodeBlock: 56_029_754,
      lastScannedBlock: 56_279_753,
      updatedAt: "2026-12-13T03:06:49.926Z",
      control: { fromBlock: 69_654_167, toBlock: 69_704_166, permits: 456, distinctSpenders: 13 },
    });
    const html = renderToStaticMarkup(createElement(Permit2Panel, { view }));
    expect(panelLine(html, "data-lab-permit2-market")).toContain("not scanned");
    expect(panelLine(html, "data-lab-permit2-market")).not.toContain("unlimited 0");
  });

  it("renders not scanned for both figures when the scan date is missing", () => {
    const view = buildPermit2View({ permitCount: 0, firstCodeBlock: 1, lastScannedBlock: 2 });
    const html = renderToStaticMarkup(createElement(Permit2Panel, { view }));
    expect(panelLine(html, "data-lab-permit2-x402")).toContain("not scanned");
    expect(panelLine(html, "data-lab-permit2-market")).toContain("not scanned");
  });
});

describe("a real zero is a measurement and is printed as 0", () => {
  it("prints 0 for the x402 count when the window and scan date are present", () => {
    const view = buildPermit2View({
      permitCount: 0,
      firstCodeBlock: 56_029_754,
      lastScannedBlock: 56_279_753,
      updatedAt: "2026-12-13T03:06:49.926Z",
      control: {
        fromBlock: 69_654_167,
        toBlock: 69_704_166,
        usdcPermits: 82,
        usdcUnlimited: 58,
        usdcAboveOneUsdc: 68,
      },
    });
    const html = renderToStaticMarkup(createElement(Permit2Panel, { view }));
    expect(panelLine(html, "data-lab-permit2-x402")).toBe(
      "x402 proxied settlements: 0 — blocks 56,029,754..56,279,753, scanned 2026-12-13",
    );
  });
});
