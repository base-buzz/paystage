/**
 * #2117 — the sanctioned-address index rebuild guard.
 *
 * Pure: no I/O, no imports, safe to call from a test or the builder. The guard answers one question:
 * may a rebuild of the sanctioned-address index replace the live index, or must it be refused while the
 * live index is kept? The six refusal conditions come from R953 (2026-12-26):
 *
 *   1. a failed or truncated fetch                 `<LIST> fetch failed: ...` / `<LIST> fetch looks truncated: ...`
 *   2. the address phrase is present, 0 parsed      `<LIST> phrase present, 0 parsed: parser drift`
 *   3. a >20% count drop against the baseline       `<LIST> dropped A → B: refuse until reviewed`
 *   4. an address that fails its family form check  `<LIST> address invalid: <address> (<reason>)`
 *   5. a list-date regression                        `<LIST> list date <new> < live <old>`
 *   6. an unreadable or incomplete file              `<LIST> file unreadable/incomplete`
 *
 * A new prefix is not a refusal when the address form validates; duplicates and growth are not refusals.
 * The prefix stays exactly as the publisher printed it.
 */

/** Display names used in refusal lines. The message names the list, not just its id. */
const LIST_NAMES = {
  "ofac-sdn": "SDN",
  "eu-fsf-consolidated": "EU",
  "uk-sanctions-list": "UK",
  "un-consolidated": "UN",
};

/** The current publisher prefix set on 2026-12-26 (SDN 16 + EU BSC/BTC + UK; union of the committed index). */
export const KNOWN_PREFIXES = Object.freeze([
  "BCH",
  "BNB",
  "BSC",
  "BTC",
  "BTG",
  "DASH",
  "DOGE",
  "ETC",
  "ETH",
  "LTC",
  "SOL",
  "TRX",
  "USDC",
  "USDT",
  "XBT",
  "XMR",
  "XVG",
  "ZEC",
]);

/** The six refusal conditions; `condition` on every refusal is one of these. */
export const REBUILD_GUARD_CONDITIONS = Object.freeze([
  "fetch",
  "phrase-present-zero-parsed",
  "count-drop",
  "invalid-address",
  "list-date-regression",
  "incomplete-file",
]);

/** Phrases R953 saw in the files. The surname "Wallet Sidi" never matches the EU phrase. */
const PHRASES = {
  "ofac-sdn": /\bDigital Currency Address\b/i,
  "uk-sanctions-list": /\bDigital Currency Address\b/i,
  "eu-fsf-consolidated": /\bblockchain\s+wallet\b/i,
};

function listName(id) {
  return LIST_NAMES[id] ?? String(id ?? "list");
}

function formatMb(bytes) {
  return `${(Number(bytes) / 1_000_000).toFixed(1)} MB`;
}

/**
 * The same address normalisation the builder uses, copied here so the guard has no import cycle:
 * trim, strip trailing clause punctuation, join whitespace inside a valid Tron address, lowercase EVM.
 */
export function normaliseGuardAddress(raw) {
  let value = String(raw ?? "").trim().replace(/[;,]+$/, "").trim();
  const compact = value.replace(/\s+/g, "");
  if (/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(compact)) return compact;
  if (/^0x[0-9a-fA-F]{40}$/.test(compact)) return compact.toLowerCase();
  return value;
}

/**
 * Check one printed address against the address-form families. This is prefix-agnostic where the
 * publisher has used a new prefix: only the address form matters. Two OFAC SDN legacy shapes seen on
 * 2026-12-26 are accepted explicitly (short Tron chunks of 20/26 chars under TRX/USDT; XMR's 64-95
 * character printed form); a 24-char Tron chunk is not one of them and is refused.
 */
