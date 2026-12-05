import manifest from "./notice-manifest.json";

/**
 * #732 — the first-product manifest: due-diligence notice fulfilment.
 *
 * R85 found that the buyer of unclaimed-property work is the **holder**, not the heir, because a holder owes a
 * due-diligence notice on property worth $50 or more at least 90 and not more than 180 days before filing. That makes
 * the product a per-obligation service with a statutory deadline rather than a hit rate.
 *
 * **A legal threshold is never typed from memory.** Every entry in {@link THRESHOLDS} carries the state, the statute
 * citation, the URL and the date it was read, plus the exact sentence, so a reader can check it and the guard can fail
 * when the sentence stops supporting the number. This module only exposes the committed record; it does not interpret
 * the statute and it does not decide whether any holder complied.
 *
 * **The product is a shape, not an implementation.** There is no holder dormant list in the repo, so no notice has been
 * generated or sent. {@link INPUT_FIELDS} and {@link OUTPUT_FIELDS} are the contract a run would have to satisfy, and
 * {@link IMPLEMENTATION_STATUS} says so plainly.
 */

export type ThresholdWindow = {
  minDaysBeforeFiling: number;
  maxDaysBeforeFiling: number | null;
};

export type Threshold = {
  id: string;
  state: string;
  statute: string;
  citation: string;
  edition: string;
  url: string;
  dateRead: string;
  amount: { usd: number; operator: string };
  window: ThresholdWindow;
  quote: string;
};

export type ShapeField = {
  name: string;
  type: string;
  note: string;
  enum?: string[];
};

export type NoticeManifest = {
  schema: string;
  row: number;
  readOn: string;
  firstProduct: {
    id: string;
    name: string;
    rank: number;
    soldTo: string;
    revenueShape: string;
    oneLine: string;
    whyFirst: string;
    implementationStatus: string;
    dataPresent: boolean;
    dataNote: string;
  };
  thresholds: Threshold[];
  input: { name: string; unit: string; requiredFields: ShapeField[] };
  output: {
    name: string;
    unit: string;
    requiredFields: ShapeField[];
    evidenceOfSending: { requiredFields: ShapeField[]; rule: string };
    neverEmitted: string;
  };
  complianceBoundary: {
    statement: string;
    weProvide: string[];
    weDoNotProvide: string[];
    requiredPhrases: string[];
  };
  guard: { script: string; rule: string };
};

export const NOTICE_MANIFEST = manifest as unknown as NoticeManifest;

/** The product name as it appears in the manifest. */
export const FIRST_PRODUCT = NOTICE_MANIFEST.firstProduct;
export const PRODUCT_NAME: string = FIRST_PRODUCT.name;
export const IMPLEMENTATION_STATUS: string = FIRST_PRODUCT.implementationStatus;

/** Every published threshold, each already carrying its citation and read date. */
export const THRESHOLDS: Threshold[] = NOTICE_MANIFEST.thresholds;

export const INPUT_FIELDS: ShapeField[] = NOTICE_MANIFEST.input.requiredFields;
export const OUTPUT_FIELDS: ShapeField[] = NOTICE_MANIFEST.output.requiredFields;
export const EVIDENCE_FIELDS: ShapeField[] = NOTICE_MANIFEST.output.evidenceOfSending.requiredFields;

/** The boundary sentence the manifest publishes, verbatim. */
export const COMPLIANCE_BOUNDARY: string = NOTICE_MANIFEST.complianceBoundary.statement;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * What a threshold is missing before it may be published.
 *
 * Rule 28: state, statute citation, URL and date read are all required, and the quote must still contain the amount and
 * both ends of the window it claims. A threshold with none of those is a number from memory, which is the defect this
 * product's specification exists to prevent.
 */
