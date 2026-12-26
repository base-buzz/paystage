import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { hostedFacilitatorUrl } from "@/lib/hosted-challenge";

/**
 * #2048: the console deployment can serve a hosted 402 challenge with no facilitator configured, and then every
 * paid call is refused with `payment_verification_not_configured` even though the challenge was valid. The paid
 * route is only real when the deployment names a facilitator, so the deployment config is asserted here rather
 * than remembered by whoever edits `wrangler.toml`.
 *
 * Read from this file, not from `process.cwd()`: `vitest run --root apps/console` runs with the repository as cwd.
 */
const wrangler = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");

/** The `FACILITATOR_URL` value in the deployment's `[vars]`, or null when it is not set. */
function configuredfacilitatorUrl(): string | null {
  const match = /^\s*FACILITATOR_URL\s*=\s*"([^"]+)"/m.exec(wrangler);
  return match?.[1] ?? null;
}

describe("console deployment facilitator", () => {
  it("sets FACILITATOR_URL so a hosted paid call can be verified and settled", () => {
    const url = configuredfacilitatorUrl();
    expect(url, "apps/console/wrangler.toml has no FACILITATOR_URL in [vars]").not.toBeNull();
    expect(() => new URL(url!)).not.toThrow();
    expect(url!.startsWith("https://")).toBe(true);
  });

  it("is read by the hosted challenge module from the environment, not hard-coded there", () => {
    const previous = process.env.FACILITATOR_URL;
    process.env.FACILITATOR_URL = " https://facilitator.example ";
    try {
      expect(hostedFacilitatorUrl()).toBe("https://facilitator.example");
      process.env.FACILITATOR_URL = "  ";
      expect(hostedFacilitatorUrl()).toBeNull();
    } finally {
      if (previous === undefined) delete process.env.FACILITATOR_URL;
      else process.env.FACILITATOR_URL = previous;
    }
  });
});
