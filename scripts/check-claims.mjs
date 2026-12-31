#!/usr/bin/env node
/**
 * Copy drift check — the claims a stranger reads, against the code that backs them.
 *
 * Every page that numbers something (tools, packages, networks) is a place the number can go stale
 * after the code moves. This has already happened three times: the site said nine tools while the
 * hosted endpoint served one, x402-guard's README warned about missing provenance for two days after
 * it had been fixed, and the hero strip said "5" while nine were registered.
 *
 *   node scripts/check-claims.mjs            # exit 0 clean, 1 drift, 2 cannot read
 *   node scripts/check-claims.mjs --json
 *
 * It reads the truth from source — not from a built artefact, not from the live site — so it runs
 * before the thing it checks could have been deployed.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, extname, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Derive the repo root from this file's location. A hardcoded /work/paystage worked in the container
// and failed in CI, which is the same class of mistake as a claim copied instead of referenced.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];
const ok = [];

/**
 * Measurement registry (#388) — the numbers, not the copy.
 *
 * The checks above compare a *word* on a page against the code. This one compares a *number* against the population that
 * produced it: `docs/state/measurements.json` carries name, value, population, n, measured_at, command and refresh_days.
 * Two failures follow from that, and both are the divergence this row was filed for:
 *
 *   - an entry older than its own `refresh_days` (the 34-vs-33 host count and the "97%" predicate both outlived their run);
 *   - a numeric leaf in a declared page surface with no entry (a number living without its population).
 *
 * This lives in check-claims rather than a second checker because check-claims is already the one place a published number
 * is policed before it ships; the kill criterion for #388 said to extend it, and a second ledger would be two places to drift.
 */
const measurementsOnly = process.argv.includes('--measurements');
const MEASUREMENTS_FILE =
  process.env.PAYSTAGE_MEASUREMENTS ?? join(ROOT, 'docs/state/measurements.json');
/** Tests pin the clock here; production uses the wall clock. */
const MEASUREMENTS_ASOF = process.env.PAYSTAGE_MEASUREMENTS_ASOF
  ? Date.parse(process.env.PAYSTAGE_MEASUREMENTS_ASOF)
  : Date.now();

const RESEARCH_FILES = process.env.PAYSTAGE_RESEARCH_FILES;
const RESEARCH_NUMBER =
  /(?<![\w:.\-^])(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d{3,}(?:\.\d+)?)(?![\w:])/g;

if (measurementsOnly) {
  checkMeasurements();
  checkResearchNumbers();
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ ok: problems.length === 0, passed: ok, problems }, null, 2));
  } else {
    for (const line of ok) console.log(`  ok    ${line}`);
    for (const line of problems) console.log(`  FAIL  ${line}`);
    console.log(
      problems.length === 0
        ? `\nmeasurements: clean (${ok.at(-1) ?? 'registry read'})`
        : `\nmeasurements: ${problems.length} problem(s)`,
    );
  }
  process.exit(problems.length === 0 ? 0 : 1);
}

/** Truth: the tools the package actually registers. */
function registeredTools() {
  const src = readFileSync(join(ROOT, 'packages/mcp/src/tools.ts'), 'utf8');
  const block = src.slice(src.indexOf('export const TOOL_NAMES'), src.indexOf(']', src.indexOf('export const TOOL_NAMES')));
  const names = [...block.matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1]);
  return names;
}

const tools = registeredTools();
if (tools.length === 0) {
  console.error('claims: could not read TOOL_NAMES from packages/mcp/src/tools.ts');
  process.exit(2);
}
ok.push(`package registers ${tools.length} tools`);

/** The number the console renders must equal the number the package registers. */
const lib = readFileSync(join(ROOT, 'apps/console/src/lib/tools.ts'), 'utf8');
const count = Number(/TOOL_COUNT\s*=\s*(\d+)/.exec(lib)?.[1]);
if (count !== tools.length) {
  problems.push(`apps/console/src/lib/tools.ts says ${count} tools; the package registers ${tools.length}`);
} else {
  ok.push(`console constant matches (${count})`);
}

/** Scan the pages a reader actually sees, plus the docs agents read, for a contradicting number. */
const SCAN = ['apps/console/src', 'apps/console/public', 'README.md', 'llms-install.md', 'packages/mcp/README.md'];
const WORD = { 1: 'one', 2: 'two', 3: 'three', 4: 'four', 5: 'five', 6: 'six', 7: 'seven', 8: 'eight', 9: 'nine', 10: 'ten' };
const stale = new RegExp(`\\b(${Object.values(WORD).join('|')}|\\d+)\\s+(small\\s+)?(MCP\\s+)?tools\\b`, 'gi');