export function checkAddressForm(raw, { listId = "", prefix = "" } = {}) {
  const printed = String(raw ?? "").trim();
  const hadSpace = /\s/.test(printed);
  const address = normaliseGuardAddress(printed);
  if (!address) return { ok: false, address, family: null, reason: "empty address" };

  if (/^0x/i.test(address)) {
    if (/^0x[0-9a-fA-F]{40}$/.test(address)) {
      return { ok: true, address, family: "evm", reason: null };
    }
    return {
      ok: false,
      address,
      family: null,
      reason: `0x address is ${address.length} chars, expected 42 (0x + 40 hex)`,
    };
  }

  if (/^T/.test(address)) {
    if (/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address)) {
      return { ok: true, address, family: "tron", reason: null };
    }
    // OFAC's SDN CSV printed a few Tron addresses short (20 and 26 chars) under TRX/USDT on
    // 2026-12-26; R953 recorded 0 invalid forms with that shape. Accept only those known lengths,
    // without whitespace, so a 24-char fragment is still refused.
    if (
      listId === "ofac-sdn" &&
      (prefix === "TRX" || prefix === "USDT") &&
      !hadSpace &&
      (address.length === 20 || address.length === 26) &&
      /^T[1-9A-HJ-NP-Za-km-z]+$/.test(address)
    ) {
      return { ok: true, address, family: "tron-legacy-short", reason: null };
    }
    const detail = `Tron address is ${address.replace(/\s+/g, "").length} chars, expected 34`;
    return {
      ok: false,
      address,
      family: null,
      reason: hadSpace ? `${detail} (space inside)` : detail,
    };
  }

  if (/^(bc|tb|ltc|tltc|bnb)1[a-z0-9]{20,}$/.test(address)) {
    return { ok: true, address, family: "bech32", reason: null };
  }
  if (/^(bitcoincash:|bchtest:)?[qp][a-z0-9]{30,}$/.test(address)) {
    return { ok: true, address, family: "cashaddr", reason: null };
  }
  // R953's Monero form check is 64-95 chars; Monero addresses start with 4 or 8. The committed SDN
  // also carries one 64-char hex value under XMR (the publisher's printed form), accepted explicitly.
  if (/^[48][0-9A-Za-z]{63,94}$/.test(address)) {
    return { ok: true, address, family: "monero", reason: null };
  }
  if (prefix === "XMR" && /^[0-9A-Fa-f]{64}$/.test(address)) {
    return { ok: true, address, family: "monero-printed", reason: null };
  }
  if (/^(t1|t3|zs|zc)[1-9A-HJ-NP-Za-km-z]{20,}$/.test(address)) {
    return { ok: true, address, family: "zcash", reason: null };
  }
  if (/^[1-9A-HJ-NP-Za-km-z]{25,44}$/.test(address)) {
    return { ok: true, address, family: "base58", reason: null };
  }

  return {
    ok: false,
    address,
    family: null,
    reason: `not a recognised address form (${address.length} chars)`,
  };
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* file-shape checks                                                                                                */
/* ---------------------------------------------------------------------------------------------------------------- */

function looksLikeXml(listId, text) {
  return /^\s*</.test(text) || listId === "eu-fsf-consolidated" || listId === "un-consolidated";
}

/** The root element's name, skipping the XML declaration, comments and processing instructions. */
function rootElementName(text) {
  let rest = text.replace(/^\uFEFF/, "");
  let changed = true;
  while (changed) {
    changed = false;
    const trimmed = rest.replace(/^\s+/, "");
    if (trimmed.startsWith("<?")) {
      const end = trimmed.indexOf("?>");
      if (end >= 0) {
        rest = trimmed.slice(end + 2);
        changed = true;
        continue;
      }
    }
    if (trimmed.startsWith("<!--")) {
      const end = trimmed.indexOf("-->");
      if (end >= 0) {
        rest = trimmed.slice(end + 3);
        changed = true;
        continue;
      }
    }
    rest = trimmed;
  }
  const match = /^<([A-Za-z_][\w:.-]*)(?:\s|\/|>)/.exec(rest);
  return match ? match[1] : null;
}

function xmlIsComplete(text) {
  const root = rootElementName(text);
  if (!root) return false;
  return text.trimEnd().endsWith(`</${root}>`);
}

/**
 * Scan CSV records with quoted fields (SDN remarks contain newlines inside quotes). Returns each
 * record's field count and whether the text ended inside an open quote.
 */
