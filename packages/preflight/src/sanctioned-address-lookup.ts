/**
 * Lookup over the labelled multi-list sanctioned-address index (#2107, #2122).
 *
 * The evaluator's OFAC EVM check stays in `evaluate.ts` and uses `SANCTIONED_ADDRESSES` only. This module is the
 * separate, list-labelled screen: it returns every entry for an address, names the list and licence, and never
 * treats an EU or UK row as an OFAC SDN match. The EU and UK reuse terms are unverified.
 *
 * #2122 adds the third screen state. A removed address is still in the index (marked with `listedUntil` and
 * `removedAsOf`), so the screen can answer "listed on the OFAC SDN until <date>; not listed as of <snapshot>"
 * instead of "sanctioned" or "no match". Every answer carries `asOf` (the index snapshot date); a cached answer
 * without it is the failure this prevents. "No match" is not a clearance.
 *
 * #2143 adds where the listed-from date comes from. The 514 present OFAC SDN addresses are either notice-dated
 * (212: a Federal Register OFAC notice carries the address; `listedFromSource: "notice"` with the notice's
 * documentNumber/actionDate/publicationDate) or snapshot first-seen (302: no notice; `listedFromSource: "snapshot"`,
 * `listedFromEstimated: true`, no invented notice date). The numbers come from the committed
 * docs/state/sanctions/notice-address-coverage.json via the generated notice-coverage module; nothing is hand-typed.
 */
import {
  SANCTIONED_ADDRESS_INDEX,
  SANCTIONED_ADDRESS_INDEX_META,
  type SanctionedAddressEntry,
  type SanctionedAddressList,
} from "./sanctioned-address-index.js";
import {
  SANCTIONED_ADDRESS_NOTICE_COVERAGE,
  type SanctionedAddressListedFromNotice,
  type SanctionedAddressListedFromSource,
  type SanctionedAddressNoticeCoverageRecord,
} from "./sanctioned-address-notice-coverage.js";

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

const LIST_NAMES: Record<SanctionedAddressList, string> = {
  "ofac-sdn": "OFAC SDN",
  "eu-fsf-consolidated": "EU FSF consolidated list",
  "uk-sanctions-list": "UK Sanctions List",
};

const noticeCoverageByAddress = new Map<string, SanctionedAddressNoticeCoverageRecord>();
for (const record of SANCTIONED_ADDRESS_NOTICE_COVERAGE) {
  noticeCoverageByAddress.set(normaliseListedAddress(record.address), record);
}

/**
 * #2143: the Federal Register notice coverage record for one of the 514 present OFAC SDN addresses, or null when
 * the address is not in the coverage scan (a removed row, an EU/UK-only row, or an unknown address). A null record
 * is not a clearance and is never converted into an invented notice date.
 */
export function sanctionedAddressNoticeCoverage(
  address: string,
): SanctionedAddressNoticeCoverageRecord | null {
  return noticeCoverageByAddress.get(normaliseListedAddress(address)) ?? null;
}

const byAddress = new Map<string, SanctionedAddressEntry[]>();
const byPresentAddress = new Map<string, SanctionedAddressEntry[]>();
for (const entry of SANCTIONED_ADDRESS_INDEX) {
  const key = normaliseListedAddress(entry.address);
  const group = byAddress.get(key);
  if (group) group.push(entry);
  else byAddress.set(key, [entry]);
  if (entry.listedUntil === null) {
    const present = byPresentAddress.get(key);
    if (present) present.push(entry);
    else byPresentAddress.set(key, [entry]);
  }
}

/** The snapshot date every answer carries. Removed rows never answer without it. */
export function sanctionedAddressAsOf(): string {
  return SANCTIONED_ADDRESS_INDEX_META.asOf;
}

/**
 * Every labelled entry whose address equals `address` after normalisation, **present rows only**. A match returns
 * the list, licence, source, read date, entity and printed chains, so the caller can cite which list fired. Empty
 * means no match on the indexed lists, not a clearance. Use `screenSanctionedAddress` for the removed-address state.
 */
