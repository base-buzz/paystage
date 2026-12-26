import SPONSOR_SCAN_FILE from "../../../../docs/state/sponsor-scan.json";
/**
 * **The third address in a `payTo ≠ revenue` explanation: the fee sponsor.**
 *
 * R106 (read 2026-12-07) decoded 54 Solana `PAYMENT-REQUIRED` challenges. Every one carries an
 * `extra.feePayer` that differs from its `payTo`, so the fee payer is a sponsor paying the network
 * fee, not a party taking a cut. The sponsors are few: four addresses across the 54 sellers, one of
 * them covering 45 (83%).
 *
 * **But the sponsor is optional (#1055).** R266 (measured 2026-12-12) re-fetched the eight incoming
 * USDC payments R249 had sampled from the active Solana payees: **0 of 8 contained either
 * advertised sponsor** — the buyer paid the fee in six and the payee in two. The two sponsors' own
 * transaction histories show them as the fee payer in 6 of 6 decoded transactions each, receiving
 * nothing, losing ~0.00001 SOL per transaction: the sponsor pays **SOL gas**, never a share of the
 * USDC. So the copy must say the fee is gas, that the sponsor can be absent, and that the 0-of-8 is
 * a small sample which may not all be x402 settlements.
 *
 * That finding is why the explanation below names **three** addresses — payer, `payTo`, sponsor —
 * rather than the two a transfer-only reading sees, and then qualifies the sponsor's role. The
 * source, its date and the read date travel with the copy (rule 28), and a test fails if the
 * sponsor clause, its numbers, its citation or its optionality is dropped.
 *
 * Sources: `docs/research/r106-solana-splits-are-invisible-but-the-sponsor-is-not.md`, 2026-12-07;
 * `docs/research/r266-the-solana-fee-sponsor-pays-gas-and-the-settlement-can-ignore-it.md`, 2026-12-12.
 * Nothing here is re-derived: the figures are those files' own.
 */
export const SPONSOR_CONCENTRATION = {
  /** Distinct fee sponsors across the sample. */
  sponsors: 4,
  /** Solana-capable sellers in the sample (60 hosts probed, 54 with a Solana `accepts` entry). */
  sellers: 54,
  /** Sellers covered by the largest single sponsor. */
  largestSponsorSellers: 45,
  /** The concentration as r106 states it: 45 of 54 is 83%. */
  largestSponsorSharePct: 83,
  /** The largest sponsor address, quoted from r106's table. */
  largestSponsor: "BENrLoUbndxoNMUS5JXApGMtNykLjFXXixMtpDwDR9SP",
  source: "docs/research/r106-solana-splits-are-invisible-but-the-sponsor-is-not.md",
  dated: "2026-12-07",
  readOn: "2026-12-10",
} as const;

/**
 * The measurement that makes the sponsor's role qualified rather than assumed (#1055).
 *
 * R266 re-fetched R249's eight incoming USDC payments with native balances and full account keys.
 * The figures are that file's; the caveat is part of the figure, not a disclaimer bolted on.
 */
export const SPONSOR_ABSENCE = {
  /** Incoming USDC payments, sampled 2026-12-12 from the active Solana payees (R249's sample). */
  settlements: 8,
  /** Of those, how many contained either advertised fee sponsor. */
  withAdvertisedSponsor: 0,
  /** Who paid the network fee instead: the buyer in six of the eight … */
  buyerPaidFee: 6,
  /** … and the payee in the other two. */
  payeePaidFee: 2,
  /** The sponsors' own decoded transactions: fee payer in every one, receiving nothing. */
  sponsorTxsDecoded: 6,
  sponsorTxsAsFeePayer: 6,
  /** Lamports of SOL gas per transaction, as R266 measured it (10,000–10,040). */
  gasLamportsMin: 10_000,
  gasLamportsMax: 10_040,
  measuredOn: "2026-12-12",
  source: "docs/research/r266-the-solana-fee-sponsor-pays-gas-and-the-settlement-can-ignore-it.md",
  /** R249 found 27 of 47 successful txs with no payee delta; nothing marks a Solana x402 settlement. */
  caveat: "the eight may not all be x402 settlements; the sample is small and nothing on chain marks one",
} as const;

/**
 * The optionality sentence, kept beside the concentration so every surface prints the same words.
 *
 * It states the sponsor is optional, that the fee is SOL gas rather than a cut of the USDC, the
 * 0-of-8 measurement with its date and window, and the caveat. A surface that prints the sponsor
 * concentration without this sentence says the sponsor is present when it need not be.
 */
