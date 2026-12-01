#!/usr/bin/env node
/**
 * A machine-readable file is not a discovery channel (#611).
 *
 * Research (R28/R34) measured it: **no client reads `/.well-known/agent-registration.json` and no directory crawls it.** Eight of the twenty-five largest x402
 * servers publish machine files and none of them is ranked by one. So copy that implies the file *gets us found* is a claim with no measurement behind it, and
 * the honest version is standards-completeness — we publish it because the draft says a server may, not because anyone is looking.
 *
 * This check fails the build when the discovery framing comes back, in public copy or in a comment that a future writer will copy into public copy.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const SCAN = ["apps/console/src/app", "apps/hosted/src", "docs"];

/** Phrases that promise discovery. Each one was true of nothing we could measure. */
const FORBIDDEN = [
  /the file a registry fetches/i,
  /registries (?:will )?find (?:us|you)/i,
  /gets (?:us|you) (?:listed|discovered|indexed)/i,
  /will be discovered by/i,
  /crawlers (?:will )?find/i,
];

const files = [];
const walk = (dir) => {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of entries) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === "node_modules" || name === ".next") continue;
      walk(full);
      continue;
    }
    if (/\.(ts|tsx|mjs|md|json|txt)$/.test(name)) files.push(full);
  }
};
for (const dir of SCAN) walk(join(ROOT, dir));

const offences = [];
for (const file of files) {
  const text = readFileSync(file, "utf8");
  for (const pattern of FORBIDDEN) {
    const match = pattern.exec(text);
    if (!match) continue;
    const line = text.slice(0, match.index).split("\n").length;
    offences.push(`${file.replace(ROOT, "")}:${line} — "${match[0]}"`);
  }
}

if (offences.length) {
  console.error("discovery claims: the file is published for completeness, not to be found");
  for (const offence of offences.slice(0, 10)) console.error(`  ${offence}`);
  console.error("  Say what it is: a standards artifact. #611.");
  process.exit(10);
}

console.log(`discovery claims: none — ${files.length} file(s) scanned, the machine files are described as standards-completeness`);
