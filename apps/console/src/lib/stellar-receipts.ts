import RAW from "@/lib/stellar-receipts.generated.json";

/**
 * **Stellar USDC receipts beside Base-USDC demand (#1610, R581).**
 *
 * Stellar x402 settlement is a Soroban `invoke_host_function` calling the USDC Stellar Asset Contract, so the
 * payment appears in Horizon `asset_balance_changes`, not as a classic `payment` operation. This reader reads the
 * committed dated artifact derived from the R581 Horizon capture, which counted both `payment` ops and the SAC
 * transfers. A classic-payment-only reader returns 0 USDC for most of the 11 payees and would turn Stellar into a
 * checkbox; the artifact records that split so the page cannot hide it.
 *
 * Every figure, label and sentence on the page comes from the artifact mirror. The guard refuses a surface that
 * claims "checked box", reads the transfers as paid calls, or says Stellar demand equals Base demand.
 */

export interface StellarReceiptsPayee {
  payee: string;
  hosts: string[];
  transfers: number;
  usdc: string;
  usdcDisplay: string;
  senders: number;
  from: string | null;
  to: string | null;
  classicPaymentTransfers: number;
  classicPathPaymentTransfers: number;
  invokeHostFunctionTransfers: number;
}

export interface StellarReceiptsSender {
  address: string;
  shortAddress: string;
  transfers: number;
  usdc: string;
  usdcDisplay: string;
  payees: number;
  name?: string;
  kind?: string;
  label?: string;
  source?: string;
}

export interface StellarReceiptsArtifact {
  schema: string;
  measuredOn: string;
  readAt: string;
  network: string;
  source: string;
  sourceFile: string;
  researchFile: string;
  usdcIssuer: string;
  usdcSac: string;
  method: string;
  totals: {
    transfers: number;
    usdc: string;
    usdcDisplay: string;
    distinctSenders: number;
    payees: number;
    from: string;
    to: string;
  };
  methods: {
    invokeHostFunction: number;
    classicPayment: number;
    classicPathPayment: number;
  };
  classicOnly: {
    transfers: number;
    usdc: string;
    distinctSenders: number;
    payeesWithUsdc: number;
    payeesZero: number;
    zeroPayees: string[];
    note: string;
    perPayee: {
      payee: string;
      hosts: string[];
      classicPaymentTransfers: number;
      classicPathPaymentTransfers: number;
      invokeHostFunctionTransfers: number;
    }[];
  };
  dominantSenders: StellarReceiptsSender[];
  topTwoSharePct: number;
  payees: StellarReceiptsPayee[];
  copy: {
    headline: string;
    label: string;
    shortLabel: string;
    dominantSendersSentence: string;
    demandCaveat: string;
    classicOnlySentence: string;
    baseBeside: string;
  };
  evidence: {
    horizon: string;
    sourceFile: string;
    researchFile: string;
  };
}

export const STELLAR_RECEIPTS = RAW as unknown as StellarReceiptsArtifact;

