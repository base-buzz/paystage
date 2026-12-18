#!/usr/bin/env node
/**
 * Generate the #992 migration that gives `loop.items` a real property dimension.
 *
 * **Why a generator and not a typed list.** The property index already exists outside the database, in two files the queue
 * writer maintains: `docs/backlog.md` (the `· property: <domain>` line under a row) and `docs/state/row-properties.jsonl`
 * (the hand-tag proposals that filled the gaps). The migration must carry the same assignments, and a second hand-typed
 * copy would drift from the file the check reads. This script reads both, resolves each written value against the
 * property pages' declared `domain:` and `aliases:`, and emits the `update … from (values …)` in row-id order. It refuses
 * to emit anything when a tag cannot be resolved, so a typo fails the generator rather than disappearing from the store.
 *
 *   node scripts/gen-loop-property-backfill.mjs                 # print the SQL
 *   node scripts/gen-loop-property-backfill.mjs --write         # write docs/specs/loop-items-property.sql
 *   node scripts/gen-loop-property-backfill.mjs --check         # exit 1 when the committed file has drifted
 *   node scripts/gen-loop-property-backfill.mjs --ops <dir>     # read another ops checkout (default /work/ops)
 *
 * The output is deterministic: no timestamp, no environment-dependent ordering. The same index always produces the same
 * bytes, which is what makes `--check` a useful guard. The ops tree is not in this repository, so CI cannot run the check;
 * the host runs it before applying the migration.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "docs/specs/loop-items-property.sql");

const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : null;
};
const OPS = resolve(flag("--ops") ?? "/work/ops");
const WRITE = args.includes("--write");
const CHECK = args.includes("--check");
const BACKLOG = join(OPS, "docs/backlog.md");
const PROPOSALS = join(OPS, "docs/state/row-properties.jsonl");
const PROPERTY_DIR = join(OPS, "docs/plan/properties");

function die(message, code = 2) {
  console.error(`gen-loop-property-backfill: ${message}`);
  process.exit(code);
}

for (const [path, what] of [
  [BACKLOG, "backlog"],
  [PROPOSALS, "row-properties proposals"],
  [PROPERTY_DIR, "property pages"],
]) {
  if (!existsSync(path)) die(`${what} not found at ${path} — pass --ops <checkout>`);
}

/** The declared property set: the page's `domain:` is canonical, `aliases:` is what a row may write instead. */
function loadProperties() {
  const pages = [];
  for (const file of readdirSync(PROPERTY_DIR).filter((name) => name.endsWith(".md")).sort()) {
    const text = readFileSync(join(PROPERTY_DIR, file), "utf8");
    const front = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? "";
    const declared = (key) => (new RegExp(`^${key}:\\s*(.+)$`, "m").exec(front)?.[1] ?? "").trim();
    const domain = declared("domain").toLowerCase();
    if (!domain) die(`property page ${file} has no declared domain:`);
    const aliases = declared("aliases")
      .split(",")
      .map((alias) => alias.trim().toLowerCase())
      .filter(Boolean);
    pages.push({ domain, aliases });
  }
  if (pages.length === 0) die("no property pages found");
  return pages;
}

function resolveProperty(value, pages) {
  const wanted = String(value ?? "").trim().toLowerCase();
  if (!wanted) return null;
  const page =
    pages.find((candidate) => candidate.domain === wanted) ??
    pages.find((candidate) => candidate.aliases.includes(wanted));
  return page ? page.domain : null;
}

/**
 * Every written tag, keyed by row id. The two sources are kept side by side rather than one overwriting the other so a
 * disagreement can be reported instead of silently resolved by file order.
 */
