import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import SharedPayeesPage from "@/app/board-site/shared-payees/page";
import {
  SHARED_PAYEE_SPLIT,
  SHARED_PAYEE_SPLIT_SUMMARY,
  sharedProvider,
  topSharedProviders,
} from "@/lib/shared-payee-split";

describe("#1831 every observable shared provider carries its payee set and the per-seller delta", () => {
  it("every payoutAddressShared row carries a payeeSet array and finite credited income", () => {
    expect(SHARED_PAYEE_SPLIT.rows.length).toBe(SHARED_PAYEE_SPLIT_SUMMARY.sharedProviders);
    expect(SHARED_PAYEE_SPLIT.rows.length).toBeGreaterThan(2000);
    for (const row of SHARED_PAYEE_SPLIT.rows) {
      expect(row.payoutAddressShared).toBe(true);
      expect(Array.isArray(row.payeeSet)).toBe(true);
      expect(Number.isFinite(row.creditedIncome7dUsd)).toBe(true);
      expect(["provider-report", "challenge-probe", "not-observed"]).toContain(row.payeeSetBasis);
    }
  });

  it("moonbeam's credited set is split from its own Base challenge payee inflow and the bitrefill shared inflow", () => {
    const moonbeam = sharedProvider("next.moonbeam.network")!;
    expect(moonbeam).not.toBeNull();
    expect(moonbeam.payeeSetBasis).toBe("provider-report");
    expect(moonbeam.ownBasePayees).toEqual(["0x3574999dd4c96eb73bd6e11d4177010c83e14f5b"]);
    expect(moonbeam.ownBaseInflow?.usd).toBeCloseTo(0.173773, 6);
    expect(moonbeam.reportOnlyPayees).toContain("0x480cd46e6fade651a0437deadda53d5c8e7d846a");
    expect(moonbeam.sharedSetBaseInflow?.usd).toBeCloseTo(126750.886773, 6);
    expect(moonbeam.creditedIncome7dUsd).toBeGreaterThan(100000);
    expect(moonbeam.ownInflowShareOfCredited).toBeLessThan(0.0001);
    expect(moonbeam.deltaUsd).toBeCloseTo(moonbeam.creditedIncome7dUsd - 0.173773, 4);
  });

  it("renders the per-seller figure with the shared-set address and own inflow separated", () => {
    expect(topSharedProviders(30)).toHaveLength(30);
    const html = renderToStaticMarkup(createElement(SharedPayeesPage));
    expect(html).toContain('data-shared-payees-page="true"');
    expect(html).toContain('data-host="next.moonbeam.network"');
    expect(html).toContain("0x480cd4…7d846a");
    expect(html).toContain("$0.173773");
    expect(html).toContain("$126,750.8868");
    expect(html).toContain("Do not sum the credited column");
  });
});
