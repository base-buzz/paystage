#!/usr/bin/env node
/**
 * #1139 — docs/plan/admin-table-guide.md §4, as a check.
 *
 * The guide names one page frame, one table, no pager and a named filter. A guide that is not a check is a
 * document that drifts, so this guard fails on exactly four shapes inside the admin surface
 * (`apps/console/src/app/(admin)` and `apps/console/src/components/admin`):
 *
 *   1. table-class   a `className` token that looks like a table class and is not `admin-table`,
 *                    `admin-table-wrap` or `admin-table-cell-*`;
 *   2. page-frame    a page under `(admin)` that renders a table (directly or through a `*Table` component)
 *                    without both `admin-title` and `admin-lead`;
 *   3. paging        a `page=`/`pageSize=` query parameter, or an infinite-scroll sentinel
 *                    (`IntersectionObserver`, a `sentinel` ref, or a "scroll for more" footer);
 *   4. filter-label  a filter control (a search input, or an input/select inside an `admin-toolbar` /
 *                    `role="search"` form) with no `aria-label`/`aria-labelledby` naming its field.
 *
 * Scope is the admin surface deliberately: the public board, landing and catalogue tables have their own
 * classes (`board-table`, `lp-table`, …) and are not admin tables. The guide's §1 frame is about admin pages.
 *
 * Pre-existing sites are not silently fixed by this change and are not allowed to break the build either:
 * each one is in `ALLOW` below with its dated reason, printed on every run so the list cannot grow quietly.
 * The prospects table still pages and scrolls; the two Sift pages still use the landing frame under `(admin)`.
 * Both predate the guide and are recorded here, not hidden.
 *
 *   node scripts/check-admin-tables.mjs                  # exit 0 clean · 1 a new violation · 2 unreadable root
 *   node scripts/check-admin-tables.mjs --json
 *   node scripts/check-admin-tables.mjs --baseline       # print current hits as pasteable allowlist entries
 *   node scripts/check-admin-tables.mjs --root <dir>     # check another checkout (used by the test)
 *
 * Static, no network, no clock.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const RULES = Object.freeze({
  TABLE_CLASS: "table-class",
  PAGE_FRAME: "page-frame",
  PAGING: "paging",
  FILTER_LABEL: "filter-label",
});

/** The two directories the guide governs. */
const SCOPE = ["apps/console/src/app/(admin)", "apps/console/src/components/admin"];

/** §4's allowlist, plus the `admin-table-cell-*` family. */
const TABLE_CLASSES = new Set(["admin-table", "admin-table-wrap"]);
const CELL_CLASS = /^admin-table-cell-[A-Za-z0-9_-]+$/;

/**
 * Pre-existing violations, each with the file:line it was found at and why it is here rather than fixed.
 *
 * **2026-12-13, first landing of #1139.** Both sites predate docs/plan/admin-table-guide.md (2026-12-12).
 * The allowlist is keyed by file:line:rule on purpose: an edit that moves the line makes the guard red, which
 * is the prompt to re-read the site instead of letting the exception drift.
 */