function loadTags() {
  const tags = new Map();
  const add = (id, value, source) => {
    const list = tags.get(id) ?? [];
    list.push({ value: String(value).trim().toLowerCase(), source });
    tags.set(id, list);
  };

  // `docs/backlog.md`: a row starts at `N. `, its property line is the `· property:` line inside the block.
  let current = null;
  for (const line of readFileSync(BACKLOG, "utf8").split("\n")) {
    const row = /^(\d{1,4})\.\s+/.exec(line);
    if (row) {
      current = Number(row[1]);
      continue;
    }
    const tag = /^\s*·\s*property:\s*(\S+)\s*$/.exec(line);
    if (tag && current !== null) add(current, tag[1], "docs/backlog.md");
  }

  // `docs/state/row-properties.jsonl`: a null property is a reviewed, genuinely ambiguous row — it assigns nothing.
  for (const line of readFileSync(PROPOSALS, "utf8").split("\n").filter((entry) => entry.trim())) {
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      die(`row-properties.jsonl has a line that is not JSON: ${line.slice(0, 80)}`);
    }
    if (!Number.isInteger(row.id)) die(`row-properties.jsonl entry has no integer id: ${line.slice(0, 80)}`);
    if (row.property === null || row.property === undefined) continue;
    add(row.id, row.property, "docs/state/row-properties.jsonl");
  }
  return tags;
}

const pages = loadProperties();
const tags = loadTags();
const assignment = new Map();
const unresolved = [];
const conflicts = [];
for (const [id, written] of tags) {
  const resolved = new Map();
  for (const tag of written) {
    const property = resolveProperty(tag.value, pages);
    if (property) resolved.set(property, tag.source);
    else unresolved.push({ id, ...tag });
  }
  if (resolved.size === 0) continue; // reported below: every tag for this row is unresolved
  if (resolved.size > 1) {
    conflicts.push({ id, properties: [...resolved.keys()] });
    continue;
  }
  assignment.set(id, [...resolved.keys()][0]);
}
// A typo is tolerable only when another source resolves the same row; an assignment is never dropped for one bad line.
const lost = unresolved.filter((item) => !assignment.has(item.id));
if (lost.length > 0) {
  for (const item of lost) {
    console.error(`  unresolved row ${item.id}: "${item.value}" (${item.source}) is not a declared domain or alias`);
  }
  die(`${lost.length} row(s) have no resolvable property tag — fix the index rather than guessing an assignment`, 1);
}
if (conflicts.length > 0) {
  for (const item of conflicts) {
    console.error(`  row ${item.id}: sources name ${item.properties.join(" and ")}`);
  }
  die(`${conflicts.length} row(s) are assigned two properties — resolve the index before migrating`, 1);
}

const rows = [...assignment.entries()].sort(([a], [b]) => a - b);
const counts = new Map();
for (const [, property] of rows) counts.set(property, (counts.get(property) ?? 0) + 1);

const domains = pages.map((page) => page.domain).sort();
const values = rows.map(([id, property]) => `    (${id}, '${property}')`).join(",\n");
const propertyValues = domains.map((domain) => `    ('${domain}')`).join(",\n");
const tally = domains.map((domain) => `--   ${domain.padEnd(16)} ${String(counts.get(domain) ?? 0).padStart(3)} row(s)`).join("\n");