function walk(path, out = []) {
  const full = join(ROOT, path);
  let st;
  try { st = statSync(full); } catch { return out; }
  if (st.isDirectory()) {
    for (const entry of readdirSync(full)) {
      if (entry === 'node_modules' || entry.startsWith('.')) continue;
      walk(join(path, entry), out);
    }
  } else if (['.tsx', '.ts', '.md', '.txt'].includes(extname(full))) {
    out.push(path);
  }
  return out;
}

const files = SCAN.flatMap((p) => walk(p));
for (const file of files) {
  const text = readFileSync(join(ROOT, file), 'utf8');
  for (const match of text.matchAll(stale)) {
    const raw = match[1].toLowerCase();
    const value = /^\d+$/.test(raw) ? Number(raw) : Object.entries(WORD).find(([, w]) => w === raw)?.[0];
    if (Number(value) === tools.length) continue;
    // CHANGELOG and historical notes are allowed to describe the past.
    if (file.includes('CHANGELOG')) continue;
    const line = text.slice(0, match.index).split('\n').length;
    problems.push(`${file}:${line} says "${match[0].trim()}" but the package registers ${tools.length}`);
  }
}


/**
 * Package-count claims.
 *
 * The adversarial review found "npm 7 packages" on the live site when there were ten — a claim that was
 * true when written and rotted as packages were published. Nothing counted. This does.
 */
function checkPackageCounts() {
  const published = readdirSync(join(ROOT, "packages"))
    .map((dir) => {
      try {
        const pkg = JSON.parse(readFileSync(join(ROOT, "packages", dir, "package.json"), "utf8"));
        return pkg.private === true ? null : pkg.name;
      } catch {
        return null;
      }
    })
    .filter(Boolean);

  const SCAN = ["apps/console/src", "README.md", "llms-install.md"];
  const files = SCAN.flatMap((p) => walk(p));
  for (const file of files) {
    const text = readFileSync(join(ROOT, file), "utf8");
    // Only the shapes that assert something about *our* catalogue. A "three packages" in a sentence about
    // something else is not a claim about it, and a tolerance band was worse than useless: it skipped the
    // real drift (7 against 10) while still matching prose.
    for (const match of text.matchAll(/(\d+)\s+(?:published\s+)?packages\s*(?:·|,|\s+with\s+provenance)/gi)) {
      const claimed = Number(match[1]);
      if (claimed !== published.length) {
        const line = text.slice(0, match.index).split("\n").length;
        problems.push(`${file}:${line} says "${match[0]}" but ${published.length} packages are published`);
      }
    }
  }
  ok.push(`package count consistent (${published.length} published)`);
}

checkPackageCounts();
checkMcpCards();
checkToolDocs();
checkToolAnnotations();


/**
 * Two copies of the server card.
 *
 * The Worker answers `/.well-known/mcp.json` for agents talking to api.paystage.xyz; the site serves a static
 * copy for crawlers that only look at the apex. Same fact in two files, so it is checked rather than trusted.
 */
