/**
 * The data that appears on a Vouch pass, derived from one signed mandate.
 *
 * This module decides **display**, never authority: `active` here means "not revoked, not expired, and
 * inside its issued window" based on inputs the caller supplies. The endpoint (#423) owns the live
 * verdict; a pass is a reminder, and its QR is the product.
 */

import { networkLine, type Mandate, type Revocation } from "@paystage/mandate";
import { InvalidMandateError } from "./errors.js";

/**
 * One label map for every pass surface (#1037). The names moved to `@paystage/mandate`; this package
 * re-exports them under the names its own callers already use.
 */
export {
  NETWORK_LABELS,
  networkLabel,
  networkLine,
  networkLine as formatNetworkLine,
} from "@paystage/mandate";

/** The public page a pass QR points at. #423/#436 own the answer behind it. */
export const VERIFICATION_BASE = "https://paystage.xyz/m/";

/** The sibling brand. PayStage appears only in the "vouched by" line. */
export const PASS_BRAND = "VouchGuard";
export const VOUCHED_BY = "vouched by PayStage";

/** Every pass is a snapshot; the face says so instead of inventing a live remaining figure. */
export const PASS_STATUS = "SNAPSHOT";

export type MandateState = "active" | "revoked" | "expired" | "not-yet-active";

export interface StateInput {
  /** Injectable clock; defaults to wall time. */
  now?: Date;
  /** Signed revocation statements the caller has seen. Any matching serial blocks generation. */
  revocations?: readonly Revocation[];
  /** Convenience for a caller that already knows the serial was revoked. */
  revoked?: boolean;
}

/**
 * Reject an object that is not shaped like a signed mandate. This does **not** verify the ES256
 * signature — the generator has no published key set and is not a verifier — but it refuses to print a
 * pass for an object with no signature at all, which is the difference between a mandate and a note.
 */
export function assertSignedMandate(mandate: unknown): asserts mandate is Mandate {
  if (mandate === null || typeof mandate !== "object") throw new InvalidMandateError("the value is not an object");
  const value = mandate as Partial<Mandate>;
  if (typeof value.serial !== "string" || value.serial.trim() === "") throw new InvalidMandateError("serial is missing");
  if (typeof value.principal !== "string" || value.principal.trim() === "") {
    throw new InvalidMandateError("principal is missing");
  }
  if (typeof value.agent !== "string" || value.agent.trim() === "") throw new InvalidMandateError("agent is missing");
  if (typeof value.signature !== "string" || value.signature.trim() === "") {
    throw new InvalidMandateError("no signature field — the object records a claim, not a grant");
  }
  if (value.scope === null || typeof value.scope !== "object") throw new InvalidMandateError("scope is missing");
  if (typeof value.scope.per_payment !== "string" || typeof value.scope.window_amount !== "string") {
    throw new InvalidMandateError("scope amounts are missing");
  }
  if (typeof value.scope.window_seconds !== "number") throw new InvalidMandateError("scope window is missing");
  if (typeof value.issued_at !== "string" || typeof value.expires_at !== "string") {
    throw new InvalidMandateError("issued_at or expires_at is missing");
  }
}

/**
 * The state this generator is willing to print. It does not verify signatures: the caller supplies
 * revocations it has already checked (or none), and a matching statement is treated as authoritative
 * even before its signature is checked. That is deliberately fail-closed for pass generation.
 */
export function mandateState(mandate: Mandate, input: StateInput = {}): MandateState {
  if (input.revoked === true) return "revoked";
  if (input.revocations?.some((revocation) => revocation?.serial === mandate.serial)) return "revoked";

  const now = input.now ?? new Date();
  const issued = Date.parse(mandate.issued_at);
  const expires = Date.parse(mandate.expires_at);
  if (Number.isNaN(issued) || Number.isNaN(expires)) return "expired";
  if (now.getTime() < issued) return "not-yet-active";
  if (now.getTime() > expires) return "expired";
  return "active";
}

/**
 * The short, readable-aloud reference (#502) — **kept for continuity, no longer printed as a code**.
 *
 * It was the QR's `altText` and the pass's SHORT CODE field, and it identifies nothing: `vch_DemoPass2026Vouch0000` reduces to
 * `vch-000`, and the verify page cannot resolve a short code at all — it wants the serial. A code that looks typeable and is not is
 * worse than no code, so the pass now prints the serial where a human reads it and this function is used only where a compact label is
 * genuinely wanted (a log line, not a document).
 */
