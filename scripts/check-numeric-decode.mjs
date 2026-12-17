#!/usr/bin/env node
/**
 * One query-boundary decoder, enforced (#1104).
 *
 * `apps/console/src/lib/numeric.ts` is the only place a raw numeric column may become a JS number. Everywhere else
 * the column is selected `::text` (or arrives as a string from a JSON seam) and decoded by `asAmount`/`asCount`,
 * which return `null` for anything they cannot read exactly. Two shapes are refused:
 *
 *  1. **A coercion on a row field.** `Number(row.amount_usdc)`, `parseFloat(r.accepts)` and friends turn an
 *     unreadable column into `NaN` (which renders as an empty cell) or, with `|| 0`, into a measured-looking zero.
 *  2. **A mixed row type.** A numeric column declared `string | number` documents the ambiguity instead of
 *     resolving it; the row type must be the exact shape the query produces (`string | null` after `::text`) or
 *     `unknown` until the decoder runs.
 *
 *   node scripts/check-numeric-decode.mjs   # exit 0 clean · 10 a violation
 *
 * The scan is source-only and deliberately syntactic: it cannot prove that every read went through the decoder, but
 * it fails the two shapes that were measured in the wild on 2026-12-12 (R314) and it keeps a new one from being added
 * silently. `lib/numeric.ts` is exempt because that is the decoder.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "apps/console/src");
const DECODER = "apps/console/src/lib/numeric.ts";

/** The numeric columns this repo reads. A mixed type on one of these is the defect, not a style choice. */
export const NUMERIC_FIELDS = [
  "amount_usdc",
  "payee_transfers_value_usdc",
  "size_p50_usdc",
  "size_p90_usdc",
  "window_blocks",
  "chain_usdc_transfers",
  "payee_transfers",
  "distinct_payees_paid",
  "distinct_payers",
  "repeat_payers",
  "payees_listed",
  "sampled_payees",
  "likely_test_payers",
  "accepts",
  "resources",
  "hosts",
  "payees",
  "price_micro_usd",
  "atomic",
];

/** `Number(row.x)` / `parseFloat(r.x)` — the field is on the database row that was just read. */
const COERCION = /\b(?:Number|parseFloat|parseInt)\s*\(\s*(?:row|r)\s*\.\s*([A-Za-z_$][\w$]*)/g;

/** A local decoder is how this rule rots: one file keeps its own `numeric()` and the boundary is no longer one. */
const LOCAL_DECODER = /\b(?:function\s+numeric\s*\(|(?:const|let|var)\s+numeric\s*=\s*(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>))/;

function mixedType(field) {
  return new RegExp(
    String.raw`\b${field}\??\s*:\s*(?:string\s*\|\s*number|number\s*\|\s*string)`,
  );
}

/** Return every violation in one source string. Exported so the guard has its own fixtures. */
export function scanSource(source, file) {
  if (file === DECODER) return [];
  const violations = [];
  const lines = source.split("\n");

  for (const [index, line] of lines.entries()) {
    for (const match of line.matchAll(COERCION)) {
      violations.push({
        file,
        line: index + 1,
        rule: "row-coercion",
        message: `${match[0]} coerces row.${match[1]}; decode it with asAmount/asCount from lib/numeric.ts`,
      });
    }
    for (const field of NUMERIC_FIELDS) {
      if (mixedType(field).test(line)) {
        violations.push({
          file,
          line: index + 1,
          rule: "mixed-row-type",
          message: `${field} is declared string | number; select it ::text and type it string | null, or decode it`,
        });
      }
    }
    if (LOCAL_DECODER.test(line)) {
      violations.push({
        file,
        line: index + 1,
        rule: "local-decoder",
        message: "a local numeric() decoder splits the boundary; use asAmount/asCount from lib/numeric.ts",
      });
    }
  }

  return violations;
}

function walk(path, out = []) {
  if (!existsSync(path)) return out;
  const stat = statSync(path);
  if (stat.isFile()) {
    if ([".ts", ".tsx"].includes(extname(path))) out.push(path);
    return out;
  }
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (["node_modules", ".next", "dist"].includes(entry.name)) continue;
    walk(join(path, entry.name), out);
  }
  return out;
}

export function scanTree(root = SRC) {
  const violations = [];
  for (const path of walk(root)) {
    const file = relative(ROOT, path).split("\\").join("/");
    violations.push(...scanSource(readFileSync(path, "utf8"), file));
  }
  return violations;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const violations = scanTree();
  if (violations.length > 0) {
    for (const violation of violations) {
      console.error(`${violation.file}:${violation.line}  ${violation.rule}  ${violation.message}`);
    }
    console.error(`\ncheck-numeric-decode: ${violations.length} violation(s) — numeric columns decode at one boundary (lib/numeric.ts)`);
    process.exit(10);
  }
  console.log("check-numeric-decode: clean — every scanned row field is decoded at lib/numeric.ts");
}
