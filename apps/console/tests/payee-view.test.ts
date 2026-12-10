import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PayeeMarketPage from "@/app/market/payees/page";
import {
  PAYEE_VIEW,
  payeeViewCutSentence,
  payeeViewHeadlineSentence,
  payeeViewPopulationSentence,
  payeeViewUnitSentence,
} from "@/lib/payee-view";

/**
 * #942 — the payee view is derived from the committed capture, not typed into the page.
 *
 * The capture is `scripts/fixtures/supply/2026-12-05.json.gz`, the same bytes the generator reads.
 * This test groups the raw rows itself and compares every published concentration figure to that
 * independent pass. If someone edits `payee-view.generated.json` (or the page's sentences) without
 * the capture changing, the mismatch is red.
 */
const CAPTURE_URL = new URL("../../../scripts/fixtures/supply/2026-12-05.json.gz", import.meta.url);
const CAPTURE_BYTES = readFileSync(fileURLToPath(CAPTURE_URL));
const CAPTURE = JSON.parse(gunzipSync(CAPTURE_BYTES).toString("utf8"));

type CaptureRow = { payee?: string; resource?: string };

const round4 = (value: number) => Math.round(value * 10000) / 10000;

function reDerive() {
  const perPayee = new Map<string, { accepts: number; hosts: Set<string> }>();
  for (const row of CAPTURE.items as CaptureRow[]) {
    const payee = String(row.payee ?? "").trim().toLowerCase();
    if (payee === "") continue;
    let host: string | null = null;
    try {
      host = row.resource ? new URL(row.resource).host : null;
    } catch {
      host = null;
    }
    const entry = perPayee.get(payee) ?? { accepts: 0, hosts: new Set<string>() };
    entry.accepts += 1;
    if (host !== null) entry.hosts.add(host);
    perPayee.set(payee, entry);
  }
  const rows = [...perPayee.entries()]
    .map(([address, entry]) => ({ address, accepts: entry.accepts, hosts: entry.hosts.size }))
    .sort((a, b) => b.accepts - a.accepts || a.address.localeCompare(b.address));
  const total = CAPTURE.items.length;
  const cut = (n: number) => {
    const selected = rows.slice(0, n);
    const accepts = selected.reduce((sum, row) => sum + row.accepts, 0);
    return { payees: selected.length, accepts, share: round4(accepts / total) };
  };
  const multiHost = rows.filter((row) => row.hosts >= 2);
  return {
    total,
    payees: rows.length,
    rawStrings: new Set((CAPTURE.items as CaptureRow[]).map((row) => String(row.payee ?? "").trim())).size,
    cuts: new Map([10, 50, 100, 308].map((n) => [n, cut(n)])),
    multiHostPayees: multiHost.length,
    multiHostShare: round4(multiHost.reduce((sum, row) => sum + row.accepts, 0) / total),
    top: rows[0],
  };
}

const derived = reDerive();
const cut308 = derived.cuts.get(308);

describe("#942 the published concentration re-derives from the capture", () => {
  it("is bound to the committed capture bytes", () => {
    expect(PAYEE_VIEW.capture.file).toBe("scripts/fixtures/supply/2026-12-05.json.gz");
    expect(PAYEE_VIEW.capture.sha256).toBe(createHash("sha256").update(CAPTURE_BYTES).digest("hex"));
    expect(PAYEE_VIEW.capture.measuredAt).toBe(CAPTURE.measured_at);
    expect(PAYEE_VIEW.capture.date).toBe("2026-12-05");
  });

  it("re-derives the payee count, raw-string gap and accept total", () => {
    expect(derived.payees).toBe(1573);
    expect(PAYEE_VIEW.concentration.population).toBe(derived.payees);
    expect(PAYEE_VIEW.capture.payees).toBe(derived.payees);
    expect(PAYEE_VIEW.capture.rawPayeeStrings).toBe(derived.rawStrings);
    expect(PAYEE_VIEW.capture.caseOnlyDuplicates).toBe(derived.rawStrings - derived.payees);
    expect(PAYEE_VIEW.concentration.totalAccepts).toBe(derived.total);
    expect(PAYEE_VIEW.concentration.totalAccepts).toBe(29085);
  });

  it("re-derives every published cut, including the row's 308", () => {
    expect(PAYEE_VIEW.concentration.cuts.map((row) => row.requested)).toEqual([10, 50, 100, 308]);
    for (const cut of PAYEE_VIEW.concentration.cuts) {
      const expected = derived.cuts.get(cut.requested);
      expect(expected).toBeDefined();
      expect(cut.payees).toBe(expected?.payees);
      expect(cut.accepts).toBe(expected?.accepts);
      expect(cut.share).toBeCloseTo(expected?.share ?? -1, 4);
    }
    expect(PAYEE_VIEW.concentration.cuts.find((row) => row.requested === 308)?.share).toBeCloseTo(0.9032, 4);
  });

  it("re-derives the multi-host cohort and the largest payee", () => {
    expect(PAYEE_VIEW.multiHost.payees).toBe(derived.multiHostPayees);
    expect(PAYEE_VIEW.multiHost.share).toBeCloseTo(derived.multiHostShare, 4);
    expect(PAYEE_VIEW.concentration.top[0]?.address).toBe(derived.top?.address);
    expect(PAYEE_VIEW.concentration.top[0]?.accepts).toBe(derived.top?.accepts);
    expect(PAYEE_VIEW.concentration.top[0]?.share).toBeCloseTo((derived.top?.accepts ?? 0) / derived.total, 4);
  });
});

