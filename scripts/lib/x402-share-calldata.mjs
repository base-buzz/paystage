/**
 * **The calldata evidence behind the x402 share (#2002)** — the derivation half, in plain JS so the
 * generator and the guard can run it without a build.
 *
 * The share is a count of USDC transfers to known x402 payees. That count says *who was paid*, not
 * *how the payment was made*: a plain ERC-20 transfer to a seller's payout address is counted exactly
 * like a facilitator settling an EIP-3009 authorisation. R849 measured the transaction calldata in the
 * penny band and recorded the counts in the row's source line; `scripts/fixtures/x402-share-calldata.source.json`
 * is the transcription, and this module turns it into the evidence the share note publishes.
 *
 * Two rules are built into the derivation, not into the copy:
 *
 *  1. **the shares are computed from the counts, never transcribed.** The transcription keeps only
 *     integers, and every percentage here is `count / band.transfers`, so a typed figure cannot
 *     disagree with the count beside it.
 *  2. **the witness has a stated limit.** The selector is read from the settlement transaction. The
 *     HTTP `PAYMENT-SIGNATURE` header is the payment payload the client sends with its request: it is
 *     not on chain, and no calldata can witness it. The note carries that sentence beside the numbers.
 *
 * The typed reader the page uses is `apps/console/src/lib/x402-share-calldata.ts`; it validates the
 * committed projection, never re-derives it.
 */

export const CALLDATA_SOURCE_SCHEMA = "paystage.x402-share-calldata.source/1";
export const EVIDENCE_SCHEMA = "paystage.x402-share-calldata/v1";

/** The EIP-3009 function a gasless x402 USDC payment goes through. */
export const TRANSFER_WITH_AUTHORIZATION_SELECTOR = "0xe3ee160e";
/** The x402 Permit2 proxy selector PayStage has seen settle the permit2 path. */
export const X402_PERMIT2_PROXY_SELECTOR = "0x4020a4f3";

/**
 * A percentage with two decimals, so a printed evidence figure keeps the precision it was stated
 * with (`98.70%`, not `98.7%`): at these magnitudes one decimal hides a whole class (`0.04%`). An
 * exact 100 is printed as `100%`, which is a fact about the whole, not a rounded estimate.
 */
export function formatEvidencePercent(share) {
  if (!Number.isFinite(share)) throw new Error(`formatEvidencePercent: ${share} is not a finite share`);
  const percent = share * 100;
  if (percent === 100) return "100%";
  return `${percent.toFixed(2)}%`;
}

/** Non-negative integer, or a problem naming the field. */
function countProblem(value, field) {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? null : `${field} is not a non-negative integer`;
}

/**
 * The guard's rule, on any rendered share note: **a share claim that quotes no calldata evidence is
 * red.** A "share claim" is a percentage in the note; "calldata evidence" is the witness
 * (calldata/selector) plus the EIP-3009 figure. Returns the problem, or null when the note is fine.
 *
 * The same rule is in `apps/console/src/lib/x402-share-calldata.ts`, which is the copy the rendered
 * test uses; this one is the copy the generator and the guard run.
 */
export function shareClaimProblem(note) {
  const percents = note.match(/\d+(?:\.\d+)?%/g) ?? [];
  if (percents.length === 0) return null;
  if (!/calldata|selector/i.test(note)) return `the note quotes ${percents[0]} with no calldata witness`;
  if (!/EIP-3009/.test(note)) return `the note quotes ${percents[0]} with no EIP-3009 evidence`;
  return null;
}

/**
 * Everything wrong with a transcription, as a list (empty is valid). Checked before any share is
 * derived, so a doctored fixture fails with a field name instead of a percentage that looks plausible.
 */