function checkMcpCards() {
  const worker = readFileSync(join(ROOT, "apps/hosted/src/routes/well-known-mcp.ts"), "utf8");
  const statik = JSON.parse(readFileSync(join(ROOT, "apps/console/public/.well-known/mcp.json"), "utf8"));
  const pkg = JSON.parse(readFileSync(join(ROOT, "packages/mcp/package.json"), "utf8"));
  const name = /name:\s*"([^"]+)"/.exec(worker)?.[1];
  if (name !== statik.name) {
    problems.push(`mcp.json name differs: worker "${name}" vs site "${statik.name}"`);
  }
  if (!statik.keywords?.includes("x402")) {
    problems.push("mcp.json keywords lost the words an agent searches with");
  }
  // The Worker derives both versions from the package at build time (#963); the static apex copy
  // cannot, so it is generated/checked against the same file rather than trusted.
  if (statik.version !== pkg.version) {
    problems.push(`mcp.json version is ${statik.version}, packages/mcp/package.json says ${pkg.version}`);
  }
  const stdio = statik.transports?.find((transport) => transport.type === "stdio");
  if (stdio?.package?.identifier !== pkg.name) {
    problems.push(`mcp.json stdio package is ${stdio?.package?.identifier}, package.json says ${pkg.name}`);
  }
  if (stdio?.package?.version !== pkg.version) {
    problems.push(`mcp.json stdio version is ${stdio?.package?.version}, package.json says ${pkg.version}`);
  }
  /**
   * #1260: an MCP-native crawler reads `remotes`, not `transports`. Both copies of the parent card must carry the
   * streamable-http remote for the hosted MCP endpoint, or the card again names a server with no reachable URL.
   */
  const remoteUrl = "https://api.paystage.xyz/mcp";
  const statikRemote =
    Array.isArray(statik.remotes) &&
    statik.remotes.some((remote) => remote?.type === "streamable-http" && remote?.url === remoteUrl);
  if (!statikRemote) {
    problems.push(`mcp.json remotes has no streamable-http ${remoteUrl} entry`);
  }
  const workerRemote = /remotes:\s*\[\s*\{\s*type:\s*"streamable-http",\s*url:\s*"https:\/\/api\.paystage\.xyz\/mcp"\s*\}\s*\]/.test(worker);
  if (!workerRemote) {
    problems.push(`worker mcp card has no remotes entry for ${remoteUrl}`);
  }
  ok.push("mcp.json card consistent");
}


/**
 * Every README that lists tools must list all of them.
 *
 * The npm page for @paystage/mcp documented five of nine for weeks while the endpoint served nine and the
 * registry said nine — the same divergence as mcp.so, except ours to fix. Counting here means a new tool
 * cannot ship undocumented in the place most readers arrive.
 */