function scanCsvRecords(text) {
  const records = [];
  let inQuotes = false;
  let fieldCount = 1;
  let hasMeaningfulContent = false;
  const isIgnorable = (char) => /\s/.test(char) || char === "\u001a" || char === "\uFEFF";
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          index += 1;
          hasMeaningfulContent = true;
        } else {
          inQuotes = false;
        }
      } else {
        hasMeaningfulContent = true;
      }
      continue;
    }
    if (char === '"') {
      inQuotes = true;
      hasMeaningfulContent = true;
      continue;
    }
    if (char === ",") {
      fieldCount += 1;
      hasMeaningfulContent = true;
      continue;
    }
    if (char === "\n") {
      if (hasMeaningfulContent) records.push(fieldCount);
      fieldCount = 1;
      hasMeaningfulContent = false;
      continue;
    }
    if (!isIgnorable(char)) hasMeaningfulContent = true;
  }
  if (inQuotes) return { records, unterminatedQuote: true };
  if (hasMeaningfulContent) records.push(fieldCount);
  return { records, unterminatedQuote: false };
}

/**
 * A CSV is incomplete when the final record has fewer fields than the records before it, or when it
 * ends inside a quoted field. A complete UK/SND CSV ends on a full record; a fetch cut mid-line does not.
 */
function csvIsComplete(text) {
  const { records, unterminatedQuote } = scanCsvRecords(text);
  if (unterminatedQuote) return false;
  if (records.length === 0) return false;
  const last = records[records.length - 1];
  if (records.length > 1) {
    const maxPrior = Math.max(...records.slice(0, -1));
    if (maxPrior > 1 && last < maxPrior) return false;
  }
  return true;
}