export function sourceProblems(source) {
  const problems = [];
  if (source === null || typeof source !== "object") return ["the transcription is not an object"];
  if (source.schema !== CALLDATA_SOURCE_SCHEMA) problems.push(`schema is "${String(source.schema)}", not ${CALLDATA_SOURCE_SCHEMA}`);
  if (typeof source.researchId !== "string" || source.researchId === "") problems.push("researchId is missing");
  if (typeof source.readAt !== "string" || !Number.isFinite(Date.parse(source.readAt))) problems.push("readAt is not a date");
  for (const field of ["what", "how", "whatItShows", "whatItDoesNotShow"]) {
    if (typeof source.witness?.[field] !== "string" || source.witness[field].trim() === "") problems.push(`witness.${field} is missing`);
  }
  if (typeof source.witness?.whatItDoesNotShow === "string" && !/PAYMENT-SIGNATURE/.test(source.witness.whatItDoesNotShow)) {
    problems.push("witness.whatItDoesNotShow does not name the PAYMENT-SIGNATURE header");
  }
  if (typeof source.witness?.whatItDoesNotShow === "string" && !/not on chain/.test(source.witness.whatItDoesNotShow)) {
    problems.push("witness.whatItDoesNotShow does not say the header is not on chain");
  }
  const band = source.band;
  if (!band || countProblem(band.transfers, "band.transfers")) problems.push("band.transfers is not a count");
  else if (band.transfers <= 0) problems.push("band.transfers is zero");
  if (band && countProblem(band.distinctTransactions, "band.distinctTransactions")) problems.push("band.distinctTransactions is not a count");
  if (band && band.previousBandTransfers !== undefined) {
    if (countProblem(band.previousBandTransfers, "band.previousBandTransfers")) problems.push("band.previousBandTransfers is not a count");
    else if (band.previousBandTransfers <= 0) problems.push("band.previousBandTransfers is zero");
  }
  if (band && typeof band.usd !== "number") problems.push("band.usd is not a number");
  if (band && typeof band.maxUsd !== "number") problems.push("band.maxUsd is not a number");
  if (band && typeof band.label === "string" && !/<= \$/.test(band.label)) problems.push("band.label does not state the price ceiling");
  if (!Array.isArray(source.classes) || source.classes.length === 0) {
    problems.push("classes is empty");
    return problems;
  }
  const seen = new Set();
  for (const [index, entry] of source.classes.entries()) {
    const at = `classes[${index}]`;
    if (!entry || typeof entry.id !== "string" || entry.id === "") problems.push(`${at}.id is missing`);
    else if (seen.has(entry.id)) problems.push(`${at}.id "${entry.id}" is repeated`);
    else seen.add(entry.id);
    if (typeof entry?.label !== "string" || entry.label === "") problems.push(`${at}.label is missing`);
    if (typeof entry?.selector !== "string" || !/^0x[0-9a-f]{8}$/.test(entry.selector)) problems.push(`${at}.selector is not a 4-byte selector`);
    const bad = countProblem(entry?.count, `${at}.count`);
    if (bad) problems.push(bad);
  }
  const sum = source.classes.reduce((total, entry) => total + (Number.isInteger(entry?.count) ? entry.count : 0), 0);
  if (band && Number.isInteger(band.transfers) && sum !== band.transfers) {
    problems.push(`the classes sum to ${sum}, not the band's ${band.transfers} transfers`);
  }
  const classUsd = source.classes.reduce((total, entry) => total + (typeof entry?.usd === "number" ? entry.usd : 0), 0);
  if (band && classUsd > band.usd + 1e-9) problems.push("the classes' USD exceeds the band's USD");
  const settlement = source.settlementPath?.count;
  if (countProblem(settlement, "settlementPath.count")) problems.push("settlementPath.count is not a count");
  else if (band && settlement > band.transfers) problems.push("settlementPath.count exceeds the band");
  if (typeof source.settlementPath?.definition !== "string" || source.settlementPath.definition === "") problems.push("settlementPath.definition is missing");
  const ax1 = source.ax1;
  if (!ax1 || countProblem(ax1.transfers, "ax1.transfers")) problems.push("ax1.transfers is not a count");
  if (ax1 && countProblem(ax1.transferWithAuthorization, "ax1.transferWithAuthorization")) problems.push("ax1.transferWithAuthorization is not a count");
  if (ax1 && countProblem(ax1.plainTransfer, "ax1.plainTransfer")) problems.push("ax1.plainTransfer is not a count");
  if (ax1 && Number.isInteger(ax1.transfers) && Number.isInteger(ax1.transferWithAuthorization) && ax1.transferWithAuthorization > ax1.transfers) {
    problems.push("ax1.transferWithAuthorization exceeds ax1.transfers");
  }
  if (ax1 && typeof ax1.payTo === "string" && !/^0x[0-9a-f]{40}$/.test(ax1.payTo)) problems.push("ax1.payTo is not lower-case EVM hex");
  const other = source.otherPayees;
  if (!other || countProblem(other.transfers, "otherPayees.transfers")) problems.push("otherPayees.transfers is not a count");
  if (other && countProblem(other.transferWithAuthorization, "otherPayees.transferWithAuthorization")) problems.push("otherPayees.transferWithAuthorization is not a count");
  if (band && ax1 && other && Number.isInteger(ax1.transfers) && Number.isInteger(other.transfers) && ax1.transfers + other.transfers !== band.transfers) {
    problems.push(`AX1 ${ax1.transfers} + other payees ${other.transfers} does not equal the band's ${band.transfers}`);
  }
  const twa = source.classes.find((entry) => entry?.id === "transferWithAuthorization");
  if (!twa) problems.push("no transferWithAuthorization class");
  else if (twa.selector !== TRANSFER_WITH_AUTHORIZATION_SELECTOR) problems.push(`transferWithAuthorization selector is ${twa.selector}, not ${TRANSFER_WITH_AUTHORIZATION_SELECTOR}`);
  if (!source.classes.find((entry) => entry?.id === "x402Permit2Proxy")) problems.push("no x402Permit2Proxy class");
  if (!source.classes.find((entry) => entry?.id === "plainTransfer")) problems.push("no plainTransfer class");
  return problems;
}

