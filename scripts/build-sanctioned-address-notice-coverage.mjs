#!/usr/bin/env node
/**
 * Generate packages/preflight/src/sanctioned-address-notice-coverage.ts from
 * docs/state/sanctions/notice-address-coverage.json (#2143).
 *
 * The JSON is the single authority: this script copies each of the 514 present OFAC SDN
 * addresses' date source (notice | snapshot), the notice document number / action date /
 * publication date when notice-dated, and the measured counts. `--check` fails when the
 * committed module no longer matches the JSON, so the address screen cannot drift from
 * the scan. No count is hand-typed.
 *
 *   node scripts/build-sanctioned-address-notice-coverage.mjs
 *   node scripts/build-sanctioned-address-notice-coverage.mjs --check
 *   node scripts/build-sanctioned-address-notice-coverage.mjs \
 *     --in docs/state/sanctions/notice-address-coverage.json \
 *     --out packages/preflight/src/sanctioned-address-notice-coverage.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_IN = join(ROOT, "docs", "state", "sanctions", "notice-address-coverage.json");
export const DEFAULT_OUT = join(ROOT, "packages", "preflight", "src", "sanctioned-address-notice-coverage.ts");
export const GENERATOR = "scripts/build-sanctioned-address-notice-coverage.mjs";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DOCUMENT_NUMBER = /^\d{4}-\d{5}$/;

function option(args, flag) {
  const index = args.indexOf(flag);
  if (index < 0) return null;
  const value = args[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`${flag} needs a value`);
  return value;
}

/** Sum the measured coverage, asserting the JSON is internally consistent before it is copied. */
export function coverageSummary(coverage) {
  const covered = coverage?.covered;
  if (!covered || typeof covered !== "object") throw new Error("coverage JSON has no covered block");
  const { singular, pluralNew, total, of } = covered;
  for (const [name, value] of Object.entries({ singular, pluralNew, total, of })) {
    if (!Number.isInteger(value) || value < 0) throw new Error(`covered.${name} is not a count: ${value}`);
  }
  const matches = coverage.matches;
  const fallbacks = coverage.snapshotFallbacks;
  if (!Array.isArray(matches) || !Array.isArray(fallbacks)) {
    throw new Error("coverage JSON has no matches / snapshotFallbacks arrays");
  }
  if (matches.length !== total) {
    throw new Error(`covered.total ${total} does not equal matches.length ${matches.length}`);
  }
  if (fallbacks.length !== coverage.uncovered) {
    throw new Error(`uncovered ${coverage.uncovered} does not equal snapshotFallbacks.length ${fallbacks.length}`);
  }
  if (total + coverage.uncovered !== of) {
    throw new Error(`covered ${total} + uncovered ${coverage.uncovered} does not equal of ${of}`);
  }
  if (singular + pluralNew !== total) {
    throw new Error(`singular ${singular} + pluralNew ${pluralNew} does not equal total ${total}`);
  }
  const percent = of === 0 ? 0 : Math.round((total / of) * 1000) / 10;
  return { singular, pluralNew, total, of, percent, uncovered: coverage.uncovered };
}

