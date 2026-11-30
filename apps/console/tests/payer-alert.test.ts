import { describe, expect, it } from "vitest";

import snapshotJson from "@/lib/payer-alert.generated.json";

/** Same declaration as the page: the generated file's `external` narrows to null, but the other state must still be assertable. */
const snapshot = snapshotJson as {
  state: "unknown" | "none" | "external";
  lastCheckedAt: string | null;
  knownPayers: number | null;
  external: { payer: string; amount: string; tool: string; ts: string } | null;
};

/**
 * #561: the page renders three states and must never invent the reassuring one.
 *
 * The snapshot is generated from the detector's own state (`scripts/gen-payer-alert.mjs`), so these assertions are about the shape the page
 * depends on rather than about today's numbers: an `external` state must carry a payer and an amount, a `none` state must carry the time it
 * was checked, and `unknown` must carry neither.
 */
describe("payer-alert snapshot", () => {
  it("is one of the three states the page renders", () => {
    expect(["unknown", "none", "external"]).toContain(snapshot.state);
  });

  it("carries the evidence its state requires", () => {
    if (snapshot.state === "external") {
      expect(snapshot.external?.payer).toMatch(/^0x[0-9a-fA-F]{40}$/);
      expect(snapshot.external?.amount).toBeTruthy();
      expect(snapshot.external?.tool).toBeTruthy();
      expect(Date.parse(String(snapshot.external?.ts))).not.toBeNaN();
    }
    if (snapshot.state === "none") {
      expect(Date.parse(String(snapshot.lastCheckedAt))).not.toBeNaN();
      expect(snapshot.external).toBeNull();
    }
    if (snapshot.state === "unknown") {
      expect(snapshot.lastCheckedAt).toBeNull();
      expect(snapshot.external).toBeNull();
    }
  });
});