export function thresholdGaps(threshold: Threshold): string[] {
  const gaps: string[] = [];
  const id = threshold?.id || "(no id)";
  for (const field of ["state", "statute", "citation", "url", "dateRead"] as const) {
    const value = threshold?.[field];
    if (typeof value !== "string" || value.trim() === "") gaps.push(`${id}: no ${field}`);
  }
  if (threshold?.url && !/^https?:\/\//.test(threshold.url)) gaps.push(`${id}: url is not a URL`);
  if (threshold?.citation && !/§\s*\d+\.\d+/.test(threshold.citation)) gaps.push(`${id}: citation has no section`);
  if (threshold?.dateRead && !ISO_DATE.test(threshold.dateRead)) gaps.push(`${id}: dateRead is not an ISO date`);
  if (threshold?.statute && threshold.citation && !threshold.citation.includes(threshold.statute.match(/\d+\.\d+/)?.[0] ?? "\u0000")) {
    gaps.push(`${id}: citation does not name the statute`);
  }

  const quote = threshold?.quote ?? "";
  if (quote.trim() === "") gaps.push(`${id}: no quote`);
  if (typeof threshold?.amount?.usd === "number") {
    const amountText = threshold.amount.usd === 1000 ? "$1,000" : `$${threshold.amount.usd}`;
    if (!quote.includes(amountText)) gaps.push(`${id}: quote does not contain ${amountText}`);
  } else {
    gaps.push(`${id}: no amount`);
  }

  const min = threshold?.window?.minDaysBeforeFiling;
  const max = threshold?.window?.maxDaysBeforeFiling;
  if (typeof min !== "number" || min <= 0) gaps.push(`${id}: no minimum window in days`);
  else if (!quote.includes(`${min} days`)) gaps.push(`${id}: quote does not contain ${min} days`);
  if (max !== null && max !== undefined) {
    if (typeof max !== "number" || max <= 0) gaps.push(`${id}: maximum window is not a positive number`);
    else if (!quote.includes(`${max} days`)) gaps.push(`${id}: quote does not contain ${max} days`);
  }
  return gaps;
}

/** The input contract: every field the dormant list must carry before a notice can be produced. */
export function shapeGaps(fields: ShapeField[]): string[] {
  const gaps: string[] = [];
  if (!Array.isArray(fields) || fields.length === 0) return ["no fields"];
  const seen = new Set<string>();
  for (const field of fields) {
    if (!field?.name) gaps.push("a field has no name");
    else if (seen.has(field.name)) gaps.push(`${field.name}: duplicate field`);
    else seen.add(field.name);
    if (!field?.type) gaps.push(`${field?.name ?? "?"}: no type`);
    if (!field?.note) gaps.push(`${field?.name ?? "?"}: no note`);
  }
  return gaps;
}

/**
 * Everything the committed manifest must satisfy, in one place so the vitest case and a human read the same rules.
 * Returns an empty array when the manifest is publishable.
 */
export function manifestGaps(input: NoticeManifest = NOTICE_MANIFEST): string[] {
  const gaps: string[] = [];
  if (input.firstProduct?.rank !== 1) gaps.push("the named product is not ranked first");
  if (!input.firstProduct?.name) gaps.push("the first product has no name");
  if (input.firstProduct?.dataPresent !== false) gaps.push("the manifest claims data this repo does not hold");
  if (!/shape/i.test(input.firstProduct?.implementationStatus ?? "")) {
    gaps.push("the manifest does not state that the product is a shape");
  }
  if (!Array.isArray(input.thresholds) || input.thresholds.length === 0) gaps.push("no thresholds");
  for (const threshold of input.thresholds ?? []) gaps.push(...thresholdGaps(threshold));

  gaps.push(...shapeGaps(input.input?.requiredFields ?? []).map((gap) => `input: ${gap}`));
  gaps.push(...shapeGaps(input.output?.requiredFields ?? []).map((gap) => `output: ${gap}`));
  gaps.push(...shapeGaps(input.output?.evidenceOfSending?.requiredFields ?? []).map((gap) => `evidence: ${gap}`));

  const outputNames = (input.output?.requiredFields ?? []).map((field) => field.name);
  for (const required of ["evidenceOfSending", "noticeDate", "channel", "recipientAddress"]) {
    if (!outputNames.includes(required)) gaps.push(`output: no ${required} field`);
  }
  const evidenceNames = (input.output?.evidenceOfSending?.requiredFields ?? []).map((field) => field.name);
  for (const required of ["kind", "capturedAt", "reference"]) {
    if (!evidenceNames.includes(required)) gaps.push(`evidence: no ${required} field`);
  }

  const boundary = input.complianceBoundary?.statement ?? "";
  for (const phrase of input.complianceBoundary?.requiredPhrases ?? []) {
    if (!boundary.includes(phrase)) gaps.push(`compliance boundary does not say "${phrase}"`);
  }
  return gaps;
}
