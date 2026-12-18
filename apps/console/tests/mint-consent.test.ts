import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  MINT_TERMS_HASH,
  MINT_TERMS_TEXT,
  MINT_TERMS_VERSION,
  checkMintAcceptance,
  normalizeWallet,
} from "@/lib/mint/terms";

const WALLET = "0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE";

describe("the accepted terms text and its hash", () => {
  it("pins the hash to the exact text and version the seller reads", () => {
    const computed = createHash("sha256").update(MINT_TERMS_TEXT, "utf8").digest("hex");
    expect(MINT_TERMS_HASH).toBe(computed);
    expect(MINT_TERMS_HASH).toMatch(/^[0-9a-f]{64}$/);
    expect(MINT_TERMS_TEXT).toContain(MINT_TERMS_VERSION);
  });

  it("states the acceptance obligations the mint row relies on", () => {
    expect(MINT_TERMS_TEXT).toContain("wallet address that accepted these terms");
    expect(MINT_TERMS_TEXT).toContain("source URL");
    expect(MINT_TERMS_TEXT).toContain("illegal content");
    expect(MINT_TERMS_TEXT).toContain("does not verify");
  });
});

describe("checkMintAcceptance", () => {
  it("accepts a wallet, explicit flag and the current hash, normalising the wallet", () => {
    const result = checkMintAcceptance({
      wallet: WALLET,
      termsAccepted: true,
      termsHash: MINT_TERMS_HASH,
    });
    expect(result).toEqual({
      ok: true,
      wallet: WALLET.toLowerCase(),
      termsHash: MINT_TERMS_HASH,
      termsVersion: MINT_TERMS_VERSION,
    });
  });

  it("refuses a missing or malformed wallet", () => {
    for (const wallet of [undefined, "", "1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE", "0x1234"]) {
      const result = checkMintAcceptance({ wallet, termsAccepted: true, termsHash: MINT_TERMS_HASH });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBe("invalid_wallet");
    }
    expect(normalizeWallet(WALLET)).toBe(WALLET.toLowerCase());
  });

  it("refuses minting without an explicit acceptance or a hash", () => {
    for (const termsAccepted of [undefined, false, "true", 1]) {
      const result = checkMintAcceptance({ wallet: WALLET, termsAccepted, termsHash: MINT_TERMS_HASH });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBe("terms_not_accepted");
    }
    const missingHash = checkMintAcceptance({ wallet: WALLET, termsAccepted: true });
    expect(missingHash.ok).toBe(false);
    if (!missingHash.ok) expect(missingHash.reason).toBe("terms_not_accepted");
  });

  it("refuses a stale terms hash rather than recording today's acceptance against yesterday's text", () => {
    const result = checkMintAcceptance({
      wallet: WALLET,
      termsAccepted: true,
      termsHash: "0".repeat(64),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("terms_changed");
      expect(result.detail).toContain(MINT_TERMS_HASH);
    }
  });
});
