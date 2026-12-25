/**
 * #1352 / #1375 — the 402board payer view's type and key model.
 *
 * A payer's code on Base is three-way, never a binary contract/EOA: an EOA with no code, an EOA with an
 * EIP-7702 delegation designator (`0xef0100` + 20-byte delegate), or a contract. A 7702 delegation is
 * code, not a signer: the delegate can implement key management, or nothing at all. For Uniswap's
 * CaliburEntry (the frames payer's delegate, R439/R451), `keyCount()` is the number of **registered
 * extra keys** beyond the root; `keyCount() = 0` means the account is controlled by its root key — the
 * account's own EOA key — and is not a service-managed account.
 *
 * The states below are deliberately distinct, in code and in copy:
 *   - `root-key-only`  — keyCount() = 0; no registered extra keys.
 *   - `extra-keys`     — keyCount() > 0; each key's type (P256 / WebAuthnP256 / Secp256k1) and expiry are listed.
 *   - `unreadable`     — the delegate exposes no keyCount/keyAt (or the read failed); we do not infer a root key.
 *   - `not-applicable` — an EOA or contract with no 7702 key list to read.
 *
 * Extra keys are a listed state, not a verdict: this module does not attach a safety or controller
 * label to a key list. "root-key-only" and "service key registered" are different states, and the
 * pages say so.
 */
import generated from "@/lib/payer-types.generated.json";
import fixtures from "@/lib/payer-types.fixtures.json";
import registry from "@/lib/payer-registry.json";

export type PayerKind = "eoa" | "eip7702" | "contract";
export type PayerKeyState = "root-key-only" | "extra-keys" | "unreadable" | "not-applicable";
export type KeyTypeName = "P256" | "WebAuthnP256" | "Secp256k1";

export interface PayerKey {
  index: number;
  keyType: KeyTypeName;
  keyTypeCode: number;
  publicKey: string;
  keyHash: string;
  isAdmin: boolean;
  /** ISO-8601 UTC timestamp, or null when the key never expires. */
  expiration: string | null;
  hook: string | null;
}

export interface RootKeySettings {
  isAdmin: boolean;
  expiration: string | null;
  note?: string;
  hook?: string | null;
  settings?: string;
}

export interface PayerTypeRecord {
  address: string;
  role?: string;
  kind: PayerKind;
  delegate: string | null;
  delegateName: string | null;
  delegateVerified: boolean | null;
  contractName: string | null;
  contractVerified: boolean | null;
  keyCount: number | null;
  keys: PayerKey[];
  rootKey: RootKeySettings | null;
  keyState: PayerKeyState;
  readAt?: string;
  source?: string;
}

export interface PayerTypesSnapshot {
  schema: string;
  fixture?: boolean;
  measuredAt: string;
  chain: string;
  rpc?: string;
  source?: string;
  payerRecords: PayerTypeRecord[];
}

export const PAYER_TYPES = generated as unknown as PayerTypesSnapshot;
export const PAYER_TYPE_FIXTURES = fixtures as unknown as PayerTypesSnapshot;

export interface DelegateEntry {
  name: string;
  version?: string;
  label: string;
  project?: string;
  verified: boolean;
  keyManagement: string | null;
  source?: string;
}

export interface ContractEntry {
  name: string;
  label: string;
  verified: boolean;
  implementation?: string;
  source?: string;
}

export const PAYER_REGISTRY = registry as unknown as {
  schema: string;
  measuredOn: string;
  note: string;
  delegates: Record<string, DelegateEntry>;
  contracts: Record<string, ContractEntry>;
  topPayers: Record<string, { role: string; paid7dUsd: number; transfers7d: number; source: string }>;
};

/** The snapshot the payer pages render: the committed dated measurement, or the labelled fixture set. */
export function payerTypeSnapshot(useFixtures = false): PayerTypesSnapshot {
  return useFixtures ? PAYER_TYPE_FIXTURES : PAYER_TYPES;
}

export function findPayer(address: string, useFixtures = false): PayerTypeRecord | null {
  const clean = address.toLowerCase();
  return payerTypeSnapshot(useFixtures).payerRecords.find((payer) => payer.address.toLowerCase() === clean) ?? null;
}

