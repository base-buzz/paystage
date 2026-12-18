import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import faucetExample from "@/lib/faucet-example.json";

/**
 * #1162: the free testnet faucet is on the front door, above the fold, with the network, drip size and
 * 24-hour window stated as limits and one curl a stranger can paste.
 *
 * Source-level on purpose: the landing page pulls in async server components that fetch live npm and
 * GitHub numbers, and none of them is what this test is about. The live check runs the curl itself.
 */
describe("the landing page carries the faucet above the fold", () => {
  const source = readFileSync(join(import.meta.dirname, "../src/app/page.tsx"), "utf8");
  const hero = source.indexOf('className="lp-hero"');
  const faucet = source.indexOf('className="lp-faucet');
  const badges = source.indexOf('className="lp-badges"');

  it("places the faucet inside the hero, before the rest of the page", () => {
    expect(hero).toBeGreaterThan(-1);
    expect(faucet).toBeGreaterThan(hero);
    expect(faucet).toBeLessThan(badges);
    expect(source).toContain("Free testnet USDC");
  });

  it("states the network, drip size and 24-hour window as limits", () => {
    expect(faucetExample.network).toBe("Base Sepolia");
    expect(faucetExample.amountUsdc).toBe("0.5");
    expect(faucetExample.perAddressHours).toBe(24);
    expect(source).toContain("Limits: {faucetExample.network} only · {faucetExample.amountUsdc} USDC per address · one");
    expect(source).toContain("drip per {faucetExample.perAddressHours} hours");
    expect(source).toContain("A second request inside the {faucetExample.perAddressHours}-hour window is refused");
  });

  it("prints the documented one-line curl exactly as the live check runs it", () => {
    expect(source).toContain("command={faucetExample.curl}");
    expect(faucetExample.curl).toContain("curl ");
    expect(faucetExample.curl).toContain(faucetExample.url);
    expect(faucetExample.curl).toContain(faucetExample.addressPlaceholder);
    expect(faucetExample.curl).not.toContain("\n");
  });
});
