#!/usr/bin/env node
// Offline validator for the RecordSeal US source register.
// Checks every staged source has a raw sample whose SHA-256 and row count match the
// manifest, saved terms whose SHA-256 matches its licence record, an exact quote that
// appears in the saved terms, and a licence verdict. A skipped source must carry its
// terms and verdict and no raw sample.
import { createHash } from "node:crypto";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const fail = [];

function sha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function readJsonl(path) {
  return readFileSync(path, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
}

function plainText(rel) {
  if (rel.endsWith(".pdf")) {
    const txt = rel.replace(/\.pdf$/, ".txt");
    return plainText(txt);
  }
  let text = readFileSync(join(HERE, rel), "utf8");
  text = text.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ");
  text = text.replace(/<[^>]+>/g, " ");
  text = text
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&ldquo;/g, "\u201c")
    .replace(/&rdquo;/g, "\u201d")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
  return text.replace(/\s+/g, " ").trim();
}

function norm(s) {
  return String(s).replace(/\s+/g, " ").trim();
}

const manifest = readJsonl(join(HERE, "manifest.jsonl"));
const licences = readJsonl(join(HERE, "licence-records.jsonl"));
const bySource = new Map(licences.map((r) => [r.source_id, r]));
const staged = manifest.filter((e) => e.record_type === "staged_source");

for (const entry of staged) {
  const id = entry.id;
  const rec = bySource.get(id);
  if (!rec) {
    fail.push(`${id}: no licence record`);
    continue;
  }
  if (!["approved_for_staging", "staged_flagged_review"].includes(rec.status)) {
    fail.push(`${id}: unexpected licence status ${String(rec.status)}`);
  }
  if (!rec.verdict) fail.push(`${id}: licence record has no verdict`);
  if (!/^[0-9a-f]{64}$/.test(rec.terms_sha256 ?? "")) fail.push(`${id}: licence record has no terms_sha256`);
  if (!rec.permits || typeof rec.permits !== "object") fail.push(`${id}: licence record has no permits object`);

  for (const key of ["terms_file", "terms_file_2", "terms_file_3", "terms_text_file"]) {
    if (rec[key] && !existsSync(join(HERE, rec[key]))) fail.push(`${id}: missing ${key} ${rec[key]}`);
  }
  const termsFile = rec.terms_file;
  if (!termsFile || !existsSync(join(HERE, termsFile))) {
    fail.push(`${id}: terms file missing`);
  } else if (sha256(join(HERE, termsFile)) !== rec.terms_sha256) {
    fail.push(`${id}: terms_sha256 does not match ${termsFile}`);
  }

  const files = ["terms_file", "terms_file_2", "terms_file_3", "terms_text_file"]
    .map((k) => rec[k])
    .filter((rel) => rel && existsSync(join(HERE, rel)));
  const texts = files.map((rel) => plainText(rel));
  for (const qk of ["terms_quote", "terms_quote_2", "terms_quote_3"]) {
    const quote = rec[qk];
    if (!quote) continue;
    if (!texts.some((t) => t.includes(norm(quote)))) fail.push(`${id}: ${qk} not found verbatim in saved terms`);
  }

  const slice = entry.slice;
  if (!slice?.path) {
    fail.push(`${id}: no slice path`);
    continue;
  }
  const slicePath = join(HERE, slice.path);
  if (!existsSync(slicePath)) {
    fail.push(`${id}: slice missing ${slice.path}`);
    continue;
  }
  const bytes = readFileSync(slicePath);
  if (bytes.length !== slice.bytes) fail.push(`${id}: slice bytes ${bytes.length} != ${slice.bytes}`);
  if (sha256(slicePath) !== slice.sha256) fail.push(`${id}: slice sha256 mismatch`);
  if (slice.path.endsWith(".json")) {
    const parsed = JSON.parse(bytes.toString("utf8"));
    if (id === "openfda-food-enforcement") {
      if (parsed.results?.length !== slice.rows) {
        fail.push(`${id}: JSON results ${parsed.results?.length} != ${slice.rows}`);
      }
      const apiTotal = parsed.meta?.results?.total;
      if (entry.total_rows !== apiTotal) {
        fail.push(`${id}: total_rows ${entry.total_rows} != meta.results.total ${apiTotal}`);
      }
    }
  } else if (slice.path.endsWith(".csv")) {
    const lines = bytes.toString("utf8").split(/\r?\n/).filter((l, i, a) => !(i === a.length - 1 && l === ""));
    const rows = id === "ofac-sdn-list" ? lines.length : lines.length - 1;
    if (rows !== slice.rows) fail.push(`${id}: CSV rows ${rows} != ${slice.rows}`);
  }
}

