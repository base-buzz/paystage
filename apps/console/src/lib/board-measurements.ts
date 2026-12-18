/**
 * Proof-of-measurement submissions (#1176).
 *
 * The board already runs instruments — the probe that asks a URL for an x402 challenge, the directory
 * snapshot, the settlement index. This module lets anyone submit a claim about what those instruments
 * measured, re-runs the relevant check, and records an accepted/rejected verdict with the check that
 * decided it.
 *
 * **This is not a payment path.** Nothing here transfers a token or USDC; no buyer pays and no seller
 * receives. A `bond` is a recorded commitment — its address is the submitter credit and its status is
 * released on acceptance or slashed on rejection. Execution of a slash, if a token ever exists, is
 * outside this module and outside this endpoint.
 *
 * Pure on purpose: the evaluator takes the probe as an argument, so the tests can prove acceptance and
 * rejection without a network, and the route runs the same function against the real probe.
 */
import { createHash } from "node:crypto";
import { validateSubmitUrl } from "@/lib/board-submit";

export const CLAIM_KINDS = ["challenge", "dead_host", "payee_binding", "corrected_price"] as const;
export type ClaimKind = (typeof CLAIM_KINDS)[number];

export const VERDICT_TABLE = "board_verdicts";
export const VERDICTS_LIMIT = 100;
export const MAX_EVIDENCE_BYTES = 4096;
export const MAX_BOND_AMOUNT_DIGITS = 78;
export const MAX_COMMITMENT_LENGTH = 200;

/** The one check identifier recorded for each claim kind. Stored beside accepted and rejected alike. */
export const CHECK_IDS: Record<ClaimKind, string> = {
  challenge: "probe.challenge",
  dead_host: "probe.dead_host",
  payee_binding: "probe.payee_binding",
  corrected_price: "probe.corrected_price",
};

export type Verdict = "accepted" | "rejected";
export type BondStatus = "released" | "slashed";

export interface NormalizedClaim {
  kind: ClaimKind;
  /** A canonical public https URL; the same URL validates an SSRF-safe probe target. */
  target: string;
  /** Lower-case EVM address when the claim names one. */
  payee: string | null;
  /** Canonical decimal USDC price when the claim names one. */
  priceUsdc: string | null;
}

export interface NormalizedBond {
  /** Lower-case EVM address that posted the bond and receives the public credit. */
  address: string;
  /** Positive integer atomic units, as a decimal string. Recorded only — never transferred here. */
  amount: string;
  commitment: string | null;
}

export interface MeasurementSubmission {
  claim: NormalizedClaim;
  evidence: Record<string, unknown>;
  bond: NormalizedBond;
  /** SHA-256 over the canonical claim. Unique in storage: the same claim cannot earn twice. */
  claimHash: string;
}

export type ParseResult =
  | { ok: true; submission: MeasurementSubmission }
  | { ok: false; reason: string };

/** What the probe instrument returns — structurally identical to `ProbeResult` in board-probe.ts. */
export interface ProbeObservation {
  outcome: "challenged" | "no-challenge" | "unreachable";
  probedAt: string;
  status: number | null;
  payTo: string | null;
  network: string | null;
  priceUsdc: string | null;
  detail: string | null;
}

export type ProbeFn = (url: string) => Promise<ProbeObservation>;

export interface VerdictDecision {
  verdict: Verdict;
  /** The check that decided: `probe.challenge`, `probe.dead_host`, `probe.payee_binding` or `probe.corrected_price`. */
  check: string;
  /** Null for an accepted claim; one sentence for a rejected claim, stored and shown on the board. */
  reason: string | null;
  bondStatus: BondStatus;
  observed: {
    outcome: ProbeObservation["outcome"];
    status: number | null;
    probedAt: string;
    payTo: string | null;
    network: string | null;
    priceUsdc: string | null;
  };
}

/** A row as `board_verdicts` stores it. The SQL shape is in `apps/console/sql/board_verdicts.sql`. */
export interface BoardVerdictRow {
  id: string | number;
  claim_hash: string;
  claim: unknown;
  evidence: unknown;
  bond: unknown;
  submitter: string;
  verdict: Verdict;
  check_id: string;
  /** What the board's instrument observed on the deciding run. */
  observed: VerdictDecision["observed"] | null;
  reason: string | null;
  bond_status: BondStatus;
  created_at: string;
}

/* ---------- parsing ---------- */

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeKind(raw: unknown): ClaimKind | null {
  if (typeof raw !== "string") return null;
  const kind = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return (CLAIM_KINDS as readonly string[]).includes(kind) ? (kind as ClaimKind) : null;
}

/**
 * A target is a public https URL. A bare host is accepted as `https://<host>/` because a stranger
 * submitting a host should not have to remember the scheme, and then the same `validateSubmitUrl`
 * SSRF rule the listing endpoint uses runs before any probe.
 */