const ALLOW = new Map([
  [
    "apps/console/src/app/(admin)/costs/page.tsx:91:page-frame",
    "pre-guide Sift page (#668): its table sits in the landing frame (lp-lead), not the admin frame; migrating it is a separate row — recorded 2026-12-13 (#1139)",
  ],
  [
    "apps/console/src/app/(admin)/sellers/page.tsx:114:page-frame",
    "pre-guide Sift page (#668): its table sits in the landing frame (lp-lead), not the admin frame; migrating it is a separate row — recorded 2026-12-13 (#1139)",
  ],
  [
    "apps/console/src/components/admin/ProspectsTable.tsx:145:paging",
    "pre-guide prospects table (#668): the sentinel ref that drives infinite scroll; guide §2 replacement is a separate row — recorded 2026-12-13 (#1139)",
  ],
  [
    "apps/console/src/components/admin/ProspectsTable.tsx:155:paging",
    "pre-guide prospects table (#668): builds ?page/?pageSize for the client pager; guide §2 replacement is a separate row — recorded 2026-12-13 (#1139)",
  ],
  [
    "apps/console/src/components/admin/ProspectsTable.tsx:179:paging",
    "pre-guide prospects table (#668): pageSize=1 fetch for the unfiltered total; guide §2 replacement is a separate row — recorded 2026-12-13 (#1139)",
  ],
  [
    "apps/console/src/components/admin/ProspectsTable.tsx:197:paging",
    "pre-guide prospects table (#668): strips the page param from the shareable URL; guide §2 replacement is a separate row — recorded 2026-12-13 (#1139)",
  ],
  [
    "apps/console/src/components/admin/ProspectsTable.tsx:198:paging",
    "pre-guide prospects table (#668): strips the pageSize param from the shareable URL; guide §2 replacement is a separate row — recorded 2026-12-13 (#1139)",
  ],
  [
    "apps/console/src/components/admin/ProspectsTable.tsx:207:paging",
    "pre-guide prospects table (#668): reads the sentinel node for the scroll observer; guide §2 replacement is a separate row — recorded 2026-12-13 (#1139)",
  ],
  [
    "apps/console/src/components/admin/ProspectsTable.tsx:209:paging",
    "pre-guide prospects table (#668): the IntersectionObserver that appends the next page; guide §2 replacement is a separate row — recorded 2026-12-13 (#1139)",
  ],
  [
    "apps/console/src/components/admin/ProspectsTable.tsx:348:paging",
    "pre-guide prospects table (#668): the sentinel element itself; guide §2 replacement is a separate row — recorded 2026-12-13 (#1139)",
  ],
  [
    "apps/console/src/components/admin/ProspectsTable.tsx:349:paging",
    'pre-guide prospects table (#668): the "scroll for more" footer; guide §2 replacement is a separate row — recorded 2026-12-13 (#1139)',
  ],
]);

const args = process.argv.slice(2);
const JSON_OUT = args.includes("--json");
const BASELINE = args.includes("--baseline");
const rootIndex = args.indexOf("--root");
const ROOT = rootIndex >= 0 && args[rootIndex + 1] ? resolve(args[rootIndex + 1]) : REPO_ROOT;

/** Every source file inside the admin surface. */
function filesInScope(root) {
  const files = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && /\.(?:tsx?|jsx?)$/.test(entry.name)) files.push(full);
    }
  };
  for (const rel of SCOPE) walk(join(root, rel));
  return files.sort();
}

function lineAt(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text[i] === "\n") line++;
  return line;
}

/** The end (exclusive) of a JSX/HTML tag whose `<` is at `start`, honouring quotes and `{}` expressions. */
function tagEnd(text, start) {
  let quote = null;
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (quote) {
      if (char === quote && text[i - 1] !== "\\") quote = null;
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      continue;
    }
    if (char === "{") depth++;
    else if (char === "}") depth = Math.max(0, depth - 1);
    else if (char === ">" && depth === 0) return i + 1;
  }
  return -1;
}

/** All `<name …>` tags in `text`, with their byte spans. */
function jsxTags(text, name) {
  const tags = [];
  const re = new RegExp(`<${name}\\b`, "g");
  let match;
  while ((match = re.exec(text)) !== null) {
    const end = tagEnd(text, match.index);
    if (end === -1) continue;
    tags.push({ start: match.index, end, raw: text.slice(match.index, end) });
    re.lastIndex = end;
  }
  return tags;
}