export const FEE_SPONSOR_IS_OPTIONAL =
  "The fee sponsor is optional and can be absent from a settlement. It pays the network fee in SOL " +
  "gas when the settlement uses it, and it takes no cut of the USDC; a settlement may proceed " +
  "without it, and the buyer or the payee then pays the fee. Measured 2026-12-12: of " +
  `${SPONSOR_ABSENCE.settlements} incoming USDC payments sampled from the active Solana payees, ` +
  `${SPONSOR_ABSENCE.withAdvertisedSponsor} of ${SPONSOR_ABSENCE.settlements} contained either ` +
  `advertised sponsor — the buyer paid the fee in ${SPONSOR_ABSENCE.buyerPaidFee} and the payee in ` +
  `${SPONSOR_ABSENCE.payeePaidFee}. The sponsors' own transactions show them paying ` +
  `~${SPONSOR_ABSENCE.gasLamportsMin}–${SPONSOR_ABSENCE.gasLamportsMax} lamports of SOL per transaction ` +
  `and receiving nothing. Caveat: ${SPONSOR_ABSENCE.caveat}. Source: ${SPONSOR_ABSENCE.source}, ` +
  `${SPONSOR_ABSENCE.measuredOn}.`;

/**
 * The explanation that replaces a two-address read of `payTo ≠ revenue`.
 *
 * It names the payer, the `payTo` that receives the money **and** the fee sponsor — the third
 * address — then states the concentration with r106's own figures and citation, and qualifies the
 * sponsor with the 0-of-8 measurement. Keep this as one string so every surface prints the same
 * words and the guard checks the published copy, not a helper's intent.
 */
export const PAYTO_REVENUE_THIRD_ADDRESS =
  "payTo ≠ revenue, and the fee sponsor is a third address. A settlement does not carry two " +
  "addresses, it carries three: the payer, the payTo that receives the money, and — on Solana — the " +
  "fee sponsor in the challenge's extra.feePayer, which pays the network fee when the settlement " +
  "uses it. " +
  FEE_SPONSOR_IS_OPTIONAL +
  " The address receiving money is not the address paying fees, so a naive read of \"who is the " +
  "operator\" from the fee flow would name the sponsor, not the seller. The sponsor set is small: " +
  `${SPONSOR_CONCENTRATION.sponsors} fee sponsors cover the ${SPONSOR_CONCENTRATION.sellers} sampled Solana ` +
  `sellers, and one of them — ${SPONSOR_CONCENTRATION.largestSponsor} — covers ` +
  `${SPONSOR_CONCENTRATION.largestSponsorSellers} (${SPONSOR_CONCENTRATION.largestSponsorSharePct}%). ` +
  `Source: ${SPONSOR_CONCENTRATION.source}, ${SPONSOR_CONCENTRATION.dated} ` +
  `(read ${SPONSOR_CONCENTRATION.readOn}).`;

/**
 * True only when the copy names all three addresses in the settlement flow.
 *
 * A two-address explanation (payer + `payTo`) returns false, which is what the test asserts: the
 * guard fails on the regression the row exists to stop, not merely on a typo.
 */
export function explanationNamesThreeAddresses(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes("payer") &&
    lower.includes("payto") &&
    (lower.includes("fee sponsor") || lower.includes("feepayer")) &&
    lower.includes("three")
  );
}

/**
 * True only when the copy says the sponsor is optional, can be absent, and carries the 0-of-8.
 *
 * #1055: a sentence that says the sponsor "pays the network fee" without the optionality reads as
 * if every settlement routes through it, which R266 measured false.
 */
export function explanationSaysSponsorIsOptional(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes("optional") &&
    lower.includes("absent") &&
    text.includes(`${SPONSOR_ABSENCE.withAdvertisedSponsor} of ${SPONSOR_ABSENCE.settlements}`)
  );
}

/**
 * True when the copy calls the sponsor a party taking a cut of the payment.
 *
 * The sponsor's own account receives nothing (R266), so "the sponsor takes a cut" is the exact
 * inversion of the measurement. Matches "sponsor … cut/share/commission", not "no cut".
 */
export function explanationCallsSponsorAPartyToACut(text: string): boolean {
  const lower = text.toLowerCase();
  return /sponsor[^.]*\b(takes?|taking|gets?|receives?)\b[^.]*\b(cut|share|commission|percentage)\b/.test(lower);
}

/** The committed sponsor scan written by `bin/sponsor-scan.mjs` (#1056). */

export const SPONSOR_SCAN_PATH = "docs/state/sponsor-scan.json";
export const SPONSOR_SCAN = SPONSOR_SCAN_FILE as unknown as SponsorScanRecord;
export const SPONSOR_NOT_OBSERVED = "not observed";
const SPONSOR_SCAN_SCHEMA = "paystage-sponsor-scan/v1";

