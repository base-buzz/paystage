#!/usr/bin/env node
/**
 * Bring `apps/intel402` inside the console Worker (#622).
 *
 * The intel402 site is plain HTML in its own app, hand-published to a Pages project. The console Worker deploys on every push to main, so serving these pages
 * from it is what removes the hand-publish step — the same fix 402board got in #562. The pages are **copied, not rewritten**: one source of truth, and the
 * copy is generated so a drift check can fail when it is stale.
 *
 *   node scripts/sync-intel402.mjs           → copy (and report the count)
 *   node scripts/sync-intel402.mjs --check   → exit 10 when the copy is stale
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const SRC = join(ROOT, "apps/intel402");
const DEST = join(ROOT, "apps/console/public/intel402-static");

const FILES = readdirSync(SRC).filter((name) => {
  if (name.startsWith(".") || name === "node_modules") return false;
  if (name.endsWith(".md")) return false;
  const full = join(SRC, name);
  return statSync(full).isFile() || name === "board-brand";
});

const check = process.argv.includes("--check");

if (check) {
  const stale = [];
  for (const name of FILES) {
    const from = join(SRC, name);
    const to = join(DEST, name);
    if (!existsSync(to)) { stale.push(`${name} (missing)`); continue; }
    if (readFileSync(from).equals(readFileSync(to))) continue;
    stale.push(`${name} (differs)`);
  }
  if (stale.length) {
    console.error(`intel402-static: the copy is stale — ${stale.slice(0, 5).join(", ")}${stale.length > 5 ? `, +${stale.length - 5}` : ""}`);
    console.error("intel402-static: run `node scripts/sync-intel402.mjs`");
    process.exit(10);
  }
  console.log(`intel402-static: in step — ${FILES.length} file(s) match apps/intel402`);
  process.exit(0);
}

rmSync(DEST, { recursive: true, force: true });
mkdirSync(DEST, { recursive: true });
for (const name of FILES) cpSync(join(SRC, name), join(DEST, name), { recursive: true });
console.log(`intel402-static: copied ${FILES.length} file(s) into apps/console/public/intel402-static`);
