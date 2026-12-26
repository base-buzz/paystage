/**
 * **The calldata evidence behind the x402 share (#2002)** — the read side.
 *
 * The share is a count of USDC transfers to known x402 payees. That count says *who was paid*, not
 * *how the payment was made*: a plain ERC-20 transfer to a seller's payout address is counted exactly
 * like a facilitator settling an EIP-3009 authorisation. R849 measured the transaction calldata in the
 * penny band; `scripts/fixtures/x402-share-calldata.source.json` is the transcription and
 * `scripts/gen-x402-share-calldata.mjs` derives the committed evidence this module reads.
 *
 * The witness has a stated limit, and it is part of the evidence rather than a footnote: the selector
 * is read from the settlement transaction, while the HTTP `PAYMENT-SIGNATURE` header is the payment
 * payload the client sends with its request — it is not on chain, and no calldata can witness it.
 *
 * Pure: no network, no clock, no React. Every percentage in the committed evidence is re-derived from
 * a count before it is published; this reader refuses one that is not.
 */

export const EVIDENCE_SCHEMA = "paystage.x402-share-calldata/v1";

/** The EIP-3009 function a gasless x402 USDC payment goes through. */
export const TRANSFER_WITH_AUTHORIZATION_SELECTOR = "0xe3ee160e";
/** The x402 Permit2 proxy selector PayStage has seen settle the permit2 path. */
export const X402_PERMIT2_PROXY_SELECTOR = "0x4020a4f3";

export interface CalldataClass {
  id: string;
  label: string;
  selector: string;
  count: number;
  usd: number | null;
  /** `count / band.transfers`, re-derived by the generator. */
  share: number;
  /** `share` as printed (`98.70%`). */
  sharePercent: string;
}

export interface CalldataEvidence {
  schema: string;
  researchId: string;
  readAt: string;
  witness: { what: string; how: string; whatItShows: string; whatItDoesNotShow: string };
  band: { id: string; label: string; maxUsd: number; transfers: number; previousBandTransfers?: number; distinctTransactions: number; usd: number };
  classes: CalldataClass[];
  transferWithAuthorization: CalldataClass;
  settlementPath: { definition: string; count: number; share: number; sharePercent: string };
  plainTransfer: CalldataClass;
  /** R796's earlier band; R849's stated 98.70% re-derives from the same count over 12,912 while this pass reads 12,911. */
  previousBand?: { transfers: number; eip3009Share: number; eip3009SharePercent: string };
  ax1: { hosts: string[]; payTo: string; transfers: number; transferWithAuthorization: number; plainTransfer: number; shareTransferWithAuthorization: number; percentTransferWithAuthorization: string };
  otherPayees: { transfers: number; transferWithAuthorization: number; shareTransferWithAuthorization: number; percentTransferWithAuthorization: string };
  /** The one-line calldata claim the share note carries. */
  claim: string;
  /** The witness paragraph: what was read, and what it cannot show. */
  note: string;
  notes: Record<string, string>;
}

/**
 * The guard's rule, on any rendered share note: **a share claim that quotes no calldata evidence is
 * red.** A "share claim" is a percentage in the note; "calldata evidence" is the witness
 * (calldata/selector) plus the EIP-3009 figure. Returns the problem, or null when the note is fine.
 */
export function shareClaimProblem(note: string): string | null {
  const percents = note.match(/\d+(?:\.\d+)?%/g) ?? [];
  if (percents.length === 0) return null;
  if (!/calldata|selector/i.test(note)) return `the note quotes ${percents[0]} with no calldata witness`;
  if (!/EIP-3009/.test(note)) return `the note quotes ${percents[0]} with no EIP-3009 evidence`;
  return null;
}

/** The narrow reader; throws at import if the committed evidence does not satisfy it. */
export function readCalldataEvidence(input: unknown): CalldataEvidence {
  if (input === null || typeof input !== "object") throw new Error("x402 share calldata: not an object");
  const evidence = input as CalldataEvidence;
  if (evidence.schema !== EVIDENCE_SCHEMA) throw new Error(`x402 share calldata: schema is "${String(evidence.schema)}", not ${EVIDENCE_SCHEMA}`);
  if (!evidence.band || !(evidence.band.transfers > 0)) throw new Error("x402 share calldata: the band holds no transfer");
  if (!Array.isArray(evidence.classes) || evidence.classes.length === 0) throw new Error("x402 share calldata: no classes");
  const sum = evidence.classes.reduce((total, entry) => total + entry.count, 0);
  if (sum !== evidence.band.transfers) throw new Error(`x402 share calldata: the classes sum to ${sum}, not ${evidence.band.transfers}`);
  for (const entry of evidence.classes) {
    const expected = entry.count / evidence.band.transfers;
    if (Math.abs(entry.share - expected) > 1e-12) throw new Error(`x402 share calldata: ${entry.id} share does not re-derive from its count`);
    const printed = Number.parseFloat(entry.sharePercent);
    if (!Number.isFinite(printed) || Math.abs(printed - entry.share * 100) > 0.005) {
      throw new Error(`x402 share calldata: ${entry.id} percentage does not match its share`);
    }
  }
  if (!evidence.transferWithAuthorization || evidence.transferWithAuthorization.selector !== TRANSFER_WITH_AUTHORIZATION_SELECTOR) {
    throw new Error("x402 share calldata: no EIP-3009 transferWithAuthorization class");
  }
  if (typeof evidence.witness?.whatItDoesNotShow !== "string" || !/PAYMENT-SIGNATURE/.test(evidence.witness.whatItDoesNotShow) || !/not on chain/.test(evidence.witness.whatItDoesNotShow)) {
    throw new Error("x402 share calldata: the witness does not say the PAYMENT-SIGNATURE header is not on chain");
  }
  if (typeof evidence.claim !== "string" || !evidence.claim.includes(evidence.transferWithAuthorization.sharePercent)) {
    throw new Error("x402 share calldata: the claim does not quote the EIP-3009 share");
  }
  if (evidence.previousBand) {
    const expected = evidence.transferWithAuthorization.count / evidence.previousBand.transfers;
    if (Math.abs(evidence.previousBand.eip3009Share - expected) > 1e-12) {
      throw new Error("x402 share calldata: the previous band's share does not re-derive from its count");
    }
    const printed = Number.parseFloat(evidence.previousBand.eip3009SharePercent);
    if (!Number.isFinite(printed) || Math.abs(printed - expected * 100) > 0.005) {
      throw new Error("x402 share calldata: the previous band's percentage does not match its share");
    }
    if (!evidence.claim.includes(evidence.previousBand.eip3009SharePercent)) {
      throw new Error("x402 share calldata: the claim does not quote the previous band's stated EIP-3009 share");
    }
  }
  const problem = shareClaimProblem(evidence.note);
  if (problem !== null) throw new Error(`x402 share calldata: ${problem}`);
  return evidence;
}