export interface SponsorScanPayee {
  address: string;
  txCount: number;
}

export interface SponsorScanSponsor {
  sponsor: string;
  label: string | null;
  advertisedBy?: string[];
  source: string | null;
  status: string;
  observed: boolean;
  txCount: number | null;
  txs?: number | null;
  decodedTxCount?: number | null;
  feePayerTxs?: number | null;
  usdcTxs?: number | null;
  feeLamports?: number | null;
  feeSol: number | null;
  distinctPayees: number | null;
  payees: SponsorScanPayee[];
  payeeAddresses?: string[];
  unreadableTxs?: number;
  window: { from: string | null; to: string | null; signatures?: number; decoded?: number };
}

export interface SponsorScanRecord {
  schema: string;
  scannedAt: string;
  source: {
    file?: string;
    rpc?: string;
    usdcMint?: string;
    method?: string;
    signatureLimit?: number | null;
    sponsorSet?: string;
    staticConcentration?: string;
  };
  window: { from: string | null; to: string | null; signatures: number; sponsorsObserved?: number };
  sponsors: SponsorScanSponsor[];
}

export interface SponsorPanelSponsor {
  sponsor: string;
  label: string | null;
  heading: string;
  observed: boolean;
  notObserved: string | null;
  txCount: number | null;
  feeSol: number | null;
  feeText: string | null;
  payeeCount: number | null;
  payees: SponsorScanPayee[];
  window: { from: string | null; to: string | null } | null;
  windowText: string | null;
  withheldGas: boolean;
  source: string | null;
  advertisedBy: string[];
}

export interface SponsorPanelModel {
  staticConcentration: typeof SPONSOR_CONCENTRATION;
  staticWindowText: string;
  scan: SponsorScanRecord;
  scannedAt: string | null;
  scanWindowText: string | null;
  scanSourceText: string;
  sponsors: SponsorPanelSponsor[];
}

/** SOL to at most 9 decimals, trimmed; `null` stays null and is never printed as 0. */
export function formatSol(value: number | null | undefined): string | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const fixed = value.toFixed(9).replace(/0+$/, "").replace(/\.$/, "");
  return `${fixed === "" ? "0" : fixed} SOL`;
}

export function sponsorScanProblems(scan: unknown): string[] {
  const problems: string[] = [];
  const record = scan as Partial<SponsorScanRecord> | null;
  if (!record || typeof record !== "object") return ["the sponsor scan is not an object"];
  if (record.schema !== SPONSOR_SCAN_SCHEMA) {
    problems.push(`schema is ${JSON.stringify(record.schema)}, not ${SPONSOR_SCAN_SCHEMA}`);
  }
  if (typeof record.scannedAt !== "string" || Number.isNaN(Date.parse(record.scannedAt))) {
    problems.push("scannedAt is missing or unreadable");
  }
  if (!record.window || typeof record.window !== "object") problems.push("the scan has no window");
  if (!Array.isArray(record.sponsors) || record.sponsors.length === 0) {
    problems.push("sponsors[] is missing or empty");
    return problems;
  }
  for (const [index, raw] of record.sponsors.entries()) {
    const sponsor = raw as Partial<SponsorScanSponsor>;
    const at = `sponsor[${index}] ${sponsor.label ?? sponsor.sponsor ?? "unnamed"}`;
    if (!sponsor || typeof sponsor.sponsor !== "string" || sponsor.sponsor === "") {
      problems.push(`${at} has no address`);
      continue;
    }
    if (typeof sponsor.observed !== "boolean") problems.push(`${at} has no boolean observed`);
    if (!sponsor.window || typeof sponsor.window !== "object") problems.push(`${at} has no window`);
    if (sponsor.observed) {
      if (!Number.isInteger(sponsor.txCount) || (sponsor.txCount ?? 0) <= 0) {
        problems.push(`${at} is observed without a positive txCount`);
      }
      if (!Number.isFinite(sponsor.feeSol) || (sponsor.feeSol ?? -1) < 0) {
        problems.push(`${at} is observed without a readable feeSol`);
      }
      if (!Number.isInteger(sponsor.distinctPayees) || (sponsor.distinctPayees ?? -1) < 0) {
        problems.push(`${at} is observed without a readable distinctPayees`);
      }
      if (!Array.isArray(sponsor.payees) || sponsor.payees.length !== sponsor.distinctPayees) {
        problems.push(`${at} distinctPayees does not equal payees.length`);
      }
      if (!sponsor.window?.from || !sponsor.window?.to) {
        problems.push(`${at} is observed without a from/to window`);
      }
    } else {
      if (sponsor.status !== SPONSOR_NOT_OBSERVED) {
        problems.push(`${at} has no txs but status is not "${SPONSOR_NOT_OBSERVED}"`);
      }
      for (const field of ["txCount", "feeSol", "distinctPayees"]) {
        const value = (sponsor as unknown as Record<string, unknown>)[field];
        if (value !== null) problems.push(`${at} has no txs but ${field} is ${JSON.stringify(value)}, not null`);
      }
    }
  }
  return problems;
}

