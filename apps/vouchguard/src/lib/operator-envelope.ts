/**
 * The operator's spend envelope (#1079).
 *
 * One revocable authority replaces fifteen per-payment approvals. The numbers here are the operator's
 * decision (2026-12-13) and are **not** changed by code: they are the defaults the dashboard offers when
 * issuing the pass, and a test pins them so a refactor cannot quietly widen the envelope.
 *
 * Two limits are worth spelling out:
 *
 *   - `totalCapUsdc` is a **lifetime** cap for this pass (the row also says "per 30 days"; the pass
 *     expires after 30 days, so the two are the same window here);
 *   - `per24hUsdc` is the daily ceiling over the fixed UTC day.
 *
 * The cap is not a funding action. A pass authorises payments an agent makes from a funded wallet; it
 * moves no money and the row that created it is explicit about that.
 */

export interface OperatorEnvelope {
  /** Lifetime / 30-day ceiling for the pass, whole USD. */
  totalCapUsdc: string;
  /** How many days `totalCapUsdc` covers. The pass expires inside one window. */
  totalWindowDays: number;
  /** Ceiling for one call. */
  perCallUsdc: string;
  /** Fixed UTC-day ceiling. */
  per24hUsdc: string;
  /** ISO instant. End of the day the operator named, so "expires 12 Jan" is not 00:01 on the 12th. */
  expiresAt: string;
  revocable: boolean;
  /** The only payees this envelope permits. EVM addresses compare case-insensitively. */
  payees: readonly string[];
  /** CAIP-2 network the envelope is limited to. #1037 puts this in the signed mandate; here it is a pass field. */
  allowedNetworks: readonly string[];
}

export const OPERATOR_ENVELOPE: OperatorEnvelope = {
  totalCapUsdc: "50.00",
  totalWindowDays: 30,
  perCallUsdc: "5.00",
  per24hUsdc: "10.00",
  expiresAt: "2027-01-12T23:59:59.999Z",
  revocable: true,
  payees: [
    "0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE",
    "0x209693Bc6afc0C5328bA36FaF03C514EF312287C",
  ],
  allowedNetworks: ["eip155:8453"],
};

/** The date input's value for the operator envelope. A bare date is stored as the end of that day. */
export function operatorExpiryDate(): string {
  return OPERATOR_ENVELOPE.expiresAt.slice(0, 10);
}

/** The form/default values a dashboard issue of the operator envelope uses. */
export function operatorIssueDefaults(): {
  maxPerCallUsdc: string;
  maxPer24hUsdc: string;
  maxTotalUsdc: string;
  expiresAt: string;
  payees: string;
  allowedNetworks: string[];
} {
  return {
    maxPerCallUsdc: OPERATOR_ENVELOPE.perCallUsdc,
    maxPer24hUsdc: OPERATOR_ENVELOPE.per24hUsdc,
    maxTotalUsdc: OPERATOR_ENVELOPE.totalCapUsdc,
    expiresAt: operatorExpiryDate(),
    payees: OPERATOR_ENVELOPE.payees.join("\n"),
    allowedNetworks: [...OPERATOR_ENVELOPE.allowedNetworks],
  };
}