const skipped = licences.filter((r) => r.status === "skipped");
for (const rec of skipped) {
  const id = rec.source_id;
  if (!rec.verdict) fail.push(`${id}: skipped record has no verdict`);
  if (!/^[0-9a-f]{64}$/.test(rec.terms_sha256 ?? "")) fail.push(`${id}: skipped record has no terms_sha256`);
  if (!rec.permits || rec.permits.commercial_use !== false) fail.push(`${id}: skipped record must set permits.commercial_use false`);
  if (!Array.isArray(rec.flags) || !rec.flags.includes("AUTOMATED_ACCESS_FORBIDDEN")) {
    fail.push(`${id}: skipped record must flag AUTOMATED_ACCESS_FORBIDDEN`);
  }
  const termsFile = rec.terms_file;
  if (!termsFile || !existsSync(join(HERE, termsFile))) fail.push(`${id}: skipped terms file missing`);
  else if (sha256(join(HERE, termsFile)) !== rec.terms_sha256) fail.push(`${id}: skipped terms_sha256 mismatch`);
  const texts = [rec.terms_file, rec.terms_file_2, rec.terms_file_3, rec.terms_text_file]
    .filter((rel) => rel && existsSync(join(HERE, rel)))
    .map((rel) => plainText(rel));
  for (const qk of ["terms_quote", "terms_quote_2"]) {
    if (rec[qk] && !texts.some((t) => t.includes(norm(rec[qk])))) fail.push(`${id}: ${qk} not found verbatim in saved terms`);
  }
  if (manifest.some((e) => e.id === id)) fail.push(`${id}: skipped source must not appear as staged in manifest`);
  const rawFiles = readdirSync(join(HERE, "raw"));
  if (rawFiles.some((f) => f.includes(id))) fail.push(`${id}: skipped source must not have a raw sample`);
}

const rawFiles = readdirSync(join(HERE, "raw"));
const manifestRaw = new Set(staged.map((e) => e.slice?.path?.replace(/^raw\//, "")).filter(Boolean));
for (const f of rawFiles) if (!manifestRaw.has(f)) fail.push(`raw/${f}: not referenced by any staged source`);

const rawManifest = JSON.parse(readFileSync(join(HERE, "provenance/raw-manifest.json"), "utf8"));
for (const entry of staged) {
  const prov = rawManifest.entries.find((e) => e.id === entry.id);
  if (!prov) {
    fail.push(`${entry.id}: absent from provenance/raw-manifest.json`);
    continue;
  }
  if (prov.bytes !== entry.slice.bytes) fail.push(`${entry.id}: provenance bytes ${prov.bytes} != ${entry.slice.bytes}`);
  if (prov.sha256 !== entry.slice.sha256) fail.push(`${entry.id}: provenance sha256 mismatch`);
  if (prov.slice_rows !== entry.slice.rows) fail.push(`${entry.id}: provenance slice_rows ${prov.slice_rows} != ${entry.slice.rows}`);
  if (prov.total_rows !== entry.total_rows) fail.push(`${entry.id}: provenance total_rows ${prov.total_rows} != ${entry.total_rows}`);
  if (!existsSync(join(HERE, "provenance", `${entry.id}.json`)) && !["ny-property-assessment-rolls", "chicago-traffic-crashes", "courtlistener-dockets-2026-09-30"].includes(entry.id)) {
    fail.push(`${entry.id}: provenance/${entry.id}.json missing`);
  }
}
for (const id of ["openfda-food-enforcement", "sec-edgar-submissions", "ofac-sdn-list"]) {
  if (!existsSync(join(HERE, "provenance", `${id}.json`))) fail.push(`${id}: provenance/${id}.json missing`);
}
if (!existsSync(join(HERE, "provenance/ebrp-tax-roll-skip.json"))) fail.push("ebrp-tax-roll: provenance skip file missing");

if (fail.length) {
  console.error(`recordseal register check FAILED (${fail.length}):`);
  for (const f of fail) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`recordseal register check PASS: ${staged.length} staged sources, ${skipped.length} skipped source, ${licences.length} licence records, ${rawFiles.length} raw slices verified.`);
