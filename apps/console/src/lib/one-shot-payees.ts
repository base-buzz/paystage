import generated from "@/lib/one-shot-payees.generated.json";

/**
 * #1752 — the one-shot payee display for the four per-request hosts.
 *
 * The committed mirror `one-shot-payees.generated.json` is byte-identical to the ops artifact
 * `docs/state/one-shot-payees-2026-12-20.json`. These hosts quote a fresh EVM payee on every
 * 402 request (R624, sampled 2026-12-19), so a plain address reads as a seller wallet. The payee
 * field prints the class label and the sample date instead, and makes no derivation claim.
 */
export const ONE_SHOT_PAYEE_LABEL = "one-shot payee (per request)";

export interface OneShotPayeeHost {
  host: string;
  label: string;
  sampleDate: string;
  sampleSource: string;
  notSellerWallet: boolean;
  walletFamilyInferred: boolean;
  requests: number;
  distinctEvmPayees: number;
  stablePayees: string[];
}

export interface OneShotPayees {
  schema: string;
  row: number;
  census: string;
  label: string;
  sampleDate: string;
  sampleSource: string;
  notSellerWallet: boolean;
  walletFamilyInferred: boolean;
  note: string;
  hosts: OneShotPayeeHost[];
}

export const ONE_SHOT_PAYEES = generated as unknown as OneShotPayees;

const BY_HOST = new Map(
  ONE_SHOT_PAYEES.hosts.map((entry) => [entry.host.trim().toLowerCase(), entry] as const),
);

export function oneShotPayeeFor(host: string): OneShotPayeeHost | null {
  const key = host.trim().toLowerCase();
  return BY_HOST.get(key) ?? null;
}

export function oneShotPayeeLabel(host: string): string | null {
  return oneShotPayeeFor(host)?.label ?? null;
}

/** The payee fact for a host: the class label and sample date, never a plain sampled address. */
export function oneShotPayeeFact(host: string): { value: string; note: string } | null {
  const record = oneShotPayeeFor(host);
  if (!record) return null;
  return {
    value: record.label,
    note: `sampled ${record.sampleDate} · not a seller wallet`,
  };
}