export function matchSanctionedAddress(address: string): readonly SanctionedAddressEntry[] {
  return byPresentAddress.get(normaliseListedAddress(address)) ?? [];
}

export type SanctionedAddressScreenState = "listed" | "listed_until" | "not_listed";

export interface SanctionedAddressScreen {
  /** The snapshot date of this answer; a cached answer must carry it. */
  asOf: string;
  state: SanctionedAddressScreenState;
  /** Every stored entry for the address (present and removed). Empty for `not_listed`. */
  entries: readonly SanctionedAddressEntry[];
  /**
   * #2142/#2143: where the listed-from date comes from. "notice" when a Federal Register OFAC notice carries the
   * address (see `listedFromNotice`); "snapshot" when the date is the snapshot first-seen (`listedFromEstimated`
   * true). Null when the address is outside the 514 present OFAC SDN coverage (removed rows, EU/UK-only rows, no
   * match): the notice join did not measure those and does not assign them a source.
   */
  listedFromSource: SanctionedAddressListedFromSource | null;
  /** The notice that carries a notice-dated address; null for a snapshot row or an uncovered answer. */
  listedFromNotice: SanctionedAddressListedFromNotice | null;
  /** True when the date is the snapshot first-seen estimate with no Federal Register notice behind it. */
  listedFromEstimated: boolean;
  message: string;
}

/**
 * The third screen state (#2122):
 *  - present rows → `listed` with the list and licence;
 *  - only removed rows → `listed_until`, exactly "listed on the OFAC SDN until <listedUntil>; not listed as of
 *    <asOf>" — never the word "sanctioned", never "no match";
 *  - no rows → `not_listed` and an explicit "not a clearance".
 * Every answer carries `asOf`. An address that is present now is `listed` even if it was also removed earlier.
 */
export function screenSanctionedAddress(address: string): SanctionedAddressScreen {
  const asOf = sanctionedAddressAsOf();
  const entries = byAddress.get(normaliseListedAddress(address)) ?? [];
  const present = entries.filter((entry) => entry.listedUntil === null);
  if (present.length > 0) {
    const listText = [...new Set(present.map((entry) => LIST_NAMES[entry.list]))].join(" and ");
    const licences = [...new Set(present.map((entry) => entry.licence))].join("; ");
    const coverage = noticeCoverageByAddress.get(normaliseListedAddress(address));
    const listedFromNotice =
      coverage?.listedFromSource === "notice" ? coverage.listedFromNotice : null;
    const noticeDated = listedFromNotice !== null;
    const covered = coverage !== undefined;
    return {
      asOf,
      state: "listed",
      entries,
      listedFromSource: covered ? (noticeDated ? "notice" : "snapshot") : null,
      listedFromNotice: noticeDated ? listedFromNotice : null,
      listedFromEstimated: covered && !noticeDated,
      message: `listed on the ${listText} (read ${asOf}); licence: ${licences}`,
    };
  }
  const removed = entries.filter((entry) => entry.listedUntil !== null);
  if (removed.length > 0) {
    const listText = [...new Set(removed.map((entry) => LIST_NAMES[entry.list]))].join(" and ");
    const listedUntil = removed
      .map((entry) => entry.listedUntil)
      .filter((value): value is string => typeof value === "string")
      .sort()
      .at(-1);
    return {
      asOf,
      state: "listed_until",
      entries,
      listedFromSource: null,
      listedFromNotice: null,
      listedFromEstimated: false,
      message: `listed on the ${listText} until ${listedUntil}; not listed as of ${asOf}`,
    };
  }
  return {
    asOf,
    state: "not_listed",
    entries: [],
    listedFromSource: null,
    listedFromNotice: null,
    listedFromEstimated: false,
    message: `no match on the indexed lists as of ${asOf} — not a clearance`,
  };
}
