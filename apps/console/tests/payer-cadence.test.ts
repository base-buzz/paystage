import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PayerCadenceFigures } from "@/components/board-site/PayerCadenceFigures";
import {
  CADENCE_CLASSES,
  CLASS_LABELS,
  MACHINE_CADENCE_SENTENCE,
  PAYER_CADENCE,
  cadenceBesideCount,
  cadenceHeadline,
  fleetPayees,
  readPayerCadence,
} from "@/lib/payer-cadence";

const AX1 = "0x7284d41b5b852f2bd4c99bdf95043d84452d299c";

function textOf(fragment: string): string {
  return fragment
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * #1823 / R756 — a scheduled fleet is counted in calls, not as independent customers.
 *
 * The properties that make the cadence class publishable:
 *
 *  1. the committed artifact validates on read, and a class row whose label is not the measured
 *     label throws rather than rendering a class we did not measure;
 *  2. the fleet is `scheduled` (machine cadence) and its count is 192 wallets × 26,352 calls,
 *     never 192 independent customers;
 *  3. a pair with too few blocks is `unmeasured` and prints as a state, never as `0`;
 *  4. the panel renders the class, the calls and the window beside the payer count.
 */
describe("payer cadence beside the payer count", () => {
  it("reads the committed artifact and refuses a class whose label is not the measured one", () => {
    const cadence = readPayerCadence();
    expect(cadence.fleet.wallets_paying_both_on_the_grid).toBe(192);
    expect(cadence.fleet.calls_to_each).toBe(26352);
    expect(cadence.classes.scheduled.label).toBe(CLASS_LABELS.scheduled);
    const broken = JSON.parse(JSON.stringify(PAYER_CADENCE));
    broken.classes.scheduled.label = "independent customers";
    expect(() => readPayerCadence(broken)).toThrow(/label/);
  });

  it("counts the scheduled fleet as calls on a timer, never as independent customers", () => {
    const ax1 = PAYER_CADENCE.payees[AX1];
    expect(ax1).toBeTruthy();
    expect(ax1.classes.scheduled.wallets).toBe(194);
    const line = cadenceBesideCount(ax1);
    expect(line).toContain("wallets");
    expect(line).toContain("calls");
    expect(line).toContain(CLASS_LABELS.scheduled);
    expect(line).not.toMatch(/independent customer/i);
    expect(cadenceHeadline()).toMatch(/not 199 independent customers/);
    expect(MACHINE_CADENCE_SENTENCE).toMatch(/not independent customers/);
  });

  it("prints an unmeasured pair as a state, never as 0", () => {
    const unmeasured = PAYER_CADENCE.classes.unmeasured;
    expect(unmeasured.wallets).toBeGreaterThan(0);
    expect(unmeasured.definition).toMatch(/never printed as 0/);
    for (const cls of CADENCE_CLASSES) {
      expect(PAYER_CADENCE.classes[cls].definition).toBeTruthy();
    }
  });

  it("renders the class, the calls and the window beside the payer count", () => {
    const html = renderToStaticMarkup(createElement(PayerCadenceFigures));
    const text = textOf(html);
    expect(html).toContain("data-payer-cadence");
    expect(html).toContain(`data-capture="${PAYER_CADENCE.measured_on}"`);
    expect(text).toContain("52,870 calls");
    expect(text).toContain("26,352 calls");
    expect(text).toContain("168 hours");
    expect(text).toContain("method");
    expect(fleetPayees()).toHaveLength(2);
    expect(text).toContain("unmeasured");
  });
});