/** Structural and copy problems on the committed artifact (empty = green). Used by tests and the render guard. */
export function stellarReceiptsProblems(artifact: StellarReceiptsArtifact = STELLAR_RECEIPTS): string[] {
  const problems: string[] = [];
  if (artifact?.schema !== "stellar-receipts/1") problems.push(`schema is ${String(artifact?.schema)}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(artifact?.measuredOn ?? "")) problems.push("measuredOn is not a date");
  const t = artifact?.totals;
  if (!t || !Number.isInteger(t.transfers) || t.transfers <= 0) problems.push("totals.transfers is not a positive integer");
  if (!t || !Number.isInteger(t.distinctSenders) || t.distinctSenders <= 0) problems.push("totals.distinctSenders is not a positive integer");
  if (!t || !Number.isInteger(t.payees) || t.payees <= 0) problems.push("totals.payees is not a positive integer");
  if (!t || typeof t.usdcDisplay !== "string" || t.usdcDisplay === "") problems.push("totals.usdcDisplay is missing");
  if (!artifact?.copy?.headline?.includes("Stellar is used but early")) problems.push("copy.headline is missing the 'Stellar is used but early' line");
  if (artifact?.copy?.label !== "USDC receipts on Stellar, not a paid-call count") problems.push("copy.label is not the required label");
  if (artifact?.copy?.shortLabel !== "receipts, not paid calls") problems.push("copy.shortLabel is not 'receipts, not paid calls'");
  if ((artifact?.dominantSenders?.length ?? 0) !== 2) problems.push("artifact does not name two dominant senders");
  if (!artifact?.dominantSenders?.every((sender) => typeof sender.label === "string" && sender.label.length > 0)) {
    problems.push("a dominant sender is missing its monitor/self-test label");
  }
  if (!artifact?.copy?.demandCaveat?.includes("monitor")) problems.push("copy.demandCaveat is missing the monitor-class caveat");
  if (artifact?.classicOnly?.payeesZero + artifact?.classicOnly?.payeesWithUsdc !== t?.payees) {
    problems.push("classic-only payee split does not sum to the payee count");
  }
  if (artifact?.methods?.invokeHostFunction + artifact?.methods?.classicPayment + artifact?.methods?.classicPathPayment !== t?.transfers) {
    problems.push("method split does not sum to the transfer count");
  }
  problems.push(...stellarReceiptsCopyProblems(JSON.stringify(artifact), "artifact"));
  return problems;
}

/** Fail closed if the artifact has lost the required facts before rendering the public panel. */
export function assertStellarReceiptsPublishable(artifact: StellarReceiptsArtifact = STELLAR_RECEIPTS): void {
  const problems = stellarReceiptsProblems(artifact);
  if (problems.length > 0) throw new Error(`Stellar receipts artifact cannot be published: ${problems.join("; ")}`);
}

/** Copy guard for a rendered Stellar receipts surface, returning problems (empty = green). */
export function stellarReceiptsCopyProblems(text: string, label = "surface"): string[] {
  const value = String(text ?? "");
  const problems: string[] = [];
  const forbidden: [RegExp, string][] = [
    [/checked\s+box/i, "claims Stellar is a checked box"],
    [/\b(?:1,278|1278)\s+paid\s+calls?\b/i, "reads 1,278 transfers as 1,278 paid calls"],
    [/\b(?:1,278|1278)\s+(?:transfers|receipts)\s+are\s+[^.\n]{0,24}\bpaid\s+calls?\b/i, "reads transfers as paid calls"],
    [/\btransfers?\s+are\s+\d[\d,]*\s+paid\s+calls?\b/i, "reads transfers as paid calls"],
    [/stellar\s+demand\s+(?:equals|is|matched)\s+base\s+demand/i, "claims Stellar demand equals Base demand"],
    [/\bequals\s+base\s+demand\b/i, "claims Stellar demand equals Base demand"],
  ];
  for (const [pattern, message] of forbidden) {
    if (pattern.test(value)) problems.push(`${label}: ${message}`);
  }
  for (const [pattern, message] of [
    [/Stellar is used but early/i, "missing the 'Stellar is used but early' line"],
    [/receipts,\s*not paid calls/i, "missing the 'receipts, not paid calls' label"],
    [/USDC receipts on Stellar,\s*not a paid-call count/i, "missing the 'USDC receipts on Stellar, not a paid-call count' label"],
    [/asset_balance_changes/i, "missing Horizon asset_balance_changes"],
    [/invoke_host_function/i, "missing Soroban invoke_host_function"],
  ] as [RegExp, string][]) {
    if (!pattern.test(value)) problems.push(`${label}: ${message}`);
  }
  return problems;
}

export function formatStellarCount(value: number): string {
  return value.toLocaleString("en-US");
}

export function formatStellarUsd(value: string): string {
  return `${value} USDC`;
}

export function stellarShortAddress(address: string): string {
  return address.length > 8 ? `${address.slice(0, 8)}…` : address;
}
