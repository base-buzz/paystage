import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { OperatorPayeeViewPanel } from "@/components/board-site/OperatorPayeeViewPanel";
import {
  OPERATOR_PAYEE_VIEW,
  findOperatorPayeeCopyProblems,
  formatOperatorPayeeCount,
  formatOperatorPayeeUsd,
  halowerkAttributionSentence,
  halowerkRow,
  incomeOnce,
  operatorPayeeRow,
  readOperatorPayeeView,
  sharedPayeeIncomeRule,
} from "@/lib/operator-payee-view";

const HALOWERK = "0x2880edfff13100677bf97a3cbdf3bc34771c4e5e";

/**
 * #1318 — the 402board operator/payee view: one row per shared payee on the 2026-12-15 census,
 * income counted once per payee, HALOWERK 126 hosts / 17,732 CDP resources / $21.01 per 7d once
 * (not $2,604.79 across the 124 halowerk.com host rows), and the shared-wallet caveat.
 */
describe("the 402board operator/payee view", () => {
  const html = renderToStaticMarkup(createElement(OperatorPayeeViewPanel));
  const text = html.replace(/&#x27;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  const hal = halowerkRow();

  it("reads the committed view: 428 shared payees, one row each, and HALOWERK is 126 hosts / 17,732 resources / $21.01 once", () => {
    expect(OPERATOR_PAYEE_VIEW.at).toBe("2026-12-15");
    expect(OPERATOR_PAYEE_VIEW.rows).toHaveLength(428);
    expect(OPERATOR_PAYEE_VIEW.summary.shared_host_rows).toBe(2975);
    expect(new Set(OPERATOR_PAYEE_VIEW.rows.map((row) => row.payee)).size).toBe(428);
    expect(hal.payee).toBe(HALOWERK);
    expect(hal.operator).toBe("HALOWERK");
    expect(hal.host_count).toBe(126);
    expect(hal.halowerk_com_hosts).toBe(124);
    expect(hal.netzhandwerker_de_hosts).toBe(2);
    expect(hal.resources_cdp).toBe(17732);
    expect(hal.resources_cdp_committed_snapshot).toBe(17729);
    expect(hal.income7dUsd).toBeCloseTo(21.00635, 8);
    expect(hal.incomeHostsReporting).toBe(126);
    expect(hal.hostSum7dUsd).toBeGreaterThan(hal.income7dUsd!);
    expect(hal.hostSum7dUsd).toBeCloseTo(2646.8001, 4);
    expect(hal.halowerk_com_hostSum7dUsd).toBeCloseTo(2604.7874, 4);
    expect(operatorPayeeRow(HALOWERK.toUpperCase().replace("0X", "0x"))).toEqual(hal);
    expect(readOperatorPayeeView(OPERATOR_PAYEE_VIEW).rows).toHaveLength(428);
  });

  it("counts a shared payee's income once, not once per host row", () => {
    expect(incomeOnce(["10.00", "10.00", "10.00"])).toEqual({ income7dUsd: 10, incomeHostsReporting: 3 });
    expect(incomeOnce(["10.00", "0.00", "10.00"])).toEqual({ income7dUsd: 10, incomeHostsReporting: 2 });
    expect(incomeOnce([])).toEqual({ income7dUsd: null, incomeHostsReporting: 0 });
    const shared = OPERATOR_PAYEE_VIEW.rows.filter((row) => row.host_count > 1);
    expect(shared.length).toBe(428);
    for (const row of shared) {
      if (row.income7dUsd !== null && row.incomeHostsReporting > 1 && row.income7dUsd > 0) {
        expect(row.income7dUsd).not.toBe(row.hostSum7dUsd);
        expect(row.hostSum7dUsd).toBeGreaterThan(row.income7dUsd);
      }
    }
  });

  it("renders the operator rows beside the host rows, with HALOWERK's numbers and the inference caveat", () => {
    expect(html).toContain("Operator view — one row per shared payee");
    expect(html).toContain("HALOWERK");
    expect(html).toContain("126 hosts");
    expect(html).toContain("17,732");
    expect(html).toContain("$21.01");
    expect(html).toContain("$2,604.79");
    expect(html).toContain("one payee, 126 hosts");
    expect(html).toContain("not proof of a single legal entity");
    expect(html).toContain("shared settlement payee on 124 halowerk.com host rows plus the operator");
    expect(html).toContain("18,975 endpoints");
    expect(html).toMatch(/data-operator-row="0x2880edfff13100677bf97a3cbdf3bc34771c4e5e"/);
    expect(html).toMatch(/data-operator="HALOWERK"/);
    expect(html).toMatch(/data-cdp-resources[^>]*>17,732</);
    expect((html.match(/data-operator-row=/g) ?? []).length).toBe(428);
    expect(html).toContain(formatOperatorPayeeCount(428));
    expect(html).toContain(formatOperatorPayeeUsd(21.00635));
    expect(text).toContain(sharedPayeeIncomeRule());
    expect(text).toContain(halowerkAttributionSentence());
    expect(html).toContain("never summed across its host rows");
  });

  it("refuses copy that sums a shared payee as income, counts 126 hosts as 126 sellers, or calls the wallet proof of one company", () => {
    const good = `${OPERATOR_PAYEE_VIEW.headline.sentence}\n${halowerkAttributionSentence()}\n${sharedPayeeIncomeRule()}`;
    expect(findOperatorPayeeCopyProblems(good)).toEqual([]);
    expect(findOperatorPayeeCopyProblems(`${good}\n$2,604.79 income`)).not.toEqual([]);
    expect(findOperatorPayeeCopyProblems(`${good}\nHALOWERK has 126 sellers.`)).not.toEqual([]);
    expect(findOperatorPayeeCopyProblems(`${good}\nThis proves one company.`)).not.toEqual([]);
    expect(findOperatorPayeeCopyProblems(`${good}\n$2,604.79 is the income`)).not.toEqual([]);
  });
});
