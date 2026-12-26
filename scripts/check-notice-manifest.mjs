#!/usr/bin/env node
/**
 * #732's guard: the first-product manifest may not publish a threshold without its provenance.
 *
 * The product's specification is a statute's amount and window, so the two ways this manifest can be wrong while reading
 * perfectly are:
 *
 *   1. **a threshold loses its citation** — a "$50 / 90–180 days" number typed from memory, or a quote that no longer
 *      contains the number it claims, is the exact defect rule 28 exists to prevent;
 *   2. **the shape or the boundary weakens** — a notice record without evidence of sending becomes publishable, or
 *      "we do not decide whether a holder complied" starts reading like a compliance verdict.
 *
 * So this guard re-derives the rules from the committed JSON rather than trusting the module the page would use, and it
 * negates its own rules on copies of the record: a rule that silently stopped biting is red here instead of discovered
 * in a later run.
 *
 *   node scripts/check-notice-manifest.mjs      # exit 0 clean · 1 a problem · 2 a source is unreadable
 *
 * Static: no network, no build. Runs in `ci-local` and in CI.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST = "apps/console/src/lib/notice-manifest.json";
const DOC = "docs/plan/notice-manifest.md";
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** `$50` and `$1,000` are how the statute writes the two amounts; the quote must contain the printed form. */
export function amountText(usd) {
  return usd >= 1000 ? `$${usd.toLocaleString("en-US")}` : `$${usd}`;
}

