import { describe, expect, it } from "vitest";
import { PAYEE_CHAINS, chainOfPayee, isUnsupportedPayeeChain } from "../src/payee-chains.js";

/**
 * #1739 / R690: the census's non-EVM payees carry a chain label from their shape. Each sample below is a
 * real payee from the 2026-12-19 host sweep, so the classifier is tested on the forms the census holds.
 */
describe("chainOfPayee — the census chain vocabulary", () => {
  const census: [string, string][] = [
    ["0x209693Bc6afc0C5328bA36FaF03C514EF312287C", "evm"],
    ["AQqnMFBwGZEoti85aTVRy8XYpKrho7GaMDx9ZB3CEeKA", "solana"],
    ["GAROVY3KM7MSM44NXTWXQPHBGJAVX3JXT3Q3M43NGMJNSS2DPAYWMOIV", "stellar"],
    ["C7IIHG7SPLPZ5H7ZT6HW3UV2OQMQQE6Y2HBNGZXSLRJULE42BEE2OY2XIE", "algorand"],
    ["rDxNZCDfLxUzeMWGGwsY3sjQT8eoZCf8UJ", "xrp"],
    ["0.0.10911827", "hedera"],
    ["nodetrail.near", "near"],
    ["addr1qx20n6qqgczkdyvv0w7j7fq7dm5qjqwjast458j8z3jdlwwz6l8rwv5q9fjyu8hzu2xvfdmgw4se9g6w654t3rzuwdwss852z6", "cardano"],
    ["3h5FxEBUs4x14GbB7MJDyQ1An12Lr7d74EkqAGsnUmpkh2vcaG", "concordium"],
    ["03c913d061dfe0adbfd87c0e98e66033be0dbbb2413de26bd363c63970480a9a80", "lightning"],
    ["c5r7d-3yu7p-te3eh-zbs7b-degry-ah6n6-s7fb2-zdz6b-sulml-nmpwq-6ae", "icp"],
    ["SP23XKWSEQ9D4CVPT0H39N2TYVEE5AJECPKW6CZ3C", "stacks"],
    ["erd1wz6yvu3yqe7fsvw6mryuq5zx8k52ql2yk4j3v75e36dyylkm4r8qpzhx2y", "multiversx"],
    ["nano_31pdfnays5z7gu1tfpjpqdyfzm1ncm8h4q73g5q5w9i1u6x1kx3d3znf5rdy", "nano"],
    ["1Noy4xhKXrmBSKoQmH5nLpf7PBMu4TWsDv", "bsv"],
    ["u12aqzh5mc270u33zhz6xjah4cl4zmc6g2rfzxxv8ywaxzxt50j975v38x3dsakw7e7wfkg657s2p8rv6ne4p6njlw68tlwws2aunumuc5", "zcash"],
    ["k:bad65546c7a8217b3506f7e2a1fc60e557b4a1e1a1c3c13b2fcd2e4519d9ef70", "kadena"],
    ["urn:x402:agentic-commerce:see-quote", "aws"],
    ["rabc", "other"],
    ["", "other"],
    ["not-an-address", "other"],
  ];

  for (const [address, chain] of census) {
    it(`labels ${address.slice(0, 18)}${address.length > 18 ? "…" : ""} as ${chain}`, () => {
      expect(chainOfPayee(address)).toBe(chain);
    });
  }

  it("keeps every label inside the published vocabulary", () => {
    for (const [address] of census) expect(PAYEE_CHAINS).toContain(chainOfPayee(address));
  });

  it("treats every non-EVM, non-Solana chain as unsupported; EVM, Solana and other are not", () => {
    expect(isUnsupportedPayeeChain("evm")).toBe(false);
    expect(isUnsupportedPayeeChain("solana")).toBe(false);
    expect(isUnsupportedPayeeChain("other")).toBe(false);
    for (const chain of ["xrp", "algorand", "stellar", "hedera", "near", "cardano", "icp", "stacks", "bsv", "zcash", "kadena", "aws"] as const) {
      expect(isUnsupportedPayeeChain(chain)).toBe(true);
    }
  });
});
