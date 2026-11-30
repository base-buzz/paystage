#!/usr/bin/env node
/**
 * The list of reason-code templates behind `x-paystage-reason-codes` (#328, asked by the maintainer of Agent402).
 *
 * The glossary promised "a stable string" and showed one example; it never published the set. That is the difference between an ecosystem that can align
 * on names and one where every client invents its own — the asker said they would "rather match our names to yours than invent a different set", which is
 * exactly what a published list is for.
 *
 * The list is **generated from the source**, not written by hand, because a hand-written list is a list that goes stale the first time a guard is added.
 * Every `reasons: [...]` literal and every `reasons.push(...)` argument in the packages is collected, its `${…}` interpolations become `{value}`, and
 * duplicates collapse. `--check` fails when the source carries a template the document does not — and the other way round.
 *
 *   node scripts/gen-reason-codes.mjs           # write docs/reason-codes.md
 *   node scripts/gen-reason-codes.mjs --check   # fail on drift
 */
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const OUT = join(ROOT, "docs/reason-codes.md");
const CHECK = process.argv.includes("--check");
const PACKAGES = join(ROOT, "packages");

/** Every TypeScript file under a package's `src`, excluding tests — a test's fixture string is not a published rule. */
function sources(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      out.push(...sources(path));
      continue;
    }
    if (!/\.ts$/.test(entry.name) || /\.test\.ts$/.test(entry.name)) continue;
    out.push(path);
  }
  return out;
}

/**
 * A captured literal is only usable when it is a *complete* template.
 *
 * The regex stops at the first quote of the same kind, so a message that embeds a nested string — `got ${String(accept.payTo ?? "")}` — captures half of
 * itself. Rather than publish a half-sentence, an unbalanced capture is dropped to `<dynamic>`: the rule code is still listed (which is what a client
 * matches on), and the table says plainly that the message is assembled from values.
 */
const usable = (literal) => !/\$\{|`/.test(template(literal)) && !/[("']$/.test(literal.trim());

/** `${…}` and `\${…}` become `{value}`: the template is the rule, the values are the instance. */
const template = (literal) =>
  literal
    .replace(/\\?\$\{[^}]*\}/g, "{value}")
    .replace(/\s+/g, " ")
    .trim();

/**
 * There are two things a client can match, and the first one is the useful one:
 *
 *  - the **rule code** — the first argument of a `deny("accept.max_amount", …)` / `hold("…")` / `pass("…")` call. It is a stable identifier
 *    (`accept.max_amount`, `step_up.amount`, `velocity.window`), which is what an implementer should match on;
 *  - the **message template** — the prose beside it, with the values substituted at decision time.
 *
 * The first version of this generator only collected `reasonspush` arrays and found 8 strings, missing `amount … exceeds max_amount` entirely: that string is
 * a `deny()` argument, not a `reasons:` literal. A published list that omits the example the asker quoted would have been worse than no list.
 */
const COLLECT = [
  /reasons:\s*\[([^\]]*)\]/g,
  /reasons\.push\(\s*([^)]*)\)/g,
];

/** `deny("code", "detail")`, `hold(...)`, `pass(...)`, `skip(...)` — the rule code and its message. */
const RULE_CALL = /\b(deny|hold|review|pass|skip)\(\s*["'`]([^"'`]+)["'`]\s*,\s*(?:\n\s*)?["'`]([\s\S]*?)["'`]\s*[,)]/g;

