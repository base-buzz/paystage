/**
 * #1752 — the one-shot payee class for the four hosts that quote a fresh payee per request.
 *
 * `x402.browserbase.com`, `parallelmpp.dev`, `x402.tavily.com` and `x402.wraithfireai.com` answer each
 * 402 with a **different** EVM payee. A surface that prints one of those addresses therefore prints one
 * sample as if it were the seller's wallet, and the next request contradicts it. The committed record
 * `docs/state/payee-collection-additions-2026-12-18.json` (R624) already classifies exactly these four
 * as `per-request payee`, keeps the census sample and refuses to refresh the set from one challenge.
 *
 * So the payee field prints the **class** and the **sample date** instead of an address:
 *
 *   one-shot payee (per request) · sampled 2026-12-17 · not a seller wallet
 *
 * It makes no derivation claim. Whether the address is an EOA, a smart account or a contract is not
 * measured here and is not inferred from an address shape: `walletFamilyInferred` is false, and the
 * rendered field is guarded against family/derivation words rather than trusted to stay quiet.
 */
/** The class label printed in the payee field. */
export const ONE_SHOT_PAYEE_LABEL = "one-shot payee (per request)";

/** The committed record this class is derived from: R624's per-request classification. */
export const ONE_SHOT_PAYEE_SOURCE = "docs/state/payee-collection-additions-2026-12-18.json";

export interface OneShotPayeeHost {
  host: string;
  /** The census payee sampled on this date; one sample, never presented as the wallet. */
  sampledAddress: string;
  /** The date the sample was taken, from the committed record's payee probe date. */
  sampleDate: string;
}

export interface OneShotPayees {
  label: string;
  source: string;
  /** True: the sampled address is not a seller wallet.
   * It is one address out of a per-request sequence. */
  notSellerWallet: boolean;
  /** False: no wallet family or derivation is inferred from the address. */
  walletFamilyInferred: boolean;
  boundary: string;
  hosts: OneShotPayeeHost[];
}

export const ONE_SHOT_PAYEES: OneShotPayees = {
  label: ONE_SHOT_PAYEE_LABEL,
  source: ONE_SHOT_PAYEE_SOURCE,
  notSellerWallet: true,
  walletFamilyInferred: false,
  boundary:
    "A one-shot payee is a class, not a wallet: the host quotes a fresh EVM payee on every 402 request, so any " +
    "single address is one sample. The field names the class and the sample date, and infers no wallet family, " +
    "derivation or account type from an address.",
  hosts: [
    {
      host: "parallelmpp.dev",
      sampledAddress: "0x33a8b0bfc075d5ed594282263dc5c24719bdc2dd",
      sampleDate: "2026-12-17",
    },
    {
      host: "x402.browserbase.com",
      sampledAddress: "0x57f86aa3232add9819bb74a1b859023cb00977da",
      sampleDate: "2026-12-17",
    },
    {
      host: "x402.tavily.com",
      sampledAddress: "0x52c5fb75eb9fc0e2e119f404c28080d733ec9b0b",
      sampleDate: "2026-12-17",
    },
    {
      host: "x402.wraithfireai.com",
      sampledAddress: "0x5a8f9756812d5a1fd03fb0a23b48f6002d44cb98",
      sampleDate: "2026-12-17",
    },
  ],
};

const BY_HOST = new Map(ONE_SHOT_PAYEES.hosts.map((entry) => [entry.host.toLowerCase(), entry] as const));
const BY_ADDRESS = new Map(
  ONE_SHOT_PAYEES.hosts.map((entry) => [entry.sampledAddress.toLowerCase(), entry] as const),
);

/** The one-shot record for a hostname, or null when the host has a stable payee. */
export function oneShotPayeeFor(host: string): OneShotPayeeHost | null {
  return BY_HOST.get(host.trim().toLowerCase()) ?? null;
}

/** The one-shot record for a sampled address, so its `/p/<payee>` page can say what it is. */
export function oneShotPayeeByAddress(address: string): OneShotPayeeHost | null {
  return BY_ADDRESS.get(address.trim().toLowerCase()) ?? null;
}

/**
 * The payee fact for a host: the class label and the sample date, never a plain sampled address.
 * `null` for a host with a stable payee, so the caller keeps its own field.
 */
export function oneShotPayeeFact(host: string): { value: string; note: string } | null {
  const record = oneShotPayeeFor(host);
  if (!record) return null;
  return {
    value: ONE_SHOT_PAYEE_LABEL,
    note: `sampled ${record.sampleDate} · not a seller wallet`,
  };
}

/** The hosts in the record, in the record's order. */
export function oneShotHosts(): OneShotPayeeHost[] {
  return [...ONE_SHOT_PAYEES.hosts];
}
