import { describe, expect, it } from "vitest";
import {
  SOLANA_SYSTEM_PROGRAM,
  SOLANA_TOKEN_PROGRAM,
  STELLAR_ADDRESS_RE,
  classifySolanaAccount,
  classifyStellarAccount,
  nonEvmChainOf,
} from "../src/payee-chain.js";

const SOLANA = "13TR2nE8wUB5QEV5p4fdpa5UNatwyATfzoKJeZ3FSyM6";
const STELLAR = "GC5JZJYTRWUK2SJP46O54U7FQJXVOY5SRNCZFSCNDLZWZNANGKXTGDMY";
const USDC_ATA = "Fm1rhmzcm1svcX5zksbYdFn4g79PuAzpSQQpx55hm5AR";

describe("non-EVM payee chain identity", () => {
  it("reads a Stellar G… key as Stellar even though base58 also matches it", () => {
    expect(nonEvmChainOf(STELLAR)).toBe("stellar");
    expect(nonEvmChainOf(SOLANA)).toBe("solana");
    expect(nonEvmChainOf("0x209693Bc6afc0C5328bA36FaF03C514EF312287C")).toBe(null);
    expect(nonEvmChainOf("not-an-address")).toBe(null);
    expect(nonEvmChainOf("")).toBe(null);
  });

  it("accepts every Solana payee shape in the committed set (32-44 base58 chars)", () => {
    // The shortest payee measured is 34 characters and the longest 44; both must classify.
    expect(nonEvmChainOf("r9KZhKgRGaUrz53Vf5aPUkhHiUV1AJHWDWLdZ2RSbxh")).toBe("solana");
    expect(nonEvmChainOf("13TR2nE8wUB5QEV5p4fdpa5UNatwyATfzoKJeZ3FSyM6")).toBe("solana");
  });

  it("rejects a Stellar-shaped string with a 0/O/I/l in the base32 body", () => {
    const withZero = `G${"0".repeat(55)}`;
    expect(STELLAR_ADDRESS_RE.test(withZero)).toBe(false);
    expect(nonEvmChainOf(withZero)).toBe(null);
  });
});

describe("Solana account classification", () => {
  it("calls a System-Program-owned account a system-program wallet, not a contract", () => {
    const classified = classifySolanaAccount({
      account: { owner: SOLANA_SYSTEM_PROGRAM, executable: false, lamports: 7_671_325 },
      tokenAccounts: [],
    });
    expect(classified.kind).toBe("system-program");
    expect(classified.code).toBe(false);
  });

  it("calls an executable account a program", () => {
    const classified = classifySolanaAccount({
      account: { owner: "BPFLoaderUpgradeab1e11111111111111111111111", executable: true, lamports: 1 },
      tokenAccounts: [],
    });
    expect(classified.kind).toBe("program");
    expect(classified.code).toBe(true);
  });

  it("calls a token-program-owned account an spl-token account", () => {
    const classified = classifySolanaAccount({
      account: { owner: SOLANA_TOKEN_PROGRAM, executable: false, lamports: 1 },
      tokenAccounts: [],
    });
    expect(classified.kind).toBe("spl-token");
  });

  it("the row's fixture: no account at all, but a funded USDC ATA is holds_asset true and code false", () => {
    const classified = classifySolanaAccount({
      account: null,
      tokenAccounts: [{ ata: USDC_ATA, amount: "142259700", decimals: 6 }],
    });
    expect(classified.kind).toBe("missing");
    expect(classified.code).toBe(false);
    expect(classified.holdsUsdc).toBe(true);
    expect(classified.usdcAmount).toBeCloseTo(142.2597, 6);
    expect(classified.tokenAccountCount).toBe(1);
    // It is not a "not found" verdict: the token account was found and holds.
    expect(classified.holdsUsdc).not.toBe(classified.code);
  });

  it("an ATA that exists with a zero balance is holds_asset false, not true", () => {
    const classified = classifySolanaAccount({
      account: null,
      tokenAccounts: [{ ata: USDC_ATA, amount: "0", decimals: 6 }],
    });
    expect(classified.holdsUsdc).toBe(false);
    expect(classified.tokenAccountCount).toBe(1);
    expect(classified.code).toBe(false);
  });

  it("sums several token accounts without losing the holds decision to rounding", () => {
    const classified = classifySolanaAccount({
      account: { owner: SOLANA_SYSTEM_PROGRAM, executable: false, lamports: 1 },
      tokenAccounts: [
        { ata: "a", amount: "1", decimals: 6 },
        { ata: "b", amount: "999999", decimals: 6 },
      ],
    });
    expect(classified.holdsUsdc).toBe(true);
    expect(classified.usdcAmount).toBeCloseTo(1.0, 6);
  });
});

describe("Stellar account classification", () => {
  it("an unfunded account is missing with code false, not an error", () => {
    const classified = classifyStellarAccount({ exists: false, usdcBalance: 0 });
    expect(classified).toEqual({ kind: "missing", code: false, holdsUsdc: false });
  });

  it("a funded account with USDC is code true and holds_asset true", () => {
    const classified = classifyStellarAccount({ exists: true, usdcBalance: 0.11 });
    expect(classified).toEqual({ kind: "account", code: true, holdsUsdc: true });
  });

  it("a funded account with a zero USDC balance does not claim to hold it", () => {
    const classified = classifyStellarAccount({ exists: true, usdcBalance: 0 });
    expect(classified.code).toBe(true);
    expect(classified.holdsUsdc).toBe(false);
  });
});