function checkToolDocs() {
  const toolsSrc = readFileSync(join(ROOT, "packages/mcp/src/tools.ts"), "utf8");
  const names = [...toolsSrc.matchAll(/registerTool\(\s*"([a-z0-9_]+)"/g)].map((m) => m[1]);
  const unique = [...new Set(names)];
  for (const file of ["README.md", "packages/mcp/README.md"]) {
    const text = readFileSync(join(ROOT, file), "utf8");
    // Word boundaries: `includes("evaluate_batch")` matched `evaluate_batch_removed`, so the guard passed
    // while the tool was gone. Proven by renaming it and watching the check stay green.
    const missing = unique.filter((t) => !new RegExp(`\\b${t}\\b`).test(text));
    if (missing.length > 0) {
      problems.push(`${file} documents ${unique.length - missing.length}/${unique.length} tools — missing: ${missing.join(", ")}`);
    }

    // A mention anywhere is not a tool list. The repo README had a nine-tool section *and* a stale five-row
    // table that a reader hits first; counting the table is the only version of this check that would have
    // caught it.
    const tableStart = text.indexOf("| Tool | Status |");
    if (tableStart !== -1) {
      const tableLines = text.slice(tableStart).split("\n");
      const tableRows = [];
      // Walk until the table ends: the first non-table line after at least one row.
      for (const line of tableLines.slice(1)) {
        if (line.startsWith("| `")) tableRows.push(line);
        else if (tableRows.length > 0) break;
      }
      if (tableRows.length !== unique.length) {
        problems.push(`${file}: the "Tools" table lists ${tableRows.length} rows, the server registers ${unique.length}`);
      }
    }
  }
  ok.push(`tool docs complete (${unique.length} tools in both READMEs)`);
}


/**
 * Every tool needs the four annotation fields an MCP host uses as trust badges, and `openWorldHint` must be true only
 * where the tool actually reaches the network — a "read-only" claim that hides a fetch is worse than no annotation.
 */
function checkToolAnnotations() {
  const src = readFileSync(join(ROOT, "packages/mcp/src/tools.ts"), "utf8");
  const NETWORK_TOOLS = new Set([
    "list_outstanding_auths",
    "evaluate_outstanding_auths",
    "evaluate_hip3_trade",   // read-only market query
    "verify_receipt",        // fetches the published key
    "request_testnet_funds", // POSTs to the sepia faucet, which sends a testnet transaction
  ]);
  // Split on the method call, not a receiver name: the curated surface registers through a filtered
  // registrar, and a receiver-specific split silently checked zero tools once that name changed.
  for (const block of src.split("registerTool(").slice(1)) {
    const name = /^\s*"([a-z0-9_]+)"/.exec(block)?.[1];
    if (!name) continue;
    const ann = block.slice(block.indexOf("annotations"), block.indexOf("inputSchema"));
    for (const field of ["title", "readOnlyHint", "destructiveHint", "openWorldHint"]) {
      if (!new RegExp(`${field}:`).test(ann)) problems.push(`${name}: annotation "${field}" missing`);
    }
    const openWorld = /openWorldHint:\s*(true|false)/.exec(ann)?.[1];
    const shouldBeOpen = NETWORK_TOOLS.has(name) ? "true" : "false";
    if (openWorld !== shouldBeOpen) {
      problems.push(`${name}: openWorldHint is ${openWorld}, expected ${shouldBeOpen}${NETWORK_TOOLS.has(name) ? " (it reaches the network)" : ""}`);
    }
  }
  ok.push("tool annotations complete and honest");
}

/**
 * A Mermaid block is a claim about behaviour, and GitHub renders it — nothing else in this repo
 * checks it. #177 drew the pay / review / do_not_pay flow; if a verdict is renamed, the diagram would
 * keep drawing the one the code no longer produces, which is worse than having no diagram.
 *
 * Two directions, because one alone is the failure this repo keeps paying for:
 *   - no invented verdict: every `do_not_*` the diagram names must exist in an evaluator's Decision type
 *   - no missing verdict: every verdict the payment evaluator declares must appear in a diagram
 * A fixed allow-list would only prove the words we already thought of; `do_not_charge` would sail past
 * it, which is exactly how the first version of this check passed while naming a verdict that does not
 * exist.
 */
function checkMermaidVerdicts() {
  const decisionOf = (file) => {
    const src = readFileSync(join(ROOT, file), "utf8");
    const decl = /export type Decision = ([^;]+);/.exec(src)?.[1];
    return decl ? [...decl.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]) : null;
  };
  const payment = decisionOf("packages/preflight/src/evaluate.ts");
  const trade = decisionOf("packages/trade-preflight/src/types.ts");
  if (!payment || !trade) {
    problems.push("could not read a `Decision` type from the evaluators — cannot police the diagrams");
    return;
  }
  const produced = new Set([...payment, ...trade]);

  let readme;
  try {
    readme = readFileSync(join(ROOT, "README.md"), "utf8");
  } catch {
    ok.push("no README to police");
    return;
  }
  const blocks = [...readme.matchAll(/```mermaid\n([\s\S]*?)```/g)].map((m) => m[1]);
  if (blocks.length === 0) {
    ok.push("no mermaid diagrams in the README");
    return;
  }
  const diagram = blocks.join("\n");

  // Direction 1: an invented verdict, whatever it is called.
  const invented = new Set([...diagram.matchAll(/\bdo_not_[a-z_]+\b/g)].map((m) => m[0]).filter((v) => !produced.has(v)));
  for (const verdict of invented) {
    problems.push(`README mermaid names "${verdict}"; the evaluators produce only ${[...produced].join(", ")}`);
  }

  // Direction 2: a verdict the evaluator produces but the diagram does not show.
  for (const verdict of payment) {
    if (!new RegExp(`\\b${verdict}\\b`).test(diagram)) {
      problems.push(`README mermaid never shows "${verdict}", which the payment evaluator produces`);
    }
  }

  if (problems.length === 0) ok.push(`mermaid matches the evaluators (${blocks.length} block(s), shows ${payment.join(", ")})`);
}

/**
 * Read a generated surface. JSON files parse as-is; `lists.generated.ts` is parsed by extracting the named object literal
 * (`"coverage": { ... }`) with a brace walk, so no TypeScript parser and no new dependency is needed.
 */
function surfaceObject(file, roots) {
  const full = file.startsWith('/') ? file : join(ROOT, file);
  const text = readFileSync(full, 'utf8');
  if (file.endsWith('.json')) return JSON.parse(text);
  const out = {};
  for (const root of roots) {
    const key = root.split('.')[0];
    const marker = `"${key}":`;
    const at = text.indexOf(marker);
    if (at === -1) throw new Error(`no ${marker} in ${file}`);
    const brace = text.indexOf('{', at);
    let depth = 0;
    let end = -1;
    for (let i = brace; i < text.length; i++) {
      if (text[i] === '{') depth++;
      else if (text[i] === '}') {
        depth--;
        if (depth === 0) {
          end = i + 1;
          break;
        }
      }
    }
    if (end === -1) throw new Error(`unterminated ${marker} in ${file}`);
    out[key] = JSON.parse(text.slice(brace, end));
  }
  return out;
}