export function normalizeTarget(raw: unknown): { ok: true; url: string } | { ok: false; reason: string } {
  if (typeof raw !== "string") return { ok: false, reason: "target must be a URL string" };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, reason: "target is required" };
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const valid = validateSubmitUrl(withScheme);
  if (!valid.ok) return { ok: false, reason: `target: ${valid.reason}` };
  return { ok: true, url: valid.url };
}

export function normalizeAddress(raw: unknown): { ok: true; address: string } | { ok: false; reason: string } {
  if (typeof raw !== "string" || !/^0x[0-9a-fA-F]{40}$/i.test(raw.trim())) {
    return { ok: false, reason: "an EVM address (0x followed by 40 hex characters) is required" };
  }
  const address = raw.trim().toLowerCase();
  if (address === "0x0000000000000000000000000000000000000000") {
    return { ok: false, reason: "the zero address cannot post a bond or receive credit" };
  }
  return { ok: true, address };
}

/** Canonical positive decimal string: no leading zeros, no trailing fractional zeros, never scientific notation. */
export function normalizePrice(raw: unknown): string | null {
  let text: string;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    text = raw.toString();
  } else if (typeof raw === "string") {
    text = raw.trim();
  } else {
    return null;
  }
  if (!/^\d+(?:\.\d+)?$/.test(text)) return null;
  const [wholePart, fractionPart = ""] = text.split(".");
  const whole = wholePart.replace(/^0+(?=\d)/, "");
  const fraction = fractionPart.replace(/0+$/, "");
  const normalized = fraction ? `${whole}.${fraction}` : whole;
  if (/^0+$/.test(normalized.replace(".", ""))) return null;
  return normalized;
}

export function normalizeAmount(raw: unknown): { ok: true; amount: string } | { ok: false; reason: string } {
  if (typeof raw === "number") {
    if (!Number.isSafeInteger(raw) || raw <= 0) {
      return { ok: false, reason: "bond amount must be a positive integer (atomic units)" };
    }
    return { ok: true, amount: String(raw) };
  }
  if (typeof raw !== "string") {
    return { ok: false, reason: "bond amount must be a positive integer string in atomic units" };
  }
  const text = raw.trim();
  if (!/^[1-9]\d*$/.test(text)) {
    return { ok: false, reason: "bond amount must be a positive integer string in atomic units" };
  }
  if (text.length > MAX_BOND_AMOUNT_DIGITS) {
    return { ok: false, reason: `bond amount is longer than ${MAX_BOND_AMOUNT_DIGITS} digits` };
  }
  return { ok: true, amount: text };
}

/** The unique key for a claim: same kind, target, payee and price is the same claim, whoever submits it. */
export function claimHashFor(claim: NormalizedClaim): string {
  const canonical = JSON.stringify({
    kind: claim.kind,
    target: claim.target,
    payee: claim.payee,
    priceUsdc: claim.priceUsdc,
  });
  return createHash("sha256").update(canonical).digest("hex");
}

/**
 * Validate the request body `{ claim, evidence, bond }` before any instrument runs.
 *
 * A malformed request is a 400 and creates no verdict and slashes no bond. A well-formed claim runs the
 * check and gets a verdict — accepted or rejected — recorded either way.
 */