describe("#942 the row's 308/83% headline is tested, not printed", () => {
  it("marks the claim corrected because neither number is reproduced", () => {
    expect(PAYEE_VIEW.headline.claimed.operators).toBe(308);
    expect(PAYEE_VIEW.headline.claimed.share).toBe(0.83);
    expect(PAYEE_VIEW.headline.verdict).toBe("corrected");
    expect(PAYEE_VIEW.headline.derived.distinctPayees).toBe(derived.payees);
    expect(PAYEE_VIEW.headline.derived.multiHostPayees).toBe(derived.multiHostPayees);
    expect(PAYEE_VIEW.headline.derived.top308Payees).toBe(308);
    expect(PAYEE_VIEW.headline.derived.top308Share).toBeCloseTo(cut308?.share ?? -1, 4);
    expect(PAYEE_VIEW.headline.derived.multiHostPayees).not.toBe(PAYEE_VIEW.headline.claimed.operators);
    expect(PAYEE_VIEW.headline.derived.top308Share).not.toBeCloseTo(PAYEE_VIEW.headline.claimed.share, 2);
  });

  it("states the unit as atomic, the measure as rows, and volume as not measured", () => {
    expect(PAYEE_VIEW.unit.field).toBe("amount");
    expect(PAYEE_VIEW.unit.measure).toBe("share of accepts (rows)");
    expect(PAYEE_VIEW.unit.volumeMeasured).toBe(false);
    expect(PAYEE_VIEW.unit.decimalsInCapture).toBe(false);
    expect(PAYEE_VIEW.unit.distinctAssets).toBeGreaterThan(1);
    expect(PAYEE_VIEW.unit.reason).toContain("1e6");
    expect(PAYEE_VIEW.unit.reason).toContain("4.88e29");
  });
});

describe("#942 the page renders the derived strings", () => {
  const html = renderToStaticMarkup(createElement(PayeeMarketPage));
  const text = html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

  it("prints the population and capture date", () => {
    expect(text).toContain("1,573 distinct payees");
    expect(text).toContain("2026-12-05");
    expect(text).toContain(payeeViewPopulationSentence());
  });

  it("prints the unit and refuses a dollar total", () => {
    expect(text).toContain("The amount field is not a dollar figure");
    expect(text).toContain("atomic units");
    expect(text).toContain("not measurable from this capture");
    expect(text).toContain(payeeViewUnitSentence());
  });

  it("prints each cut and the 308 cut sentence", () => {
    for (const cut of PAYEE_VIEW.concentration.cuts) {
      expect(text).toContain(`top ${cut.requested.toLocaleString("en-US")}`);
      expect(text).toContain(`${(cut.share * 100).toFixed(2)}%`);
    }
    const cut308 = PAYEE_VIEW.concentration.cuts.find((cut) => cut.requested === 308);
    expect(cut308).toBeDefined();
    expect(text).toContain(payeeViewCutSentence(cut308 ?? PAYEE_VIEW.concentration.cuts[0]));
    expect(text).toContain("90.32%");
  });

  it("prints the headline as corrected, with the claimed and derived values", () => {
    expect(text).toContain("The row's headline claims 308 operators, 83% of volume");
    expect(text).toContain("corrected here, not confirmed");
    expect(text).toContain(payeeViewHeadlineSentence());
  });
});