const sql = `-- #992 — a property dimension on the queue, and the view the admin's measured column reads.
--
-- GENERATED by \`node scripts/gen-loop-property-backfill.mjs --write\`. Do not edit the values list by hand: the index in
-- \`docs/plan/properties/*.md\` decides what a row may name, and the two queue sources below decide what it does name.
--   • docs/state/row-properties.jsonl — the hand-tag proposals, including the rows whose backlog block has no property line;
--   • docs/backlog.md — each row's \`· property: <domain>\` line, where it has one.
-- Both are read from the ops checkout (\`--ops\`, default /work/ops). A value is resolved against the property pages'
-- declared \`domain:\` / \`aliases:\`. The generator refuses to run when a row has no resolvable tag or two sources name
-- different properties, so this file cannot silently drop or invent an assignment.
--
-- STATUS: **not applied by the #992 lane.** This is a \`loop\` schema write, owned by the queue writer on the host. The
-- console lane can change the read path; it cannot change the store. Apply in one transaction on the host:
--   psql "$LOOP_DATABASE_URL" -v ON_ERROR_STOP=1 -f docs/specs/loop-items-property.sql
-- then deploy the loop API change in \`scripts/loop-api-properties.patch\`, which reads \`loop.property_closures\`.
--
-- Assignment tally (${rows.length} rows):
${tally}

-- 1 · the column. Nullable on purpose: an untagged row has no property, and the view keeps the title proxy for exactly
--     those rows rather than inventing an owner.
alter table loop.items add column if not exists property text;
comment on column loop.items.property is
  'The property this row serves (#992); null when the row is not attributed. Backfilled from docs/state/row-properties.jsonl and the · property: line in docs/backlog.md.';

-- 2 · the backfill. \`property is null\` makes it idempotent and keeps a later manual assignment authoritative.
update loop.items as i
   set property = v.property
  from (values
${values}
  ) as v(row_id, property)
 where i.row_id = v.row_id
   and i.property is null;

-- 3 · the measured column's read path. \`closed_30d\` is what \`/properties\` shows; \`basis\` is the honesty label.
--
--     • no row carries a property (the column exists but the backfill has not run, or it failed halfway): the whole view
--       falls back to the title match the API used before #992, so a half-migrated store cannot print seven exact zeros;
--     • a property whose rows all carry the field: \`exact\`;
--     • a property whose count includes null-property rows whose title names it: \`proxy\` (or \`mixed\` when both contribute).
--
--     The title fallback matches the domain's first label as a whole word, the same rule the console used for item rows:
--     a title saying \`mint402\` belongs to mint402.xyz, while \`paystages\` is not paystage.xyz.
create or replace view loop.property_closures as
with prop(property) as (values
${propertyValues}
),
store as (
  select count(*) filter (where property is not null)::int as assigned,
         count(*) filter (where property is null)::int as unassigned
    from loop.items
),
counted as (
  select
    p.property,
    count(*) filter (
      where i.property = p.property
        and i.closed_at is not null and i.closed_at > now() - interval '30 days'
    )::int as exact_30d,
    count(*) filter (
      where i.property is null
        and i.closed_at is not null and i.closed_at > now() - interval '30 days'
        and split_part(p.property, '.', 1) = any(regexp_split_to_array(lower(coalesce(i.title, '')), '[^a-z0-9]+'))
    )::int as proxy_30d,
    count(*) filter (where i.property = p.property and i.state = 'closed')::int as exact_total,
    count(*) filter (
      where i.property is null
        and i.state = 'closed'
        and split_part(p.property, '.', 1) = any(regexp_split_to_array(lower(coalesce(i.title, '')), '[^a-z0-9]+'))
    )::int as proxy_total,
    s.assigned,
    s.unassigned
  from prop p
  cross join store s
  left join loop.items i on i.property = p.property or i.property is null
  group by p.property, s.assigned, s.unassigned
)
select
  property,
  (exact_30d + proxy_30d)::int as closed_30d,
  (exact_total + proxy_total)::int as closed_total,
  case
    when s.assigned = 0 then 'proxy'
    -- A zero is exact only when no row is waiting for a property: on a half-backfilled store it is an unknown, not a fact.
    when exact_30d + exact_total = 0 and proxy_30d + proxy_total = 0 and s.unassigned > 0 then 'proxy'
    when proxy_30d + proxy_total = 0 then 'exact'
    when exact_30d + exact_total = 0 then 'proxy'
    else 'mixed'
  end as basis,
  exact_30d,
  proxy_30d
from counted
cross join store s
order by property;

-- The API's per-property rows become:
--   select property, closed_30d, closed_total, basis from loop.property_closures order by property;
-- and \`properties_basis\` says what the column carries. The console reads each row's \`basis\` and prints the matching
-- sentence, so an exact count is never captioned as a proxy.
`;

if (CHECK) {
  const current = existsSync(OUT) ? readFileSync(OUT, "utf8") : "";
  if (current !== sql) die(`${OUT} has drifted from the index — run --write`, 1);
  console.log(`gen-loop-property-backfill: ${OUT} is current (${rows.length} rows)`);
} else if (WRITE) {
  writeFileSync(OUT, sql);
  console.log(`gen-loop-property-backfill: wrote ${OUT} (${rows.length} rows, ${domains.length} properties)`);
} else {
  process.stdout.write(sql);
}