/** A share as a fraction of the band, and the percentage string the page prints beside it. */
function shareOf(count, total) {
  const share = total > 0 ? count / total : 0;
  return { share, sharePercent: formatEvidencePercent(share) };
}

/**
 * The committed evidence, derived: each class's share from its count, the settlement path, AX1's
 * EIP-3009 share, the one-line claim and the witness note. Throws on an invalid transcription rather
 * than publishing a share.
 */
export function deriveEvidence(source) {
  const problems = sourceProblems(source);
  if (problems.length > 0) throw new Error(`x402 share calldata: ${problems[0]}${problems.length > 1 ? ` (+${problems.length - 1} more)` : ""}`);
  const total = source.band.transfers;
  const classes = source.classes.map((entry) => ({ ...entry, ...shareOf(entry.count, total) }));
  const byId = (id) => {
    const found = classes.find((entry) => entry.id === id);
    if (!found) throw new Error(`x402 share calldata: no ${id} class`);
    return found;
  };
  const transferWithAuthorization = byId("transferWithAuthorization");
  const plainTransfer = byId("plainTransfer");
  const settlement = shareOf(source.settlementPath.count, total);
  const previousBandTransfers = source.band.previousBandTransfers;
  const previousBand =
    Number.isInteger(previousBandTransfers) && previousBandTransfers > 0
      ? { transfers: previousBandTransfers, ...shareOf(transferWithAuthorization.count, previousBandTransfers) }
      : null;
  const ax1Share = source.ax1.transfers > 0 ? source.ax1.transferWithAuthorization / source.ax1.transfers : 0;
  const otherShare = source.otherPayees.transfers > 0 ? source.otherPayees.transferWithAuthorization / source.otherPayees.transfers : 0;
  const thousands = (value) => value.toLocaleString("en-US");
  return {
    schema: EVIDENCE_SCHEMA,
    researchId: source.researchId,
    readAt: source.readAt,
    witness: source.witness,
    band: source.band,
    classes,
    transferWithAuthorization,
    settlementPath: { definition: source.settlementPath.definition, count: source.settlementPath.count, ...settlement },
    plainTransfer,
    ...(previousBand
      ? { previousBand: { transfers: previousBand.transfers, eip3009Share: previousBand.share, eip3009SharePercent: previousBand.sharePercent } }
      : {}),
    ax1: { ...source.ax1, shareTransferWithAuthorization: ax1Share, percentTransferWithAuthorization: formatEvidencePercent(ax1Share) },
    otherPayees: { ...source.otherPayees, shareTransferWithAuthorization: otherShare, percentTransferWithAuthorization: formatEvidencePercent(otherShare) },
    claim:
      `EIP-3009 transferWithAuthorization ${thousands(transferWithAuthorization.count)} of ${thousands(total)} (${transferWithAuthorization.sharePercent}` +
      (previousBand
        ? `; against R796's ${thousands(previousBand.transfers)} the same count is ${previousBand.sharePercent}`
        : "") +
      `), ` +
      `the EIP-3009 plus Permit2 settlement path ${thousands(source.settlementPath.count)} of ${thousands(total)} (${settlement.sharePercent}), ` +
      `plain transfer ${thousands(plainTransfer.count)} of ${thousands(total)} (${plainTransfer.sharePercent})`,
    note:
      `Witness: ${source.witness.what}, read with ${source.witness.how}. ` +
      `It shows ${source.witness.whatItShows}. It does not show ${source.witness.whatItDoesNotShow}`,
    notes: source.notes ?? {},
  };
}