/** The per-address records, sorted by address so a refresh only moves a row when its data changes. */
export function buildCoverageRecords(coverage) {
  const summary = coverageSummary(coverage);
  const records = [];
  const seen = new Map();

  for (const match of coverage.matches) {
    if (!match || typeof match.address !== "string" || !match.address) {
      throw new Error("a match row has no address");
    }
    if (match.listedFromSource !== "notice" || match.source !== "notice") {
      throw new Error(`${match.address}: a match row must carry listedFromSource "notice"`);
    }
    if (!DOCUMENT_NUMBER.test(match.documentNumber ?? "")) {
      throw new Error(`${match.address}: missing Federal Register document number`);
    }
    if (!DATE.test(match.actionDate ?? "") || !DATE.test(match.publicationDate ?? "")) {
      throw new Error(`${match.address}: notice row is missing actionDate or publicationDate`);
    }
    const record = {
      address: match.address,
      listedFromSource: "notice",
      listedFromEstimated: false,
      listedFrom: null,
      listedFromNotice: {
        documentNumber: match.documentNumber,
        actionDate: match.actionDate,
        publicationDate: match.publicationDate,
      },
      title: match.title,
      noticeCorpus: match.noticeCorpus,
      documentUrl: match.documentUrl,
      noticeDocumentNumbers: [...(match.noticeDocumentNumbers ?? [match.documentNumber])].sort(),
    };
    records.push(record);
    seen.set(match.address, record);
  }

  for (const fallback of coverage.snapshotFallbacks) {
    if (!fallback || typeof fallback.address !== "string" || !fallback.address) {
      throw new Error("a snapshot fallback row has no address");
    }
    if (fallback.listedFromSource !== "snapshot" || fallback.source !== "snapshot") {
      throw new Error(`${fallback.address}: a fallback row must carry listedFromSource "snapshot"`);
    }
    if (fallback.listedFromEstimated !== true) {
      throw new Error(`${fallback.address}: a snapshot row must carry listedFromEstimated: true`);
    }
    if (!DATE.test(fallback.listedFrom ?? "")) {
      throw new Error(`${fallback.address}: a snapshot row must carry the first-seen snapshot date`);
    }
    if (
      fallback.documentNumber !== null ||
      fallback.actionDate !== null ||
      fallback.publicationDate !== null
    ) {
      throw new Error(`${fallback.address}: a snapshot row must not carry a notice date`);
    }
    if (seen.has(fallback.address)) throw new Error(`${fallback.address}: duplicated across matches and fallbacks`);
    const record = {
      address: fallback.address,
      listedFromSource: "snapshot",
      listedFromEstimated: true,
      listedFrom: fallback.listedFrom,
      listedFromNotice: null,
    };
    records.push(record);
    seen.set(fallback.address, record);
  }

  if (records.length !== summary.of) {
    throw new Error(`records ${records.length} do not equal covered.of ${summary.of}`);
  }
  const noticeRows = records.filter((record) => record.listedFromSource === "notice").length;
  if (noticeRows !== summary.total) throw new Error(`notice rows ${noticeRows} do not equal covered.total ${summary.total}`);
  return records.sort((a, b) => a.address.localeCompare(b.address));
}

export function coverageMeta(coverage) {
  const summary = coverageSummary(coverage);
  return {
    schemaVersion: 1,
    generator: GENERATOR,
    source: "docs/state/sanctions/notice-address-coverage.json",
    readDate: coverage.readDate,
    reference: coverage.reference?.source ?? "R968/R969 research notes (2026-12-27)",
    covered: {
      singular: summary.singular,
      pluralNew: summary.pluralNew,
      total: summary.total,
      of: summary.of,
      percent: summary.percent,
    },
    uncovered: summary.uncovered,
    uncoveredNote:
      "The uncovered addresses are SDN-only or press-release listings: no Federal Register notice title carries " +
      "them. Their date is the snapshot first-seen (estimated), never an invented notice date.",
    rule:
      'listedFromSource is "notice" when a Federal Register OFAC notice carries the address (documentNumber, ' +
      "actionDate, publicationDate) and \"snapshot\" when no notice was found (listedFromEstimated true; listedFrom " +
      "is the first snapshot date the address was seen).",
  };
}