export function shortCode(serial: string): string {
  const clean = String(serial ?? "").replace(/[^a-z0-9]/gi, "").toUpperCase();
  return `vch-${(clean.slice(-3) || "000").padStart(3, "0")}`;
}

/** `https://paystage.xyz/m/<serial>` — the only verification URL the pass carries. */
export function verificationUrl(serial: string): string {
  return `${VERIFICATION_BASE}${encodeURIComponent(serial)}`;
}

/**
 * The mandate has no asset/decimals field, so `$` is a display convention for whole units, not a claim
 * that the asset is USD. `paystage.xyz/m/<serial>` is where the seller checks the actual asset.
 */
export function formatUsd(value: string): string {
  const [whole, fraction = ""] = String(value).split(".");
  const decimals = fraction.length >= 2 ? fraction : fraction.padEnd(2, "0");
  return `$${whole}.${decimals}`;
}

/** A rolling window, named the same way `scripts/render-pass-assets.mjs` names it. */
export function formatWindow(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "per window";
  if (seconds === 86_400) return "per 24h";
  if (seconds % 86_400 === 0) return `per ${seconds / 86_400}d`;
  if (seconds % 3_600 === 0) return `per ${seconds / 3_600}h`;
  if (seconds % 60 === 0) return `per ${seconds / 60}m`;
  return `per ${seconds}s`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** `31 Jan 2027` — no locale, so a build machine and a phone print the same string. */
export function formatExpiry(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

export interface PassFace {
  brand: string;
  vouchedBy: string;
  serial: string;
  shortCode: string;
  principal: string;
  perPayment: string;
  windowAmount: string;
  /**
   * What is left today, or `null` when nothing knows.
   *
   * A mandate carries no spend record — it is an authority, not a ledger — so the pass cannot compute this by itself. `null` is rendered as
   * "not tracked", which is the honest value on a signed snapshot: the alternative is printing the window amount as if nothing had been
   * spent, and that claim survives on a phone long after it stops being true. The live pass (`webServiceURL` + push) is what turns this field
   * real, and it is filed as its own row.
   */
  remainingToday: string | null;
  /** The agent the mandate authorises — the hero of the card, because the mock (approved 2026-12-03) puts the agent above the limit. */
  agent: string;
  /** How the agent is labelled with its platform, e.g. `via Grok · research`. Rendered under the name. */
  agentVia: string;
  /** How the mandate is funded, printed on the pass because provenance is the product's argument. */
  fundedFrom: string;
  /**
   * The lifetime / 30-day ceiling, formatted, or `null` when the record has none.
   *
   * A stored VouchGuard pass carries this as `max_total_usdc`; a signed mandate's single rolling window
   * is the only ceiling it states, so that surface leaves this `null` rather than mislabelling its
   * window as a lifetime cap.
   */
  totalCap: string | null;
  /** `$50.00 per 30d`, or `null`. */
  totalCapLabel: string | null;
  /** The payees the record names. Empty means the row named none; the face prints no list then. */
  payees: string[];
  /** `Base · Base Sepolia`, or `null` when the record names no network. */
  networkLine: string | null;
  windowSeconds: number;
  windowLabel: string;
  expiresAt: string;
  expiryLabel: string;
  verificationUrl: string;
  /** `SNAPSHOT` — a pass is a record at issue, not a live ledger. */
  status: string;
}

/**
 * Format a payee list for the pass face: the first payee plus a count when there are more (preview:
 * `openai.com +2`). An absent list is stated as "not listed", never as an unlimited allowance.
 */
export function formatPayees(payees: readonly string[] | string | null | undefined): string {
  if (typeof payees === "string") {
    const text = payees.trim();
    return text !== "" ? text : "not listed";
  }
  if (!Array.isArray(payees)) return "not listed";
  const clean = payees.map((entry) => String(entry ?? "").trim()).filter(Boolean);
  if (clean.length === 0) return "not listed";
  return clean.length > 1 ? `${clean[0]} +${clean.length - 1}` : clean[0];
}

/**
 * The display record a stored VouchGuard pass row can produce.
 *
 * A `vouchguard_passes` row carries the limits, the expiry and the serial it was issued with, and no
 * signed mandate object: the store is a record of an issued pass, not a mandate authority. This type is
 * therefore the **display** input, deliberately separate from `Mandate`, so a pass built from a row never
 * claims a signature the row does not have. Every surface still formats through one function.
 */
export interface PassRecord {
  serial: string;
  principal: string;
  /** Legacy display name; stored passes prefer `agentLabel` / `agent_label`. */
  agent?: string;
  /** The label a stored pass row carries (`agent_label`); absent falls back to `YOUR AGENT`. */
  agentLabel?: string | null;
  /** Snake-case alias for a raw stored row passed straight to the face. */
  agent_label?: string | null;
  perPayment: string;
  windowAmount: string;
  windowSeconds: number;
  issuedAt: string;
  expiresAt: string;
  fundedFrom?: string;
  /** Lifetime ceiling; absent on a row that predates the column. */
  totalCap?: string;
  /** The window in days the total cap covers. Defaults to 30 when a cap is present. */
  totalWindowDays?: number;
  /** Payees the record names, printed as an allow-list. */
  payees?: readonly string[];
  /** CAIP-2 networks the record is limited to. Absent prints no network line. */
  allowedNetworks?: readonly string[];
}

/** All pass surfaces read this object, so Apple and Google cannot disagree about a number. */
export function passFaceFromRecord(record: PassRecord): PassFace {
  const rawTotalCap = record.totalCap;
  const totalCap = typeof rawTotalCap === "string" && rawTotalCap.trim() !== "" ? formatUsd(rawTotalCap) : null;
  const totalWindowDays = record.totalWindowDays ?? 30;
  const storedLabel = record.agentLabel ?? record.agent_label;
  const rawAgent = storedLabel != null && String(storedLabel).trim() !== "" ? String(storedLabel) : record.agent;
  return {
    brand: PASS_BRAND,
    vouchedBy: VOUCHED_BY,
    serial: record.serial,
    shortCode: shortCode(record.serial),
    principal: record.principal,
    perPayment: formatUsd(record.perPayment),
    windowAmount: formatUsd(record.windowAmount),
    remainingToday: null,
    agent: String(rawAgent ?? "").trim().toUpperCase() || "YOUR AGENT",
    agentVia: `via ${String(rawAgent ?? "your agent").trim() || "your agent"}`,
    fundedFrom: record.fundedFrom ?? "account credits",
    totalCap,
    totalCapLabel: totalCap === null ? null : `${totalCap} per ${totalWindowDays}d`,
    payees: Array.isArray(record.payees) ? record.payees.filter((payee): payee is string => typeof payee === "string" && payee.trim() !== "") : [],
    networkLine: networkLine(record.allowedNetworks),
    windowSeconds: record.windowSeconds,
    windowLabel: `per ${formatWindow(record.windowSeconds).replace(/^per /, "")}`,
    expiresAt: record.expiresAt,
    expiryLabel: formatExpiry(record.expiresAt),
    verificationUrl: verificationUrl(record.serial),
    status: PASS_STATUS,
  };
}

/** All pass surfaces read this object, so Apple and Google cannot disagree about a number. */
export function passFace(mandate: Mandate): PassFace {
  return passFaceFromRecord({
    serial: mandate.serial,
    principal: mandate.principal,
    agent: mandate.agent,
    perPayment: mandate.scope.per_payment,
    windowAmount: mandate.scope.window_amount,
    windowSeconds: mandate.scope.window_seconds,
    issuedAt: mandate.issued_at,
    expiresAt: mandate.expires_at,
    ...mandateExtras(mandate),
  });
}

/** A signed mandate's optional display fields, read structurally so an older object cannot break a face. */
function mandateExtras(mandate: Mandate): Pick<PassRecord, "allowedNetworks" | "payees"> {
  const scope = mandate.scope as { allowed_networks?: unknown; allowed_payees?: unknown };
  const out: Pick<PassRecord, "allowedNetworks" | "payees"> = {};
  if (Array.isArray(scope.allowed_networks)) {
    const allowedNetworks = scope.allowed_networks.filter((network): network is string => typeof network === "string");
    if (allowedNetworks.length > 0) out.allowedNetworks = allowedNetworks;
  }
  if (Array.isArray(scope.allowed_payees)) {
    const payees = scope.allowed_payees.filter((payee): payee is string => typeof payee === "string" && payee.trim() !== "");
    if (payees.length > 0) out.payees = payees;
  }
  return out;
}