export function parseSubmission(body: unknown): ParseResult {
  if (!isPlainObject(body)) return { ok: false, reason: "the body must be a JSON object with claim, evidence and bond" };
  const { claim: rawClaim, evidence: rawEvidence, bond: rawBond } = body;

  if (!isPlainObject(rawClaim)) return { ok: false, reason: "claim must be an object" };
  const kind = normalizeKind(rawClaim.kind ?? rawClaim.type);
  if (!kind) {
    return { ok: false, reason: `claim.kind must be one of ${CLAIM_KINDS.join(", ")}` };
  }

  const target = normalizeTarget(rawClaim.target ?? rawClaim.url ?? rawClaim.host);
  if (!target.ok) return { ok: false, reason: target.reason };

  let payee: string | null = null;
  if (rawClaim.payee !== undefined && rawClaim.payee !== null) {
    const checked = normalizeAddress(rawClaim.payee);
    if (!checked.ok) return { ok: false, reason: `claim.payee: ${checked.reason}` };
    payee = checked.address;
  }

  let priceUsdc: string | null = null;
  const rawPrice = rawClaim.priceUsdc ?? rawClaim.price;
  if (rawPrice !== undefined && rawPrice !== null) {
    priceUsdc = normalizePrice(rawPrice);
    if (priceUsdc === null) return { ok: false, reason: "claim.priceUsdc must be a positive decimal USDC amount" };
  }

  if (kind === "payee_binding" && payee === null) {
    return { ok: false, reason: "a payee_binding claim needs claim.payee (the address the host binds to)" };
  }
  if (kind === "corrected_price" && priceUsdc === null) {
    return { ok: false, reason: "a corrected_price claim needs claim.priceUsdc (the price the host should quote)" };
  }
  if (kind === "dead_host" && (payee !== null || priceUsdc !== null)) {
    return { ok: false, reason: "a dead_host claim takes only a target — no payee and no price" };
  }

  if (!isPlainObject(rawEvidence)) {
    return { ok: false, reason: "evidence must be an object describing what was observed" };
  }
  const evidenceJson = JSON.stringify(rawEvidence);
  if (new TextEncoder().encode(evidenceJson).length > MAX_EVIDENCE_BYTES) {
    return { ok: false, reason: `evidence is larger than ${MAX_EVIDENCE_BYTES} bytes` };
  }
  if (Object.keys(rawEvidence).length === 0) {
    return { ok: false, reason: "evidence is required and must have at least one field" };
  }

  if (!isPlainObject(rawBond)) return { ok: false, reason: "bond must be an object with address and amount" };
  const address = normalizeAddress(rawBond.address ?? rawBond.submitter);
  if (!address.ok) return { ok: false, reason: `bond.address: ${address.reason}` };
  const amount = normalizeAmount(rawBond.amount);
  if (!amount.ok) return { ok: false, reason: amount.reason };
  let commitment: string | null = null;
  const rawCommitment = rawBond.commitment ?? rawBond.id;
  if (rawCommitment !== undefined && rawCommitment !== null) {
    if (typeof rawCommitment !== "string" || !rawCommitment.trim()) {
      return { ok: false, reason: "bond.commitment must be a non-empty string when present" };
    }
    if (rawCommitment.trim().length > MAX_COMMITMENT_LENGTH) {
      return { ok: false, reason: `bond.commitment is longer than ${MAX_COMMITMENT_LENGTH} characters` };
    }
    commitment = rawCommitment.trim();
  }

  const claim: NormalizedClaim = { kind, target: target.url, payee, priceUsdc };
  return {
    ok: true,
    submission: {
      claim,
      evidence: rawEvidence,
      bond: { address: address.address, amount: amount.amount, commitment },
      claimHash: claimHashFor(claim),
    },
  };
}

/* ---------- the check ---------- */

function notChallengedReason(observed: ProbeObservation): string {
  if (observed.outcome === "unreachable") {
    return "the host did not answer within the probe timeout, so no payment challenge was observed";
  }
  const status = observed.status === null ? "" : ` with HTTP ${observed.status}`;
  return `the host answered${status} without a payment challenge`;
}

function decision(
  claim: NormalizedClaim,
  observed: ProbeObservation,
  accepted: boolean,
  reason: string | null,
): VerdictDecision {
  return {
    verdict: accepted ? "accepted" : "rejected",
    check: CHECK_IDS[claim.kind],
    reason: accepted ? null : reason,
    bondStatus: accepted ? "released" : "slashed",
    observed: {
      outcome: observed.outcome,
      status: observed.status,
      probedAt: observed.probedAt,
      payTo: observed.payTo,
      network: observed.network,
      priceUsdc: observed.priceUsdc,
    },
  };
}

/**
 * Re-run the board's own instrument for the claim kind and decide.
 *
 * The submitter's evidence is recorded for audit, but it is never the label: the probe's answer is what
 * decides, exactly as the listing endpoint stores only the probe's outcome (#599).
 */
export async function evaluateClaim(claim: NormalizedClaim, probe: ProbeFn): Promise<VerdictDecision> {
  const observed = await probe(claim.target);

  if (claim.kind === "dead_host") {
    if (observed.outcome === "unreachable") return decision(claim, observed, true, null);
    return decision(
      claim,
      observed,
      false,
      `the host answered (${observed.outcome}${observed.status === null ? "" : `, HTTP ${observed.status}`}), so it is not a dead host`,
    );
  }

  if (observed.outcome !== "challenged") {
    return decision(claim, observed, false, notChallengedReason(observed));
  }

  if (claim.kind === "payee_binding") {
    if (!observed.payTo) {
      return decision(claim, observed, false, "the payment challenge carries no payee address to bind");
    }
    if (observed.payTo.toLowerCase() !== claim.payee) {
      return decision(
        claim,
        observed,
        false,
        `the payment challenge names payee ${observed.payTo}, not the claimed ${claim.payee}`,
      );
    }
    return decision(claim, observed, true, null);
  }

  if (claim.kind === "corrected_price") {
    const seen = normalizePrice(observed.priceUsdc);
    if (seen === null) {
      return decision(claim, observed, false, "the payment challenge carries no readable price to compare");
    }
    if (seen !== claim.priceUsdc) {
      return decision(
        claim,
        observed,
        false,
        `the payment challenge quotes ${observed.priceUsdc} USDC, not the claimed ${claim.priceUsdc}`,
      );
    }
    if (claim.payee && (observed.payTo ?? "").toLowerCase() !== claim.payee) {
      return decision(
        claim,
        observed,
        false,
        `the payment challenge names payee ${observed.payTo ?? "none"}, not the claimed ${claim.payee}`,
      );
    }
    return decision(claim, observed, true, null);
  }

  // challenge: the host answered with a payment challenge; any named payee/price on the claim must also agree.
  if (claim.payee && (observed.payTo ?? "").toLowerCase() !== claim.payee) {
    return decision(
      claim,
      observed,
      false,
      `the payment challenge names payee ${observed.payTo ?? "none"}, not the claimed ${claim.payee}`,
    );
  }
  if (claim.priceUsdc) {
    const seen = normalizePrice(observed.priceUsdc);
    if (seen !== claim.priceUsdc) {
      return decision(
        claim,
        observed,
        false,
        `the payment challenge quotes ${observed.priceUsdc ?? "no price"} USDC, not the claimed ${claim.priceUsdc}`,
      );
    }
  }
  return decision(claim, observed, true, null);
}