/** Every `className=` literal in the file: `"…"`, `'…'`, a bare template literal, and quoted strings inside `{}`. */
function classNameValues(text) {
  const values = [];
  const needle = "className";
  let i = 0;
  while ((i = text.indexOf(needle, i)) !== -1) {
    if (i > 0 && /[\w$]/.test(text[i - 1])) {
      i += needle.length;
      continue;
    }
    let j = i + needle.length;
    while (j < text.length && /\s/.test(text[j])) j++;
    if (text[j] !== "=") {
      i += needle.length;
      continue;
    }
    j++;
    while (j < text.length && /\s/.test(text[j])) j++;
    const valueStart = j;
    if (text[j] === '"' || text[j] === "'") {
      const quote = text[j];
      const end = text.indexOf(quote, j + 1);
      if (end !== -1) values.push({ value: text.slice(j + 1, end), index: valueStart });
      i = end === -1 ? j + 1 : end + 1;
    } else if (text[j] === "{") {
      let depth = 0;
      let k = j;
      for (; k < text.length; k++) {
        if (text[k] === "{") depth++;
        else if (text[k] === "}") {
          depth--;
          if (depth === 0) {
            k++;
            break;
          }
        }
      }
      const inner = text.slice(j + 1, Math.max(j + 1, k - 1));
      const literal = /["'`]([^"'`]*)["'`]/g;
      let match;
      while ((match = literal.exec(inner)) !== null) values.push({ value: match[1], index: valueStart });
      i = k;
    } else {
      i += needle.length;
    }
  }
  return values;
}

/** §4 rule 1: a table-shaped class token outside the allowlist. */
function tableClassHits(text, rel, hits) {
  for (const { value, index } of classNameValues(text)) {
    const tokens = value.split(/\s+/).filter(Boolean);
    for (const token of tokens) {
      if (!/table/i.test(token)) continue;
      if (TABLE_CLASSES.has(token) || CELL_CLASS.test(token)) continue;
      hits.push({
        rule: RULES.TABLE_CLASS,
        file: rel,
        line: lineAt(text, index),
        message: `table class "${token}" is outside the allowlist (admin-table, admin-table-wrap, admin-table-cell-*)`,
      });
    }
  }
}

/** §4 rule 2: a table page without the two frame classes. */
function pageFrameHits(text, rel, hits) {
  const tableAt = /<table\b/.exec(text)?.index ?? /<[A-Z][A-Za-z0-9]*Table\b/.exec(text)?.index;
  if (tableAt === undefined) return;
  const classes = new Set();
  for (const { value } of classNameValues(text)) for (const token of value.split(/\s+/)) classes.add(token);
  const missing = [];
  if (!classes.has("admin-title")) missing.push("admin-title");
  if (!classes.has("admin-lead")) missing.push("admin-lead");
  if (missing.length === 0) return;
  hits.push({
    rule: RULES.PAGE_FRAME,
    file: rel,
    line: lineAt(text, tableAt),
    message: `table page is missing ${missing.join(" + ")}`,
  });
}

/** §4 rule 3: paging query params and the infinite-scroll sentinel. */
const PAGING_PATTERNS = [
  { re: /[?&]page(?:Size)?=/, label: "page=/pageSize= query string" },
  // An object-literal key, e.g. `new URLSearchParams({ page: …, pageSize: … })`. The `{`/`,` guard keeps a
  // TypeScript parameter (`(page: number)`) and `aria-current="page"` out of the rule.
  { re: /[{,]\s*page(?:Size)?\s*:/, label: "page/pageSize parameter" },
  { re: /\.(?:get|set|append|delete)\(\s*["']page(?:Size)?["']/, label: "page/pageSize parameter" },
  { re: /\bIntersectionObserver\b/, label: "IntersectionObserver" },
  { re: /\bsentinel\b/, label: "infinite-scroll sentinel" },
  { re: /scroll for more/i, label: '"scroll for more" sentinel' },
];

function pagingHits(text, rel, hits) {
  const lines = text.split("\n");
  lines.forEach((line, index) => {
    // A comment that *describes* the paging is documentation, not a use of it.
    if (/^(?:\/\/|\*|\/\*)/.test(line.trim())) return;
    const labels = PAGING_PATTERNS.filter(({ re }) => re.test(line)).map(({ label }) => label);
    if (labels.length === 0) return;
    hits.push({
      rule: RULES.PAGING,
      file: rel,
      line: index + 1,
      message: `paging/infinite scroll: ${labels.join(", ")} (sanctioned: bounded rows + a "narrow the filter" footer)`,
    });
  });
}

/** §4 rule 4: a filter control with no accessible name. */
function filterLabelHits(text, rel, hits) {
  const forms = jsxTags(text, "form").map((form) => {
    const close = text.indexOf("</form>", form.end);
    return {
      ...form,
      filter: /admin-toolbar|role\s*=\s*["']search["']/.test(form.raw),
      regionEnd: close === -1 ? text.length : close,
    };
  });

  const controls = [...jsxTags(text, "input"), ...jsxTags(text, "select"), ...jsxTags(text, "textarea")].sort(
    (a, b) => a.start - b.start,
  );
  const seen = new Set();
  for (const control of controls) {
    if (seen.has(control.start)) continue;
    seen.add(control.start);
    if (/type\s*=\s*["']hidden["']/.test(control.raw)) continue;
    const form = forms.find((candidate) => control.start >= candidate.start && control.start < candidate.regionEnd);
    const search = /type\s*=\s*["']search["']/.test(control.raw);
    if (!search && !(form && form.filter)) continue;
    if (/aria-label\s*=|aria-labelledby\s*=/.test(control.raw)) continue;
    hits.push({
      rule: RULES.FILTER_LABEL,
      file: rel,
      line: lineAt(text, control.start),
      message: "filter control has no aria-label naming the field it filters",
    });
  }
}

const hits = [];
for (const file of filesInScope(ROOT)) {
  const rel = relative(ROOT, file).split("\\").join("/");
  const text = readFileSync(file, "utf8");
  tableClassHits(text, rel, hits);
  if (/(^|\/)app\/\(admin\)\/.*\/page\.tsx$/.test(rel)) pageFrameHits(text, rel, hits);
  pagingHits(text, rel, hits);
  filterLabelHits(text, rel, hits);
}

const keyOf = (hit) => `${hit.file}:${hit.line}:${hit.rule}`;
const fresh = hits.filter((hit) => !ALLOW.has(keyOf(hit)));
const allowlisted = hits.filter((hit) => ALLOW.has(keyOf(hit)));

if (BASELINE) {
  for (const hit of hits) console.log(`  ["${keyOf(hit)}", "${hit.message.replace(/"/g, '\\"')}"],`);
  process.exit(0);
}

if (JSON_OUT) {
  console.log(
    JSON.stringify(
      {
        ok: fresh.length === 0,
        hits,
        fresh,
        allowlisted: allowlisted.map((hit) => ({ ...hit, reason: ALLOW.get(keyOf(hit)) })),
        files: filesInScope(ROOT).length,
      },
      null,
      2,
    ),
  );
  process.exit(fresh.length ? 1 : 0);
}

for (const hit of fresh) console.error(`admin-tables: ${hit.file}:${hit.line} [${hit.rule}] ${hit.message}`);
for (const hit of allowlisted) console.log(`admin-tables: allowed ${hit.file}:${hit.line} [${hit.rule}] — ${ALLOW.get(keyOf(hit))}`);

if (fresh.length) {
  console.error(
    `admin-tables: ${fresh.length} new violation(s) of docs/plan/admin-table-guide.md §4. Fix the page, or add the site to ALLOW in ` +
      `this file with the reason it is deliberate — an allowlist entry with no reason is how this check becomes decorative.`,
  );
  process.exit(1);
}
console.log(
  `admin-tables: ${filesInScope(ROOT).length} admin source file(s), ${allowlisted.length} allowlisted site(s), none new`,
);
