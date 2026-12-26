/**
 * Regulated instruments recognised on Base (#1272).
 *
 * This is a rule input, not a KYC oracle: an asset listed here makes the evaluator return `review`
 * unless the caller supplies a settlement claim (a verifiable credential, or explicit geography and
 * KYC statements). The evaluator never verifies identity and never refuses the payment outright.
 *
 * The list is deliberately small and cited. It holds the tokenized-stock tokens named in R387
 * (2026-12-15), with their Base contract addresses read from DexScreener on 2026-12-15. A policy
 * can also mark any other asset with `regulated: true` on its `allowed_assets` entry; that is the
 * path for instruments this curated list does not name yet.
 */
export interface RegulatedInstrument {
  symbol: string;
  name: string;
  network: string;
  address: string;
  source: string;
  /** ISO date the source was read, matching the citation policy for curated lists. */
  readDate: string;
}

const READ_DATE = "2026-12-15";
const base = (symbol: string) => `https://api.dexscreener.com/latest/dex/search?q=${symbol}`;

export const REGULATED_INSTRUMENTS: readonly RegulatedInstrument[] = Object.freeze([
  {
    symbol: "NVDAc",
    name: "NVIDIA Corporation",
    network: "eip155:8453",
    address: "0xb20000000000000000000078ee7ce2fE4908108C",
    source: base("NVDAc"),
    readDate: READ_DATE,
  },
  {
    symbol: "GOOGLc",
    name: "Alphabet Inc.",
    network: "eip155:8453",
    address: "0xb2000000000000000000002D0BA3164cc74f58B7",
    source: base("GOOGLc"),
    readDate: READ_DATE,
  },
  {
    symbol: "METAc",
    name: "Meta Platforms Inc.",
    network: "eip155:8453",
    address: "0xb2000000000000000000008bC8786B856E61707C",
    source: base("METAc"),
    readDate: READ_DATE,
  },
  {
    symbol: "TSLAc",
    name: "Tesla Inc.",
    network: "eip155:8453",
    address: "0xb2000000000000000000001e800a7f5189430cD0",
    source: base("TSLAc"),
    readDate: READ_DATE,
  },
  {
    symbol: "AAPLc",
    name: "Apple Inc.",
    network: "eip155:8453",
    address: "0xb200000000000000000000C2e324d24d7eEcd1fb",
    source: base("AAPLc"),
    readDate: READ_DATE,
  },
  {
    symbol: "AMZNc",
    name: "Amazon.com Inc.",
    network: "eip155:8453",
    address: "0xb200000000000000000000d9192b6B456483C2E8",
    source: base("AMZNc"),
    readDate: READ_DATE,
  },
  {
    symbol: "MSFTc",
    name: "Microsoft Corporation",
    network: "eip155:8453",
    address: "0xB200000000000000000000Ab99cFa739E253872B",
    source: base("MSFTc"),
    readDate: READ_DATE,
  },
  {
    symbol: "MSTRc",
    name: "Strategy Inc.",
    network: "eip155:8453",
    address: "0xb2000000000000000000004884b426556b92883d",
    source: base("MSTRc"),
    readDate: READ_DATE,
  },
  {
    symbol: "AVGOc",
    name: "Broadcom Inc.",
    network: "eip155:8453",
    address: "0xB200000000000000000000Fc737aeA6196aB5a4c",
    source: base("AVGOc"),
    readDate: READ_DATE,
  },
  {
    symbol: "PLTRc",
    name: "Palantir Technologies Inc.",
    network: "eip155:8453",
    address: "0xb2000000000000000000007d16372840dF4dAbbe",
    source: base("PLTRc"),
    readDate: READ_DATE,
  },
]);

/** EVM shape match on network + address, case-insensitive on the address. */
export function regulatedInstrumentFor(
  network: string,
  address: string,
): RegulatedInstrument | undefined {
  const lowerNetwork = network.toLowerCase();
  const lowerAddress = address.toLowerCase();
  return REGULATED_INSTRUMENTS.find(
    (entry) =>
      entry.network.toLowerCase() === lowerNetwork &&
      entry.address.toLowerCase() === lowerAddress,
  );
}