/** Dotted-path lookup. `array.length` is a rendered number in its own right. */
function readPath(value, path) {
  let current = value;
  for (const part of path.split('.')) {
    if (current === null || current === undefined) return undefined;
    if (part === 'length' && Array.isArray(current)) {
      current = current.length;
      continue;
    }
    current = current[part];
  }
  return current;
}

/** Every finite number in an object, with its dotted path. Arrays keep their indices, so a registry entry can name one row. */
function numericLeaves(value, prefix, out) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    out.push([prefix, value]);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => numericLeaves(item, `${prefix}.${index}`, out));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) numericLeaves(child, `${prefix}.${key}`, out);
  }
}

function checkMeasurements() {
  let registry;
  try {
    registry = JSON.parse(readFileSync(MEASUREMENTS_FILE, 'utf8'));
  } catch (error) {
    problems.push(
      `cannot read the measurement registry at ${MEASUREMENTS_FILE} — ${String(error).slice(0, 90)}. Every published number needs an entry there.`,
    );
    return;
  }

  const entries = Array.isArray(registry.entries) ? registry.entries : [];
  if (entries.length === 0) {
    problems.push('docs/state/measurements.json has no entries — a page number cannot be checked against an empty registry');
    return;
  }

  const REQUIRED = ['name', 'value', 'population', 'n', 'measured_at', 'command', 'refresh_days'];
  const names = new Set();
  const registered = new Set();
  let coveredPageNumbers = 0;
  let stale = 0;

  entries.forEach((entry, index) => {
    const label = typeof entry?.name === 'string' && entry.name.trim() ? entry.name : `entry #${index + 1}`;
    for (const field of REQUIRED) {
      if (entry?.[field] === undefined || entry[field] === null || entry[field] === '') {
        problems.push(`measurement "${label}" is missing "${field}"`);
      }
    }
    if (names.has(label)) problems.push(`measurement "${label}" is registered twice`);
    names.add(label);

    if (typeof entry?.value !== 'number' || !Number.isFinite(entry.value)) {
      problems.push(`measurement "${label}" has a non-numeric value`);
    }
    if (!Number.isInteger(entry?.n) || entry.n <= 0) {
      problems.push(`measurement "${label}" needs a positive integer n (the sample size or denominator)`);
    }
    if (typeof entry?.refresh_days !== 'number' || !(entry.refresh_days > 0)) {
      problems.push(`measurement "${label}" needs a positive refresh_days`);
    }
    if (entry?.historical !== undefined && typeof entry.historical !== 'boolean') {
      problems.push(`measurement "${label}" has a non-boolean historical`);
    }
    const historical = entry?.historical === true;

    const measuredAt = Date.parse(entry?.measured_at);
    if (Number.isNaN(measuredAt)) {
      problems.push(`measurement "${label}" has an unreadable measured_at: ${entry?.measured_at}`);
    } else if (historical) {
      // A retired, dated snapshot is never presented as current, so it does not expire;
      // it must instead say when it was retired.
      const retiredAt = Date.parse(entry?.retired_at);
      if (Number.isNaN(retiredAt)) {
        problems.push(
          `historical measurement "${label}" needs a readable retired_at date — record when it stopped being current`,
        );
      }
    } else if (Number.isFinite(MEASUREMENTS_ASOF)) {
      const ageDays = (MEASUREMENTS_ASOF - measuredAt) / 86_400_000;
      if (ageDays > entry.refresh_days) {
        stale++;
        problems.push(
          `measurement "${label}" is stale on ${entry.page ?? 'a published page'}: measured ${entry.measured_at} ` +
            `(${Math.floor(ageDays)} days ago) against refresh_days ${entry.refresh_days} — re-run \`${entry.command}\` ` +
            `and update docs/state/measurements.json`,
        );
      }
    }

    if (entry?.source && entry?.json_path) {
      const key = `${entry.source}::${entry.json_path}`;
      registered.add(key);
      const full = entry.source.startsWith('/') ? entry.source : join(ROOT, entry.source);
      if (existsSync(full)) {
        try {
          const actual = readPath(surfaceObject(entry.source, [entry.json_path]), entry.json_path);
          if (actual === undefined) {
            problems.push(
              `measurement "${label}" points at ${entry.source} ${entry.json_path}, which no longer exists — the page and the registry disagree`,
            );
          } else if (typeof actual !== 'number' || Math.abs(actual - entry.value) > 1e-9) {
            problems.push(
              `measurement "${label}" says ${entry.value}, but ${entry.source} ${entry.json_path} is ${actual} — ` +
                `the registry has drifted from the page's own data`,
            );
          }
        } catch (error) {
          problems.push(`measurement "${label}" cannot read its source ${entry.source} — ${String(error).slice(0, 80)}`);
        }
      }
    }

    if (entry?.page && !existsSync(join(ROOT, entry.page))) {
      problems.push(`measurement "${label}" names the page ${entry.page}, which does not exist`);
    }
  });

  for (const surface of registry.surfaces ?? []) {
    if (!surface?.file || !Array.isArray(surface.roots)) continue;
    let object;
    try {
      object = surfaceObject(surface.file, surface.roots);
    } catch (error) {
      problems.push(`cannot read the page surface ${surface.file} — ${String(error).slice(0, 90)}`);
      continue;
    }
    for (const root of surface.roots) {
      const value = readPath(object, root);
      if (value === undefined) {
        problems.push(`the page surface ${surface.file} no longer has "${root}" — update docs/state/measurements.json`);
        continue;
      }
      const leaves = [];
      numericLeaves(value, root, leaves);
      coveredPageNumbers += leaves.length;
      for (const [path, number] of leaves) {
        if (registered.has(`${surface.file}::${path}`)) continue;
        problems.push(
          `page ${surface.page ?? surface.file} renders ${path} = ${number} (${surface.file}) but ` +
            `docs/state/measurements.json has no entry for it — add name, value, population, n, measured_at, command and refresh_days`,
        );
      }
    }
  }

  if (stale === 0) {
    ok.push(`${entries.length} measurements registered, ${coveredPageNumbers} page numbers covered, 0 stale`);
  }
}

