export declare const PAYEE_CHAINS: readonly [
  "evm",
  "solana",
  "stellar",
  "algorand",
  "xrp",
  "hedera",
  "near",
  "cardano",
  "concordium",
  "lightning",
  "icp",
  "stacks",
  "multiversx",
  "nano",
  "bsv",
  "zcash",
  "kadena",
  "aws",
  "other",
];
export type PayeeChain = (typeof PAYEE_CHAINS)[number];
export declare function decodeBase58(value: string): Uint8Array | null;
export declare function chainOfPayee(address: string): PayeeChain;
export declare function isUnsupportedPayeeChain(chain: PayeeChain): boolean;