export function renderCoverageModule(coverage) {
  const meta = coverageMeta(coverage);
  const records = buildCoverageRecords(coverage);
  const recordLines = records.map((record) => `  ${JSON.stringify(record)},`).join("\n");
  return `/**
 * Generated by ${GENERATOR} — do not edit.
 *
 * Source: \`docs/state/sanctions/notice-address-coverage.json\` (read ${meta.readDate}), generated by
 * \`scripts/join-address-notices-fr.mjs\` (#2142). R969 (${meta.readDate}): the Federal Register notice
 * ceiling is ${meta.covered.total} of ${meta.covered.of} (${meta.covered.percent.toFixed(1)}%) present OFAC SDN addresses;
 * ${meta.uncovered} are snapshot first-seen — SDN-only or press-release listings, no Federal Register notice title
 * carries them. R969 read the Federal Register corpus on ${meta.readDate}.
 *
 * Each record is one of the ${meta.covered.of} present OFAC SDN addresses. \`listedFromSource\` follows the scan:
 * "notice" with the notice's documentNumber / actionDate / publicationDate when notice-dated, or "snapshot" with
 * \`listedFromEstimated: true\`, the snapshot first-seen in \`listedFrom\`, and no notice date. An estimated date is
 * labelled estimated; no date is invented for the ${meta.uncovered}.
 *
 * Refresh with \`node ${GENERATOR}\`; \`--check\` fails when this file no longer matches the JSON.
 */

export type SanctionedAddressListedFromSource = "notice" | "snapshot";

/** The Federal Register notice that carries a notice-dated address (#2143). */
export interface SanctionedAddressListedFromNotice {
  documentNumber: string;
  actionDate: string;
  publicationDate: string;
}

export type SanctionedAddressNoticeCorpus = "singular" | "plural" | "plural-variant";

export interface SanctionedAddressNoticeCoverageRecord {
  address: string;
  listedFromSource: SanctionedAddressListedFromSource;
  /** True when no Federal Register notice carries the address: the date is the snapshot first-seen (estimated). */
  listedFromEstimated: boolean;
  /** The first snapshot date the address was seen in; null on a notice-dated row. */
  listedFrom: string | null;
  /** The notice that carries the address; null on a snapshot row. */
  listedFromNotice: SanctionedAddressListedFromNotice | null;
  title?: string;
  noticeCorpus?: SanctionedAddressNoticeCorpus;
  documentUrl?: string;
  noticeDocumentNumbers?: readonly string[];
}

export interface SanctionedAddressNoticeCoverageMeta {
  schemaVersion: number;
  generator: string;
  source: string;
  readDate: string;
  reference: string;
  /** The measured coverage of the ${meta.covered.of} present OFAC SDN addresses. */
  covered: {
    singular: number;
    pluralNew: number;
    total: number;
    of: number;
    /** covered.total / covered.of as a percentage, one decimal (${meta.covered.percent.toFixed(1)}%). */
    percent: number;
  };
  uncovered: number;
  uncoveredNote: string;
  rule: string;
}

export const SANCTIONED_ADDRESS_NOTICE_COVERAGE_META: SanctionedAddressNoticeCoverageMeta = ${JSON.stringify(meta, null, 2)};

export const SANCTIONED_ADDRESS_NOTICE_COVERAGE: readonly SanctionedAddressNoticeCoverageRecord[] = [
${recordLines}
];
`;
}

function main() {
  const args = process.argv.slice(2);
  const input = option(args, "--in") ?? DEFAULT_IN;
  const out = option(args, "--out") ?? DEFAULT_OUT;
  const coverage = JSON.parse(readFileSync(input, "utf8"));
  const rendered = renderCoverageModule(coverage);
  if (args.includes("--check")) {
    let current;
    try {
      current = readFileSync(out, "utf8");
    } catch {
      console.error(`notice-coverage: cannot read ${out}`);
      process.exit(2);
    }
    if (current !== rendered) {
      console.error(`notice-coverage: ${out} is stale — run node ${GENERATOR}`);
      process.exit(1);
    }
    const meta = coverageMeta(coverage);
    console.log(
      `notice-coverage: ok — ${meta.covered.total} of ${meta.covered.of} notice-dated (${meta.covered.percent.toFixed(1)}%), ` +
        `${meta.uncovered} snapshot first-seen`,
    );
    return;
  }
  writeFileSync(out, rendered);
  const meta = coverageMeta(coverage);
  console.log(
    `notice-coverage: wrote ${out} — ${meta.covered.total} of ${meta.covered.of} notice-dated (${meta.covered.percent.toFixed(1)}%), ` +
      `${meta.uncovered} snapshot first-seen`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