export function buildSponsorPanelModel(scan: SponsorScanRecord = SPONSOR_SCAN): SponsorPanelModel {
  const scanWindowText =
    scan.window?.from && scan.window?.to ? `${scan.window.from} to ${scan.window.to}` : null;
  const sponsors = scan.sponsors.map((sponsor) => {
    const observed = sponsor.observed === true && Number.isInteger(sponsor.txCount) && (sponsor.txCount ?? 0) > 0;
    if (!observed) {
      return {
        sponsor: sponsor.sponsor,
        label: sponsor.label,
        heading: sponsor.label ? `${sponsor.label} (${sponsor.sponsor})` : sponsor.sponsor,
        observed: false,
        notObserved: SPONSOR_NOT_OBSERVED,
        txCount: null,
        feeSol: null,
        feeText: null,
        payeeCount: null,
        payees: [],
        window: null,
        windowText: null,
        withheldGas: false,
        source: sponsor.source ?? null,
        advertisedBy: sponsor.advertisedBy ?? [],
      };
    }
    const from = sponsor.window?.from ?? null;
    const to = sponsor.window?.to ?? null;
    const windowText = from && to ? `${from} to ${to}` : null;
    const feeText = formatSol(sponsor.feeSol);
    const withheldGas = feeText !== null && windowText === null;
    return {
      sponsor: sponsor.sponsor,
      label: sponsor.label,
      heading: sponsor.label ? `${sponsor.label} (${sponsor.sponsor})` : sponsor.sponsor,
      observed: true,
      notObserved: null,
      txCount: sponsor.txCount,
      feeSol: sponsor.feeSol,
      feeText: withheldGas ? null : feeText,
      payeeCount: sponsor.distinctPayees,
      payees: sponsor.payees ?? [],
      window: { from, to },
      windowText,
      withheldGas,
      source: sponsor.source ?? null,
      advertisedBy: sponsor.advertisedBy ?? [],
    };
  });
  const rpc = scan.source?.rpc ?? "unknown RPC";
  return {
    staticConcentration: SPONSOR_CONCENTRATION,
    staticWindowText: `sampled Solana challenges ${SPONSOR_CONCENTRATION.dated} (read ${SPONSOR_CONCENTRATION.readOn})`,
    scan,
    scannedAt: scan.scannedAt ?? null,
    scanWindowText,
    scanSourceText: `${SPONSOR_SCAN_PATH} — ${rpc}; ${scan.source?.method ?? "getSignaturesForAddress + getTransaction"}`,
    sponsors,
  };
}

/**
 * The panel guard. Returns a problem whenever the scan asks the panel to print a gas figure without
 * its window, or when rendered markup contains a gas figure outside a row carrying a window.
 */
export function sponsorPanelProblems(
  scan: SponsorScanRecord = SPONSOR_SCAN,
  markup?: string,
): string[] {
  const problems = sponsorScanProblems(scan);
  const model = buildSponsorPanelModel(scan);
  for (const sponsor of model.sponsors) {
    if (!sponsor.observed) continue;
    if (sponsor.feeSol !== null && !sponsor.windowText) {
      problems.push(`${sponsor.heading} has a gas figure without its window`);
    }
  }
  if (typeof markup === "string") {
    const rows = [...markup.matchAll(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/g)];
    for (const match of rows) {
      const attrs = match[1];
      const body = match[2];
      if (!/data-sponsor-row=/.test(attrs) && !/data-gas-figure=/.test(attrs)) continue;
      const printsGas = /data-gas-figure=/.test(attrs) || /\bSOL\b/.test(body);
      if (!printsGas) continue;
      const window = /data-gas-window="([^"]*)"/.exec(attrs)?.[1] ?? "";
      if (!/\d{4}-\d{2}-\d{2}T\S+\s+to\s+\d{4}-\d{2}-\d{2}T\S+/.test(window)) {
        problems.push("the panel prints a gas figure without its window");
      }
    }
    if (/data-gas-figure=/.test(markup) && !/<tr\b[^>]*data-gas-window="[^"]*"[^>]*>/.test(markup)) {
      problems.push("a gas figure is not in a row carrying its window");
    }
  }
  return problems;
}