export function shortAddress(address: string): string {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export function verifiedLabel(verified: boolean | null): string {
  if (verified === true) return "verified";
  if (verified === false) return "not verified";
  return "verification not recorded";
}

/** The 7702 delegate / contract cell: a name when we have a cited identity, the address otherwise. */
export function delegateCell(record: PayerTypeRecord): string {
  if (record.kind === "eoa") return "—";
  if (record.kind === "contract") {
    const name = record.contractName ?? shortAddress(record.delegate ?? record.address);
    return `${name} · ${verifiedLabel(record.contractVerified)}`;
  }
  const name = record.delegateName ?? (record.delegate ? shortAddress(record.delegate) : "unnamed delegate");
  return `${name} · ${verifiedLabel(record.delegateVerified)}`;
}

/** One extra key, with its type and expiry when set — e.g. "P256, expires 2027-01-01T00:00:00Z". */
export function formatKey(key: PayerKey): string {
  const expiry = key.expiration ? `expires ${key.expiration}` : "no expiry";
  return `${key.keyType}, ${expiry}${key.isAdmin ? ", admin" : ""}`;
}

/** The key count / state sentence, independent of the delegate part. */
export function keysSentence(record: PayerTypeRecord): string {
  if (record.kind !== "eip7702") return "—";
  if (record.keyState === "root-key-only" && record.keyCount === 0) {
    return "0 extra keys (root key only)";
  }
  if (record.keyState === "extra-keys" && record.keyCount !== null && record.keyCount > 0) {
    const noun = record.keyCount === 1 ? "extra key" : "extra keys";
    const detail = record.keys.length > 0 ? `: ${record.keys.map(formatKey).join("; ")}` : "";
    return `${record.keyCount} ${noun}${detail}`;
  }
  if (record.keyState === "unreadable" || record.keyCount === null) {
    return "key count not readable on this delegate";
  }
  return `${record.keyCount} extra keys`;
}

/**
 * The #1352 payer-type field, with the #1375 key state beside the delegate:
 *   `7702 · CaliburEntry v1.0.0 (verified) · 0 extra keys (root key only)`
 *   `7702 · CaliburEntry v1.0.0 (verified) · 1 extra key: P256, expires 2027-01-01T00:00:00Z`
 *   `contract · LiFiDiamond (LI.FI bridge aggregator) · verified`
 *   `EOA · no code`
 */
export function payerTypeField(record: PayerTypeRecord): string {
  if (record.kind === "eoa") return "EOA · no code";
  if (record.kind === "contract") {
    const name = record.contractName ?? shortAddress(record.delegate ?? record.address);
    return `contract · ${name} · ${verifiedLabel(record.contractVerified)}`;
  }
  const name = record.delegateName ?? (record.delegate ? shortAddress(record.delegate) : "unnamed delegate");
  return `7702 · ${name} (${verifiedLabel(record.delegateVerified)}) · ${keysSentence(record)}`;
}

/** A stable label for the three-way type, used in the table's Type column. */
export function payerKindLabel(kind: PayerKind): string {
  if (kind === "eoa") return "EOA";
  if (kind === "eip7702") return "7702-delegated EOA";
  return "contract";
}

/** The root key's settings line for the detail page. A missing root read is unknown, not "root key only". */
export function rootKeySentence(record: PayerTypeRecord): string | null {
  if (record.kind !== "eip7702" || !record.rootKey) return null;
  const admin = record.rootKey.isAdmin ? "admin" : "non-admin";
  const expiry = record.rootKey.expiration ? `expires ${record.rootKey.expiration}` : "no expiry";
  const note = record.rootKey.note ? ` — ${record.rootKey.note}` : "";
  return `root key: ${admin}, ${expiry}${note}`;
}

/** The prose that keeps "7702-delegated" and "a service key holds it" apart on every payer page. */
export const PAYER_TYPE_RULE =
  "A payer's code on Base is three-way: an EOA with no code, an EOA with an EIP-7702 delegation designator (0xef0100 + the 20-byte delegate), or a contract. " +
  "A 7702 delegation is code, not a signer. For CaliburEntry, keyCount() counts registered extra keys beyond the root: " +
  "0 extra keys is root key only — the account's own EOA key — while an account with extra keys lists each key's type (P256 / WebAuthnP256 / Secp256k1) and expiry. " +
  "Root key only and a service key registered are different states; an extra key is a listed state, not a safety verdict.";

export const IMPORTANT_SOURCE_NOTE =
  "Read from Base mainnet (eip155:8453) over JSON-RPC: eth_getCode, then keyCount() and keyAt(i) and getKeySettings(keyHash) on the delegated account. " +
  "The root key is the account itself; a 7702 delegation can be re-pointed or revoked by the EOA at any time.";
