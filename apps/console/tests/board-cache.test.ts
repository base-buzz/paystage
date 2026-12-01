import { describe, expect, it } from "vitest";

/**
 * The board's cache exists because the page hit the Worker's CPU limit (#E11), so what it must never do is *keep* an error or a stale read forever.
 *
 * Two properties are asserted, because both are ways a cache turns a good page into a broken one:
 *  - **a failure is not cached** — otherwise one transient database error pins the board to "unavailable" for the rest of the window;
 *  - **the window is bounded** — the value is re-read after the TTL rather than after the next deploy.
 */
describe("the board cache", () => {
  it("holds a successful read inside the TTL and drops it after", async () => {
    /**
     * The module imports `server-only`, so the contract is asserted against its source rather than by importing it: a TTL constant, a stored timestamp, and a guard
     * on `ok` that keeps a failure out of the cache.
     */
    const source = await import("node:fs").then((fs) => fs.readFileSync(new URL("../src/lib/board.ts", import.meta.url), "utf8"));
    expect(source).toMatch(/CACHE_TTL_MS\s*=\s*60_000/);
    expect(source).toMatch(/if \(cached && now - cached\.at < CACHE_TTL_MS\) return cached\.value/);
    expect(source).toMatch(/if \(value\.ok\) cached = \{ at: now, value \}/);
  });
});
