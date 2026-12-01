import { describe, expect, it } from "vitest";

/**
 * The audit surface's contract (#653).
 *
 * The CSV is the evidence behind the index, so what matters is that it *cannot* look complete when it is not: the population, the network and the window travel in the
 * response headers, a database failure is a named 503 rather than an empty file, and every counted row keeps its tx hash so any single line can be checked on-chain.
 */
/**
 * The route imports `server-only` transitively through the Supabase helper, so a unit test cannot import it — the contract is asserted against the **live route**
 * instead, in `check-index-csv.mjs`, which is where an audit surface belongs: the file a reader would download.
 */


describe("the index CSV is auditable by construction", () => {
  /**
   * The assertions that can be made without a server are about the **source of the claim**: the columns a reader needs to re-derive the total, and the rule that a
   * failure is named rather than rendered as an empty file.
   */
  it("keeps the columns needed to re-derive the total and to check any row on-chain", async () => {
    const source = await import("node:fs").then((fs) => fs.readFileSync(new URL("../src/app/api/index-transfers/route.ts", import.meta.url), "utf8"));
    for (const column of ["tx_hash", "amount_usdc", "pay_to", "network", "settled_at"]) expect(source).toContain(column);
    expect(source).toContain('network=eq.eip155:8453');
    expect(source).toMatch(/could not be read/);
  });
});
