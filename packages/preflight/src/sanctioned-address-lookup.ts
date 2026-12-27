/**
 * Lookup over the labelled multi-list sanctioned-address index (#2107).
 *
 * The evaluator's OFAC EVM check stays in `evaluate.ts` and uses `SANCTIONED_ADDRESSES` only. This module is the
 * separate, list-labelled screen: it returns every entry for an address, names the list and licence, and never
 * treats an EU or UK row as an OFAC SDN match. The EU and UK reuse terms are unverified.
 */
import {
  SANCTIONED_ADDRESS_INDEX,
  type SanctionedAddressEntry,
} from "./sanctioned-address-index.js";

/**
 * Normalise one address for matching. EVM `0x…` values are lowercased; a 34-character Tron address printed with
 * whitespace inside is joined only when the compact form is a valid Tron address. Everything else compares exactly
 * (base58 and bech32 are case-sensitive).
 */
export function normaliseListedAddress(value: string): string {
  const raw = String(value ?? "").trim().replace(/[;,]+$/, "").trim();
  const compact = raw.replace(/\s+/g, "");
  if (/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(compact)) return compact;
  if (/^0x[0-9a-fA-F]{40}$/.test(compact)) return compact.toLowerCase();
  return raw;
}

const byAddress = new Map<string, SanctionedAddressEntry[]>();
for (const entry of SANCTIONED_ADDRESS_INDEX) {
  const key = normaliseListedAddress(entry.address);
  const group = byAddress.get(key);
  if (group) group.push(entry);
  else byAddress.set(key, [entry]);
}

/**
 * Every labelled entry whose address equals `address` after normalisation. A match returns the list, licence,
 * source, read date, entity and printed chains, so the caller can cite which list fired. Empty means no match
 * on the indexed lists, not a clearance.
 */
export function matchSanctionedAddress(address: string): readonly SanctionedAddressEntry[] {
  return byAddress.get(normaliseListedAddress(address)) ?? [];
}