const found = new Map();
const rules = new Map();
for (const file of sources(PACKAGES)) {
  const text = readFileSync(file, "utf8");
  for (const pattern of COLLECT) {
    for (const match of text.matchAll(pattern)) {
      const body = match[1];
      for (const literal of body.matchAll(/["'`]([^"'`]{6,})["'`]/g)) {
        const t = usable(literal[1]) ? template(literal[1]) : null;
        if (!t || /^\s*$/.test(t)) continue;
        if (/^[a-z_]+$/.test(t) && t.length < 6) continue; // a short token like "review" is a verdict, not a reason
        const where = relative(ROOT, file);
        if (!found.has(t)) found.set(t, new Set());
        found.get(t).add(where);
      }
    }
  }
}

const rows = [...found.entries()].sort(([a], [b]) => a.localeCompare(b));

/** Rule codes from the helper calls, with one message template each. */
for (const file of sources(PACKAGES)) {
  const text = readFileSync(file, "utf8");
  for (const match of text.matchAll(RULE_CALL)) {
    const [, , code, message] = match;
    if (!/^[a-z][a-z0-9_.]*$/.test(code)) continue;
    const t = usable(message) ? template(message) : "<dynamic — assembled from values, see the source>";
    if (!rules.has(code)) rules.set(code, { message: t, where: new Set() });
    rules.get(code).where.add(relative(ROOT, file));
  }
}

const RULE_ROWS = [...rules.entries()].sort(([a], [b]) => a.localeCompare(b));

const doc = `# Reason-code templates

Every refusal from PayStage carries the rule that fired in \`x-paystage-reason-codes\`. This is the published set of **templates** — the part without the
values — so a client can match our names instead of inventing its own.

Generated by \`scripts/gen-reason-codes.mjs\` from the guards themselves, so the list cannot drift from the code: \`--check\` fails the build when a new
template appears without this file being regenerated. A template with \`{value}\` in it is filled in at decision time — \`amount {value} USDC exceeds
max_amount {value} USDC\` arrives as \`amount 1.00 USDC exceeds max_amount 0.05 USDC\`.

| rule code | message template | where it is raised |
|---|---|---|
${RULE_ROWS.map(([code, v]) => `| \`${code}\` | \`${v.message.replace(/\|/g, "\\|")}\` | ${[...v.where].sort().join(", ")} |`).join("\n")}

## Codes raised outside the accept loop

These come from the guard's own reasons arrays and push calls rather than a deny/hold helper — they are the same strings a client sees, and several are the
fail-closed ones a client is most likely to meet.

| template | where it is raised |
|---|---|
${rows.map(([t, where]) => `| \`${t.replace(/\|/g, "\\|")}\` | ${[...where].sort().join(", ")} |`).join("\n")}

## Notes for an implementer

- Treat the strings as **stable** but not as an enum: they are prose with values substituted, and a client that matches on a substring like
  \`exceeds max_amount\` will keep working when the amounts change.
- A code is a *fact about the decision*, not advice. \`review\` means a human or a stricter policy must decide; it is not a soft \`pay\`.
- If a template you receive is not in this table, the table is stale — that is a bug in our generator, and worth an issue rather than a defensive match.
`;

if (CHECK) {
  if (!existsSync(OUT)) {
    console.error("reason-codes: docs/reason-codes.md is missing — run the generator");
    process.exit(10);
  }
  const current = readFileSync(OUT, "utf8");
  const documented = new Set([...current.matchAll(/^\| `([^`]+)` \|/gm)].map((m) => m[1]));
  const want = [...RULE_ROWS.map(([code]) => code), ...rows.map(([t]) => t)];
  const missing = want.filter((t) => !documented.has(t));
  const have = new Set(want);
  const extra = [...documented].filter((t) => !have.has(t));
  if (missing.length || extra.length) {
    console.error(`reason-codes: the document and the source disagree — ${missing.length} undocumented, ${extra.length} stale`);
    for (const t of missing.slice(0, 10)) console.error(`  undocumented: ${t}`);
    for (const t of extra.slice(0, 10)) console.error(`  stale:        ${t}`);
    process.exit(10);
  }
  console.log(`reason-codes: ${RULE_ROWS.length} rule code(s) and ${rows.length} message(s), all documented and all still raised`);
  process.exit(0);
}

writeFileSync(OUT, doc);
console.log(`reason-codes: wrote ${relative(ROOT, OUT)} — ${RULE_ROWS.length} rule code(s), ${rows.length} message(s)`);
