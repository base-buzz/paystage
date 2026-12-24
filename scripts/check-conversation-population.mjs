#!/usr/bin/env node
/**
 * #1948 (R842) — a "conversation" figure must name its author population.
 *
 * The niche's payment conversation is measured from the top-20 seller handles (R770): 20 seller-owned
 * handles, 88 posts, 65 payment-topic mentions — 55 from infrastructure/platform sellers, 10 from
 * application sellers, 0 from buyers. A page or note that quotes a conversation figure must say so in
 * the same block; otherwise this check exits 10.
 *
 * It also re-derives the committed artifact and requires the R842 note to carry the label and counts.
 *
 *   node scripts/check-conversation-population.mjs
 *   node scripts/check-conversation-population.mjs --fixture <dir>   # dir: note.md + artifact.json
 *
 * Exit 0 clean · 10 an unlabelled conversation figure or drifted note/artifact · 2 unreadable input.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { auditConversationArtifact, scanConversationFigures } from "./lib/conversation-population.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ARTIFACT = "docs/research/payment-content-infra-sellers-2026-12-24.json";
const NOTE = "docs/research/payment-content-infra-sellers-2026-12-24.md";

function walk(dir, exts, out = [], skip = /node_modules|\.git|generated/) {
  for (const entry of readdirSync(dir)) {
    if (skip.test(entry)) continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, exts, out, skip);
    else if (exts.some((ext) => entry.endsWith(ext))) out.push(full);
  }
  return out;
}

function surfaces(root) {
  const files = [];
  if (existsSync(join(root, "docs"))) files.push(...walk(join(root, "docs"), [".md"]));
  for (const name of ["README.md", "LIMITS.md", "MOAT.md", "PROVENANCE.md"]) {
    if (existsSync(join(root, name))) files.push(join(root, name));
  }
  if (existsSync(join(root, "apps/console/src"))) {
    files.push(...walk(join(root, "apps/console/src"), [".tsx", ".ts"]));
  }
  return files.sort();
}

function readJson(file, label) {
  if (!existsSync(file)) throw new Error(`${label} is missing at ${file}`);
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`${label} is not JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function readText(file, label) {
  if (!existsSync(file)) throw new Error(`${label} is missing at ${file}`);
  return readFileSync(file, "utf8");
}

function main() {
  const fixtureIndex = process.argv.indexOf("--fixture");
  let root = ROOT;
  let artifactFile = join(ROOT, ARTIFACT);
  let noteFile = join(ROOT, NOTE);
  let scanFiles = null;

  if (fixtureIndex !== -1) {
    const dir = process.argv[fixtureIndex + 1];
    if (!dir) {
      console.error("conversation-population: --fixture needs a directory with note.md and artifact.json");
      return 2;
    }
    const fixtureDir = resolve(process.cwd(), dir);
    root = fixtureDir;
    artifactFile = join(fixtureDir, "artifact.json");
    noteFile = join(fixtureDir, "note.md");
    scanFiles = existsSync(join(fixtureDir, "scan")) ? walk(join(fixtureDir, "scan"), [".md", ".ts", ".tsx"]) : [noteFile];
  }

  let artifact;
  let note;
  try {
    artifact = readJson(artifactFile, "conversation-population artifact");
    note = readText(noteFile, "conversation-population note");
  } catch (error) {
    console.error(`conversation-population: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }

  const problems = auditConversationArtifact(artifact, note);
  const files = scanFiles ?? surfaces(root);
  for (const file of files) {
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch (error) {
      console.error(`conversation-population: cannot read ${file} — ${error instanceof Error ? error.message : String(error)}`);
      return 2;
    }
    const rel = file.slice(root.length + 1);
    for (const problem of scanConversationFigures(rel, text)) {
      problems.push(
        `${problem.file}: conversation figure without its author population (top-20 seller handles, R770) — "${problem.block}"`,
      );
    }
  }

  if (problems.length > 0) {
    console.error(`conversation-population: ${problems.length} problem(s):`);
    for (const problem of problems) console.error(`  · ${problem}`);
    return 10;
  }
  console.log(
    `conversation-population: ok — ${files.length} surface file(s) scanned; every conversation figure names its author population (top-20 seller handles, R770); ` +
      `R842 artifact re-derives 55 infrastructure + 10 application + 0 buyers = 65 payment mentions over 20 seller handles / 88 posts.`,
  );
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
