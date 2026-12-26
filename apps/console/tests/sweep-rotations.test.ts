/**
 * #1137 (paystage half) — the payee surface prints the derived rotation line, and the guard
 * refuses a new-payer correction factor at zero rotations.
 *
 * The row expected `rotations observed: 0` from the ops 2026-12-05 → 2026-12-06 pair. Paystage's
 * committed pair is 2026-12-06 → 2026-12-19 and it does contain rotations, so the rendered line is
 * asserted against the re-derived record, never against the expected 0. The zero case is tested on
 * the formatter and the guard with a synthetic record.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { MarketSupplyPanel } from "@/components/MarketSupplyPanel";
import type { MarketSupplyRow } from "@/lib/market-demand";
import {
  SWEEP_ROTATIONS,
  newPayerCorrectionAllowed,
  newPayerCorrectionRefusal,
  rotationSpan,
  type SweepRotationRecord,
} from "@/lib/sweep-rotations";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

function supply(run_date: string, overrides: Partial<MarketSupplyRow> = {}): MarketSupplyRow {
  return {
    run_date,
    resources: 500,
    accepts: 100,
    payees: 2,
    hosts: 12,
    top_payees: [{ payee: "0xa", accepts: 30, resources: 30, hosts: 2 }],
    payee_set: ["0xa", "0xb"],
    ...overrides,
  };
}

describe("the payee surface carries the sweep rotation line", () => {
  it("renders the derived count, the dates and the denominator on the payee block", () => {
    const markup = renderToStaticMarkup(
      createElement(MarketSupplyPanel, { rows: [supply("2026-12-19")], reason: null }),
    );
    expect(SWEEP_ROTATIONS.rotationsObserved).toBe(55);
    expect(SWEEP_ROTATIONS.caseOnlyRotations).toBe(13);
    expect(SWEEP_ROTATIONS.hostsCompared).toBe(3420);
    expect(markup).toContain("rotations observed: 55");
    expect(markup).toContain("3,420 hosts with a decoded payTo in both sweeps");
    expect(markup).toContain("2026-12-06 → 2026-12-19");
    expect(markup).toContain('data-payee-rotations="55"');
    expect(markup).toContain('data-payee-rotation-hosts="3420"');
    expect(markup).toContain('data-payee-rotation-pair="2026-12-06→2026-12-19"');
    expect(markup).toContain("an add is not a rotation");
    expect(markup).toContain("a host with a null payTo in either sweep is a coverage change");
    expect(markup).toContain("13 of the 55 differing payTo strings are the same EVM address re-cased");
    expect(markup).toContain("Retained dated sweeps: 2026-12-06, 2026-12-19");
  });

  it("keeps #1124's set/observation wording and never labels a payee new", () => {
    const markup = renderToStaticMarkup(
      createElement(MarketSupplyPanel, {
        rows: [supply("2026-12-18", { payees: 1, payee_set: ["0xa"] }), supply("2026-12-19")],
        reason: null,
      }),
    );
    expect(markup).toContain("Payee turnover");
    expect(markup).toContain("First observed 2026-12-19");
    expect(markup).not.toMatch(/\bnew pay(?:ee|er)s?\b/i);
    expect(markup).not.toMatch(/\bGone\b/);
    // The row's literal phrase predates #1124; the surface avoids "new" instead of relabelling.
    expect(markup).not.toContain("seen earliest in our window");
  });
});

describe("the new-payer correction guard", () => {
  it("refuses a factor while rotations are 0 and permits it once one is observed", () => {
    const zero: SweepRotationRecord = {
      ...SWEEP_ROTATIONS,
      rotationsObserved: 0,
      caseOnlyRotations: 0,
      newPayerCorrection: {
        allowed: false,
        reason: "refused: 0 rotations observed — a new-payer correction factor is a multiplier on market size and has no observed payee change to calibrate it",
      },
    };
    expect(newPayerCorrectionAllowed(zero)).toBe(false);
    expect(newPayerCorrectionRefusal(zero)).toMatch(/refused: 0 rotations observed/);
    expect(newPayerCorrectionAllowed(SWEEP_ROTATIONS)).toBe(true);
    expect(newPayerCorrectionRefusal(SWEEP_ROTATIONS)).toBeNull();
    expect(rotationSpan()).toBe("2026-12-06 → 2026-12-19");
  });

  it("publishes no correction-factor constant in the payee code, so nothing multiplies a payee count", () => {
    const sources = [
      readFileSync(join(ROOT, "apps/console/src/lib/market-series.ts"), "utf8"),
      readFileSync(join(ROOT, "apps/console/src/lib/market-demand.ts"), "utf8"),
      readFileSync(join(ROOT, "apps/console/src/components/MarketSupplyPanel.tsx"), "utf8"),
    ].join("\n");
    expect(sources).not.toMatch(/\b(?:NEW|UNSEEN)_?PAY(?:ER|EE)S?[_-]?(?:CORRECTION|FACTOR|MULTIPLIER|UPLIFT)\b/);
    expect(sources).not.toMatch(/\b(?:new|unseen)(?:Payer|Payee)s?(?:Correction|Factor|Multiplier|Uplift)\b/);
    expect(sources).not.toMatch(/\b(?:apply|use|multiply)\s+(?:a\s+|the\s+)?new[- ]pay(?:er|ee)[- ](?:correction|factor|multiplier|uplift)/i);
  });
});