/* ---------- the board's view ---------- */

export interface MeasurementCredit {
  address: string;
  acceptedCount: number;
  lastAt: string;
}

export interface MeasurementView {
  accepted: BoardVerdictRow[];
  rejected: BoardVerdictRow[];
  credits: MeasurementCredit[];
  totals: {
    accepted: number;
    rejected: number;
    claimants: number;
  };
}

/**
 * Fold stored verdicts into the board view.
 *
 * The unique `claim_hash` constraint is the storage replay defence; this function applies the same rule
 * again so a duplicate row can never count twice on the page even if the database were ever missing the
 * constraint. The first row for a claim hash wins — the one that was recorded first.
 */
export function deriveMeasurementBoard(rows: BoardVerdictRow[]): MeasurementView {
  const seenClaims = new Set<string>();
  const unique: BoardVerdictRow[] = [];
  for (const row of rows) {
    const key = typeof row.claim_hash === "string" && row.claim_hash ? row.claim_hash : `id:${String(row.id)}`;
    if (seenClaims.has(key)) continue;
    seenClaims.add(key);
    unique.push(row);
  }

  const byNewest = (a: BoardVerdictRow, b: BoardVerdictRow) =>
    String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""));
  const accepted = unique.filter((row) => row.verdict === "accepted").sort(byNewest);
  const rejected = unique.filter((row) => row.verdict === "rejected").sort(byNewest);

  const creditsByAddress = new Map<string, MeasurementCredit>();
  for (const row of accepted) {
    const address = String(row.submitter ?? "").toLowerCase();
    if (!address) continue;
    const existing = creditsByAddress.get(address);
    if (existing) {
      existing.acceptedCount += 1;
      if (String(row.created_at ?? "") > existing.lastAt) existing.lastAt = String(row.created_at ?? "");
    } else {
      creditsByAddress.set(address, {
        address,
        acceptedCount: 1,
        lastAt: String(row.created_at ?? ""),
      });
    }
  }
  const credits = [...creditsByAddress.values()].sort(
    (a, b) => b.acceptedCount - a.acceptedCount || a.address.localeCompare(b.address),
  );

  return {
    accepted,
    rejected,
    credits,
    totals: { accepted: accepted.length, rejected: rejected.length, claimants: credits.length },
  };
}

/** The fields a stored claim carries, normalised for display without inventing anything. */
export interface ClaimFields {
  kind: string;
  target: string;
  payee: string | null;
  priceUsdc: string | null;
}

export function claimFields(claim: unknown): ClaimFields {
  if (!isPlainObject(claim)) {
    return { kind: "unreadable claim", target: "", payee: null, priceUsdc: null };
  }
  return {
    kind: typeof claim.kind === "string" ? claim.kind.replace(/_/g, " ") : "unknown kind",
    target: typeof claim.target === "string" ? claim.target : "unknown target",
    payee: typeof claim.payee === "string" && claim.payee ? claim.payee : null,
    priceUsdc: typeof claim.priceUsdc === "string" && claim.priceUsdc ? claim.priceUsdc : null,
  };
}

/** One-line human summary of a stored claim for the board. Never invents a field the claim did not carry. */
export function claimSummary(claim: unknown): string {
  if (!isPlainObject(claim)) return "unreadable claim";
  const fields = claimFields(claim);
  const extras: string[] = [];
  if (fields.payee) extras.push(`payee ${fields.payee}`);
  if (fields.priceUsdc) extras.push(`price ${fields.priceUsdc} USDC`);
  return `${fields.kind} · ${fields.target}${extras.length ? ` · ${extras.join(" · ")}` : ""}`;
}