function fileIsIncomplete(list, bytes) {
  if (list.parseError) return true;
  // `text === null` is the builder saying it tried and had no text; `text === undefined` means a
  // caller (e.g. the committed-index sanity run) did not supply the raw file for a shape check.
  if (bytes > 0 && list.text === null) return true;
  if (typeof list.text !== "string") return false;
  if (list.text.length === 0) return bytes > 0;
  if (looksLikeXml(list.id, list.text)) return !xmlIsComplete(list.text);
  return !csvIsComplete(list.text);
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* the guard                                                                                                        */
/* ---------------------------------------------------------------------------------------------------------------- */

function asListArray(lists) {
  if (Array.isArray(lists)) return lists;
  if (lists && typeof lists === "object") return Object.values(lists);
  return [];
}

/**
 * Evaluate a rebuild against the committed baseline. `lists` is an array (or id-keyed object) of
 *   { id, fetched, status, fetchError, bytes, expectedBytes, text, parsed: { addresses, clauses?, entries? },
 *     sourceDate, rows: [{ address, prefix }], parseError? }
 * and `baseline` is the committed meta (`{ lists: { [id]: { addresses, entries?, clauses?, sourceDate, bytes } } }`).
 * Returns `{ ok, refusals: [{ list, condition, message }] }`.
 */
export function evaluateAddressRebuild({ lists = [], baseline = null } = {}) {
  const refusals = [];
  const baselineLists = baseline?.lists ?? {};

  for (const list of asListArray(lists)) {
    const id = list?.id ?? null;
    const name = listName(id);
    const base = baselineLists[id] ?? null;
    const bytes = Number(list?.bytes ?? 0);
    const expectedBytes =
      list?.expectedBytes != null ? Number(list.expectedBytes) : base?.bytes != null ? Number(base.bytes) : null;
    const fetched = list?.fetched !== false;
    const status = list?.status ?? null;
    const fetchError = list?.fetchError ?? null;
    const parsed = list?.parsed ?? {};
    const addressCount = Number.isFinite(parsed.addresses)
      ? parsed.addresses
      : Number.isFinite(parsed.entries)
        ? parsed.entries
        : 0;

    // (a) failed or truncated fetch: one condition, two messages. A missing status is not a 200.
    if (!fetched || fetchError || status !== 200 || bytes === 0) {
      const detail = fetchError
        ? String(fetchError)
        : status != null && status !== 200
          ? `HTTP ${status}`
          : status == null
            ? "no HTTP status"
            : bytes === 0
              ? "empty body"
              : "not fetched";
      refusals.push({ list: id, condition: "fetch", message: `${name} fetch failed: ${detail}` });
      continue;
    }
    if (expectedBytes && bytes < 0.8 * expectedBytes) {
      refusals.push({
        list: id,
        condition: "fetch",
        message: `${name} fetch looks truncated: ${formatMb(bytes)} vs ${formatMb(expectedBytes)} last time`,
      });
      continue;
    }

    // (f) unreadable/incomplete file. A truncated or unreadable body must not be parsed further.
    if (fileIsIncomplete(list, bytes)) {
      refusals.push({ list: id, condition: "incomplete-file", message: `${name} file unreadable/incomplete` });
      continue;
    }

    // (b) the phrase is present but the parser found no address: parser drift, not a delisting.
    const phrase = PHRASES[id];
    if (phrase && typeof list?.text === "string" && phrase.test(list.text) && addressCount === 0) {
      refusals.push({
        list: id,
        condition: "phrase-present-zero-parsed",
        message: `${name} phrase present, 0 parsed: parser drift`,
      });
    }

    // (c) a >20% count drop against the committed baseline. SDN counts entries (114 on 2026-12-26);
    // EU/UK count addresses. A fresh build (no baseline) skips this check.
    if (base) {
      const baseCount =
        id === "ofac-sdn" ? (base.entries ?? base.addresses) : (base.addresses ?? base.entries);
      const currentCount =
        id === "ofac-sdn" ? (parsed.entries ?? parsed.addresses) : (parsed.addresses ?? parsed.entries);
      if (
        Number.isFinite(baseCount) &&
        baseCount > 0 &&
        Number.isFinite(currentCount) &&
        currentCount < 0.8 * baseCount
      ) {
        refusals.push({
          list: id,
          condition: "count-drop",
          message: `${name} dropped ${baseCount} → ${currentCount}: refuse until reviewed`,
        });
      }
    }

    // (d) every printed address must validate. The prefix is never compared to a known list: a new
    // prefix is accepted when the address form itself validates.
    const seenInvalid = new Set();
    const rows = Array.isArray(list?.rows) ? list.rows : [];
    for (const row of rows) {
      const raw = row?.address;
      const prefix = row?.prefix ?? "";
      const check = checkAddressForm(raw, { listId: id, prefix });
      if (check.ok) continue;
      const key = `${String(raw)}\u0000${String(prefix)}`;
      if (seenInvalid.has(key)) continue;
      seenInvalid.add(key);
      refusals.push({
        list: id,
        condition: "invalid-address",
        message: `${name} address invalid: ${String(raw)} (${check.reason})`,
      });
    }

    // (e) a list date older than the live list would re-add removed entries.
    if (base?.sourceDate && list?.sourceDate && String(list.sourceDate) < String(base.sourceDate)) {
      refusals.push({
        list: id,
        condition: "list-date-regression",
        message: `${name} list date ${list.sourceDate} < live ${base.sourceDate}`,
      });
    }
  }

  return { ok: refusals.length === 0, refusals };
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* dedupe                                                                                                           */
/* ---------------------------------------------------------------------------------------------------------------- */

/**
 * Dedupe rows on `(list, normaliseAddress(address), prefix)`, within a list and across lists.
 *
 * The same address under two prefixes is two rows; the same address in the UK and the SDN is two
 * rows (one per list, provenance kept); the same (list, address, prefix) printed twice is one row.
 * The prefix is returned exactly as printed (e.g. ARB is not uppercased or dropped).
 */
export function dedupeAddressRows(rows = []) {
  const seen = new Set();
  const kept = [];
  let removed = 0;

  for (const row of rows ?? []) {
    const list = String(row?.list ?? "");
    const address = normaliseGuardAddress(row?.address);
    const prefix = String(row?.prefix ?? "");
    const key = `${list}\u0000${address}\u0000${prefix}`;
    if (seen.has(key)) {
      removed += 1;
      continue;
    }
    seen.add(key);
    kept.push({ ...row, list, address, prefix });
  }

  const byList = new Map();
  const allAddresses = new Set();
  const allPrefixes = new Set();
  for (const row of kept) {
    allAddresses.add(row.address);
    allPrefixes.add(row.prefix);
    if (!byList.has(row.list)) {
      byList.set(row.list, { rows: 0, addresses: new Set(), prefixes: new Set() });
    }
    const entry = byList.get(row.list);
    entry.rows += 1;
    entry.addresses.add(row.address);
    entry.prefixes.add(row.prefix);
  }

  const countsByList = {};
  for (const [list, entry] of byList) {
    countsByList[list] = {
      rows: entry.rows,
      distinctAddresses: entry.addresses.size,
      prefixes: [...entry.prefixes].sort(),
    };
  }

  return {
    rows: kept,
    removed,
    counts: {
      total: kept.length,
      distinctAddresses: allAddresses.size,
      byList: countsByList,
    },
    prefixes: [...allPrefixes].sort(),
  };
}