/** A threshold is publishable only when every provenance field is present and the quote still supports the numbers. */
export function thresholdProblems(threshold) {
  const problems = [];
  const id = threshold?.id || "(no id)";
  for (const field of ["state", "statute", "citation", "url", "dateRead"]) {
    const value = threshold?.[field];
    if (typeof value !== "string" || value.trim() === "") problems.push(`${id}: no ${field}`);
  }
  if (threshold?.url && !/^https?:\/\//.test(threshold.url)) problems.push(`${id}: url is not a URL`);
  if (threshold?.citation && !/§\s*\d+\.\d+/.test(threshold.citation)) problems.push(`${id}: citation names no section`);
  if (threshold?.dateRead && !ISO_DATE.test(threshold.dateRead)) problems.push(`${id}: dateRead is not an ISO date`);

  const quote = threshold?.quote ?? "";
  if (quote.trim() === "") problems.push(`${id}: no quote`);
  if (typeof threshold?.amount?.usd !== "number") problems.push(`${id}: no amount`);
  else if (!quote.includes(amountText(threshold.amount.usd))) {
    problems.push(`${id}: quote does not contain ${amountText(threshold.amount.usd)}`);
  }

  const min = threshold?.window?.minDaysBeforeFiling;
  const max = threshold?.window?.maxDaysBeforeFiling;
  if (typeof min !== "number" || min <= 0) problems.push(`${id}: no minimum window in days`);
  else if (!quote.includes(`${min} days`)) problems.push(`${id}: quote does not contain ${min} days`);
  if (max !== null && max !== undefined) {
    if (typeof max !== "number" || max <= 0) problems.push(`${id}: maximum window is not a positive number`);
    else if (!quote.includes(`${max} days`)) problems.push(`${id}: quote does not contain ${max} days`);
  }
  return problems;
}

/** Every required shape field must be named, typed, explained, and (for the output) include evidence of sending. */
export function shapeProblems(fields, label) {
  const problems = [];
  if (!Array.isArray(fields) || fields.length === 0) return [`${label}: no fields`];
  const seen = new Set();
  for (const field of fields) {
    if (!field?.name) problems.push(`${label}: a field has no name`);
    else if (seen.has(field.name)) problems.push(`${label}: duplicate field ${field.name}`);
    else seen.add(field.name);
    if (!field?.type) problems.push(`${label}: ${field?.name ?? "?"} has no type`);
    if (!field?.note) problems.push(`${label}: ${field?.name ?? "?"} has no note`);
  }
  return problems;
}

/** Everything the committed manifest must satisfy. Returns an empty array when it is publishable. */
export function checkManifest(manifest) {
  const problems = [];
  const first = manifest?.firstProduct;
  if (!first) problems.push("no firstProduct");
  else {
    if (first.rank !== 1) problems.push("the named product is not ranked first");
    if (typeof first.name !== "string" || first.name.trim() === "") problems.push("the first product has no name");
    if (first.dataPresent !== false) problems.push("the manifest claims data this repo does not hold");
    if (!/shape/i.test(first.implementationStatus ?? "")) problems.push("the manifest does not state that the product is a shape");
  }

  const thresholds = manifest?.thresholds;
  if (!Array.isArray(thresholds) || thresholds.length === 0) problems.push("no thresholds");
  for (const threshold of thresholds ?? []) problems.push(...thresholdProblems(threshold));

  problems.push(...shapeProblems(manifest?.input?.requiredFields, "input"));
  problems.push(...shapeProblems(manifest?.output?.requiredFields, "output"));
  problems.push(...shapeProblems(manifest?.output?.evidenceOfSending?.requiredFields, "evidence"));

  const outputNames = (manifest?.output?.requiredFields ?? []).map((field) => field.name);
  for (const required of ["evidenceOfSending", "noticeDate", "channel", "recipientAddress"]) {
    if (!outputNames.includes(required)) problems.push(`output: no ${required} field`);
  }
  const evidenceNames = (manifest?.output?.evidenceOfSending?.requiredFields ?? []).map((field) => field.name);
  for (const required of ["kind", "capturedAt", "reference"]) {
    if (!evidenceNames.includes(required)) problems.push(`evidence: no ${required} field`);
  }

  const boundary = manifest?.complianceBoundary;
  if (!boundary?.statement) problems.push("no compliance boundary statement");
  for (const phrase of boundary?.requiredPhrases ?? []) {
    if (!(boundary?.statement ?? "").includes(phrase)) problems.push(`compliance boundary does not say "${phrase}"`);
  }
  return problems;
}

/** The published doc must carry the same citations the machine record carries. */
export function checkDoc(text, manifest) {
  const problems = [];
  if (!/(due-diligence notice fulfilment)/i.test(text)) problems.push("the doc does not name the first product");
  for (const threshold of manifest.thresholds ?? []) {
    const id = threshold.id;
    for (const needle of [
      amountText(threshold.amount.usd),
      `${threshold.window.minDaysBeforeFiling} days`,
      threshold.url,
      threshold.dateRead,
      threshold.state,
      threshold.citation.match(/§\s*\d+\.\d+(?:\(\d+\))?/)?.[0] ?? threshold.citation,
    ]) {
      if (needle && !text.includes(needle)) problems.push(`${DOC}: ${id} does not carry ${needle}`);
    }
    if (threshold.window.maxDaysBeforeFiling && !text.includes(`${threshold.window.maxDaysBeforeFiling} days`)) {
      problems.push(`${DOC}: ${id} does not carry ${threshold.window.maxDaysBeforeFiling} days`);
    }
  }
  // The doc wraps the sentence across lines and bolds it; compare the words, not the markdown.
  const flat = text.replace(/[*>]/g, " ").replace(/\s+/g, " ");
  if (!flat.includes(manifest.complianceBoundary.statement)) {
    problems.push(`${DOC}: does not carry the compliance boundary sentence`);
  }
  if (!/shape only/i.test(text)) problems.push(`${DOC}: does not state the shape-only status`);
  return problems;
}

function read(relative) {
  const full = join(ROOT, relative);
  if (!existsSync(full)) {
    console.error(`check-notice-manifest: cannot read ${relative}`);
    process.exit(2);
  }
  return readFileSync(full, "utf8");
}

function main() {
  let manifest;
  try {
    manifest = JSON.parse(read(MANIFEST));
  } catch (error) {
    console.error(`check-notice-manifest: ${MANIFEST} is not JSON — ${error instanceof Error ? error.message : error}`);
    process.exit(2);
  }
  // The plan document is private since the moat commit; the machine manifest and its rules are still checked here.
  const doc = existsSync(join(ROOT, DOC)) ? read(DOC) : null;
  if (!doc) console.error(`check-notice-manifest: ${DOC} is not in the public tree — skipping the doc half`);

  const problems = [...checkManifest(manifest), ...(doc ? checkDoc(doc, manifest) : [])];

  // Negate the rules on copies: a guard that cannot fail is not a guard.
  const noCitation = structuredClone(manifest);
  noCitation.thresholds[0].citation = "";
  if (!checkManifest(noCitation).some((problem) => /no citation/.test(problem))) {
    problems.push("the citation rule stopped biting");
  }

  const noUrl = structuredClone(manifest);
  noUrl.thresholds[0].url = "";
  if (!checkManifest(noUrl).some((problem) => /no url/.test(problem))) problems.push("the URL rule stopped biting");

  const noDate = structuredClone(manifest);
  noDate.thresholds[0].dateRead = "";
  if (!checkManifest(noDate).some((problem) => /no dateRead/.test(problem))) problems.push("the read-date rule stopped biting");

  const badQuote = structuredClone(manifest);
  badQuote.thresholds[0].quote = "Property of any value may be reported at any time.";
  if (!checkManifest(badQuote).some((problem) => /quote does not contain/.test(problem))) {
    problems.push("the quote-contains-the-number rule stopped biting");
  }

  const noEvidence = structuredClone(manifest);
  noEvidence.output.requiredFields = noEvidence.output.requiredFields.filter((field) => field.name !== "evidenceOfSending");
  if (!checkManifest(noEvidence).some((problem) => /no evidenceOfSending/.test(problem))) {
    problems.push("the evidence-of-sending rule stopped biting");
  }

  const verdict = structuredClone(manifest);
  verdict.complianceBoundary.statement = "We decide whether the holder complied and offer legal advice.";
  verdict.complianceBoundary.requiredPhrases = ["do not decide whether a holder complied", "do not offer legal advice"];
  if (!checkManifest(verdict).some((problem) => /compliance boundary does not say/.test(problem))) {
    problems.push("the compliance boundary rule stopped biting");
  }

  if (problems.length) {
    console.error(`check-notice-manifest: ${problems.length} failure(s)`);
    for (const problem of problems.slice(0, 30)) console.error(`  - ${problem}`);
    process.exit(1);
  }
  console.log(
    `check-notice-manifest: ${manifest.firstProduct.name} is first, ${manifest.thresholds.length} thresholds cited, ${manifest.output.requiredFields.length} output fields with evidence of sending, boundary intact`,
  );
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) main();