/**
 * Research-file coverage (#395).
 *
 * The page-surface check above walks every numeric leaf in a generated data file. The research prose in `docs/*.md`
 * carries numbers too — the two misses this row was filed for were the rho sample (37,316 resources) and the busiest
 * entry's calls — and those files were not scanned at all. This is deliberately the narrow rule, not "every number in
 * prose":
 *
 *   - only a number in a **table cell** or a **bold span** is a claim a reader is meant to take away; prose may quote
 *     a figure that the surrounding sentence qualifies, and flagging it was the noise the #388 kill criterion warned
 *     about;
 *   - years 1900–2100, HTTP status codes 100–599, row/line references and hex/addresses are allowlisted, because they
 *     are not measurements of a population;
 *   - a number passes when the registry has an entry with that value. The registry entry, not the page, is the place
 *     the population is recorded.
 *
 * The scan lives here for the same reason the measurement check does: one checker, one ledger. `--measurements` and a
 * plain run both execute it, so CI and the console tests see the same rule.
 */
/**
 * Resolve the research corpus. Production is every top-level `docs/*.md`; the env override exists so the tests can
 * point at a temporary file instead of mutating the checked-in docs.
 */
function researchFiles() {
  const resolveOne = (path) => {
    const full = path.startsWith("/") ? path : join(ROOT, path);
    let st;
    try {
      st = statSync(full);
    } catch {
      return [];
    }
    if (!st.isDirectory()) return [path];
    return readdirSync(full)
      .filter((entry) => entry.endsWith(".md"))
      .map((entry) => join(path, entry));
  };
  if (RESEARCH_FILES) return RESEARCH_FILES.split(",").map((p) => p.trim()).filter(Boolean).flatMap(resolveOne);
  return readdirSync(join(ROOT, "docs"))
    .filter((entry) => entry.endsWith(".md"))
    .map((entry) => join("docs", entry));
}

/** Values already in the ledger. A number passes coverage when its population is recorded there. */
function registeredNumbers() {
  try {
    const registry = JSON.parse(readFileSync(MEASUREMENTS_FILE, "utf8"));
    return new Set(
      (registry.entries ?? [])
        .filter((entry) => typeof entry?.value === "number" && Number.isFinite(entry.value))
        .map((entry) => entry.value),
    );
  } catch {
    // checkMeasurements already reports an unreadable registry; do not duplicate the failure.
    return null;
  }
}

