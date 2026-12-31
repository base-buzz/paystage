#!/usr/bin/env node
/**
 * RecordSeal legal and compliance copy guard (#2173).
 *
 * The done-when is a copy promise that is easy to break in a later edit:
 *   - /terms, /privacy and /compliance pages exist on recordseal.app;
 *   - all three name FCRA and DPPA;
 *   - the Terms and compliance copy carries the not-advice and not-a-warranty stance;
 *   - the public landing/legal copy never calls a record safe, clear or clean.
 *
 * The word check is deliberately strict: the three words do not appear in the visible
 * text of the RecordSeal landing, legal pages or llms.txt at all. A disclaimer can say
 * what the service does instead ("reports what was found and which sources were checked")
 * without using a word that a reader could mistake for a favourable verdict.
 *
 *   node scripts/check-recordseal-compliance.mjs
 *   node scripts/check-recordseal-compliance.mjs --root <dir>   # fixture root for a test
 *
 * Exit 0 clean · 1 a problem · 2 cannot read.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const LANDING = "apps/recordseal/landing";
export const HTML_FILES = [
  `${LANDING}/index.html`,
  `${LANDING}/terms/index.html`,
  `${LANDING}/privacy/index.html`,
  `${LANDING}/compliance/index.html`,
];
export const LEGAL_PAGES = [
  `${LANDING}/terms/index.html`,
  `${LANDING}/privacy/index.html`,
  `${LANDING}/compliance/index.html`,
];
export const LLMS = `${LANDING}/llms.txt`;

const FORBIDDEN_WORDS = /\b(safe|clear|clean)\b/i;
const FORBIDDEN_PHRASES = [
  /\bfree of liens\b/i,
  /\blien[-\s]?free\b/i,
  /\bno liens\b/i,
];
const NOT_ADVICE = /\bnot\s+(?:legal|financial|investment|tax|insurance|underwriting|real[-\s]?estate|professional|other)?\s*advice\b/i;
const NOT_WARRANTY = /\b(?:no|not\s+a?)\s*warrant(?:y|ies)\b|\bwithout\s+warranty\b|\bas\s+is\b/i;

/** Visible text only: drop scripts, styles, comments, tags and collapse whitespace. */
export function visibleText(html) {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#39;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, " ")
    .trim();
}

/** Pure check over a map of repo-relative path -> file contents (or null when missing). */
export function checkRecordsealComplianceFromFiles(files) {
  const problems = [];
  const get = (rel) => (typeof files[rel] === "string" ? files[rel] : null);

  for (const rel of HTML_FILES) {
    if (get(rel) === null) problems.push(`${rel}: missing`);
  }
  const llms = get(LLMS);
  if (llms === null) problems.push(`${LLMS}: missing`);

  for (const rel of LEGAL_PAGES) {
    const html = get(rel);
    if (html === null) continue;
    const text = visibleText(html);
    if (!/<h1\b/i.test(html)) problems.push(`${rel}: no H1`);
    if (!/\bFCRA\b/.test(text)) problems.push(`${rel}: does not name FCRA`);
    if (!/\bDPPA\b/.test(text)) problems.push(`${rel}: does not name DPPA`);
    if (!/href="\/"/.test(html)) problems.push(`${rel}: no link back to the landing page`);
    if (!/href="\/llms\.txt"/.test(html)) problems.push(`${rel}: no link to /llms.txt`);
  }

  // Not-advice / not-a-warranty stance belongs where the user is bound and where it is explained.
  for (const rel of [`${LANDING}/terms/index.html`, `${LANDING}/compliance/index.html`]) {
    const html = get(rel);
    if (html === null) continue;
    const text = visibleText(html);
    if (!NOT_ADVICE.test(text)) problems.push(`${rel}: missing a not-advice statement`);
    if (!NOT_WARRANTY.test(text)) problems.push(`${rel}: missing a not-a-warranty statement`);
  }

  // The landing page and llms.txt must link to all three legal pages.
  const landing = get(`${LANDING}/index.html`);
  if (landing !== null) {
    for (const path of ["/terms", "/privacy", "/compliance"]) {
      if (!new RegExp(`href="${path}"`).test(landing)) problems.push(`${LANDING}/index.html: no link to ${path}`);
    }
  }
  if (llms !== null) {
    for (const path of ["terms", "privacy", "compliance"]) {
      if (!llms.includes(`https://recordseal.app/${path}`)) problems.push(`${LLMS}: no link to https://recordseal.app/${path}`);
    }
  }

  // Public copy never calls a record safe, clear or clean (and avoid equivalent lien claims).
  for (const rel of HTML_FILES) {
    const html = get(rel);
    if (html === null) continue;
    const text = visibleText(html);
    const word = text.match(FORBIDDEN_WORDS);
    if (word) problems.push(`${rel}: calls something "${word[0]}" in visible copy`);
    for (const pattern of FORBIDDEN_PHRASES) {
      const hit = text.match(pattern);
      if (hit) problems.push(`${rel}: forbidden record verdict "${hit[0]}"`);
    }
  }
  if (llms !== null) {
    const word = llms.match(FORBIDDEN_WORDS);
    if (word) problems.push(`${LLMS}: calls a record "${word[0]}"`);
    for (const pattern of FORBIDDEN_PHRASES) {
      const hit = llms.match(pattern);
      if (hit) problems.push(`${LLMS}: forbidden record verdict "${hit[0]}"`);
    }
  }

  return problems;
}

/** Read the four files from a root and run the guard. */
export function checkRecordsealCompliance(root = REPO_ROOT) {
  const files = {};
  for (const rel of [...HTML_FILES, LLMS]) {
    const full = join(root, rel);
    if (!existsSync(full)) {
      files[rel] = null;
      continue;
    }
    files[rel] = readFileSync(full, "utf8");
  }
  return checkRecordsealComplianceFromFiles(files);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  const idx = argv.indexOf("--root");
  const root = idx >= 0 && argv[idx + 1] ? resolve(argv[idx + 1]) : REPO_ROOT;
  let problems;
  try {
    problems = checkRecordsealCompliance(root);
  } catch (error) {
    console.error(`recordseal-compliance: cannot read (${error.message})`);
    process.exit(2);
  }
  if (problems.length > 0) {
    console.error(`recordseal-compliance: ${problems.length} problem(s)`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log("recordseal-compliance: clean — /terms, /privacy and /compliance name FCRA and DPPA, carry the not-advice and not-a-warranty stance, and the public copy never calls a record safe, clear or clean");
  process.exit(0);
}