/**
 * The allowlist is about *what kind of token* this is, not a list of values. A year is a label; an HTTP status is a
 * protocol constant; a row/line number points at another document; an address is an identifier. None describes a
 * population, so none needs a registry row.
 */
function allowlistedNumber(raw, value, before) {
  const plain = raw.replace(/,/g, "");
  if (/^\d{4}$/.test(plain) && value >= 1900 && value <= 2100) return "year";
  if (/^\d{3}$/.test(plain) && value >= 100 && value <= 599) return "HTTP status code";
  if (/(?:\brow|\bline)\s*[:#]?\s*$/i.test(before)) return "row/line number";
  if (/(?:#|L)$/.test(before)) return "row/line reference";
  // A hex address: the token sits inside a 0x-prefixed run (the number regex itself refuses to start mid-word, so this
  // catches a bare digit run that begins right after `0x`).
  if (/0x[0-9a-fA-F]*$/i.test(before)) return "hex/address";
  return null;
}

/** Table cells and bold spans on one line, with their offsets so a bold number inside a table is not counted twice. */
function claimSpans(line) {
  const spans = [];
  if (/^\s*\|/.test(line)) {
    // Separator row (`| --- | :---: |`) is structure, not a claim.
    if (/^\s*\|?[\s:|-]+\|?\s*$/.test(line)) return spans;
    let offset = 0;
    for (const cell of line.split("|").slice(1, -1)) {
      const at = line.indexOf(cell, offset);
      if (at === -1) continue;
      spans.push({ text: cell, at, kind: "table cell" });
      offset = at + cell.length;
    }
  }
  for (const match of line.matchAll(/\*\*([^*]+)\*\*/g)) {
    spans.push({ text: match[1], at: match.index + 2, kind: "bold span" });
  }
  for (const match of line.matchAll(/__([^_]+)__/g)) {
    spans.push({ text: match[1], at: match.index + 2, kind: "bold span" });
  }
  return spans;
}

function checkResearchNumbers() {
  const values = registeredNumbers();
  if (values === null) return;
  const files = researchFiles();
  let scanned = 0;
  let allowlisted = 0;

  for (const file of files) {
    const full = file.startsWith("/") ? file : join(ROOT, file);
    let text;
    try {
      text = readFileSync(full, "utf8");
    } catch {
      continue;
    }
    const lines = text.split("\n");
    let inFence = false;
    lines.forEach((line, index) => {
      if (/^\s*(?:```|~~~)/.test(line)) {
        inFence = !inFence;
        return;
      }
      // Code samples and comments are examples, not claims; a table or bold span inside one is not rendered prose.
      if (inFence || /^\s*<!--/.test(line)) return;

      const seen = new Set();
      for (const span of claimSpans(line)) {
        for (const match of span.text.matchAll(RESEARCH_NUMBER)) {
          const raw = match[0];
          const value = Number(raw.replace(/,/g, ""));
          if (!Number.isFinite(value)) continue;
          const absolute = span.at + match.index;
          if (seen.has(absolute)) continue;
          seen.add(absolute);
          scanned++;

          // A registry row is the strongest proof; the allowlist is only for tokens that are not measurements at all.
          if (values.has(value)) continue;
          const why = allowlistedNumber(raw, value, line.slice(0, absolute));
          if (why) {
            allowlisted++;
            continue;
          }
          problems.push(
            `research ${file}:${index + 1} has a ${span.kind} number ${raw} (${value}) with no registry entry — ` +
              `add name, value, population, n, measured_at, command and refresh_days to docs/state/measurements.json`,
          );
        }
      }
    });
  }

  ok.push(`research numbers covered (${scanned} table/bold figures in ${files.length} docs, ${allowlisted} allowlisted)`);
}

checkMermaidVerdicts();
checkMeasurements();
checkResearchNumbers();

const payload = { ok: problems.length === 0, tools: tools.length, passed: ok, problems };
if (process.argv.includes('--json')) {
  console.log(JSON.stringify(payload, null, 2));
} else {
  for (const line of ok) console.log(`  ok    ${line}`);
  for (const line of problems) console.log(`  DRIFT ${line}`);
  console.log(problems.length === 0 ? `\nclaims: clean (${files.length} files scanned)` : `\nclaims: ${problems.length} drift(s)`);
}
process.exit(problems.length === 0 ? 0 : 1);
