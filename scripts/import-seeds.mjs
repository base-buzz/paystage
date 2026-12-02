#!/usr/bin/env node
/**
 * Import the research seeds from the markdown manifest into `research_seeds`.
 *
 *   node scripts/import-seeds.mjs docs/research-seeds.md --dry-run
 *   /work/ops/bin/with-secret supabase node scripts/import-seeds.mjs /work/ops/docs/research-seeds.md
 *
 * The markdown is the source of truth for the questions (`/work/ops/docs/research-seeds.md` on 2026-12-02,
 * 23 seeds). This script does not invent a seed, rewrite a question, or fill a missing `settled_by`: a row
 * without one is reported and skipped, because an invented "what settles it" is the difference between a
 * manifest and a wish list.
 *
 * **Idempotent by id.** The write is `POST ...?on_conflict=id` with
 * `Prefer: resolution=ignore-duplicates`, so a second run inserts nothing and, importantly, does not reset a
 * seed that has since been promoted, rejected or given `produced_rows` back to `open`. Merge-duplicates
 * would make the import a workflow reset — the opposite of safe to re-run.
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const FILE_SOURCE = "import:docs/research-seeds.md";
const LEVERS = new Set(["D", "R", "T", "P"]);

function splitCells(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith("|")) return null;
  const parts = trimmed.split("|");
  if (parts[0]?.trim() === "") parts.shift();
  if (parts.length && parts[parts.length - 1]?.trim() === "") parts.pop();
  return parts.map((part) => part.trim());
}

/**
 * Parse the markdown tables. Returns `{ seeds, errors }`; errors carry the line number so a report points
 * at the file rather than at "the import".
 */
export function parseSeeds(markdown) {
  const seeds = [];
  const errors = [];
  const seen = new Set();
  let lever = null;

  const lines = String(markdown).split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const heading = /^##\s+([DRTP])\b/.exec(line);
    if (heading) {
      lever = heading[1];
      continue;
    }
    if (/^##\s+/.test(line)) {
      lever = null;
      continue;
    }

    const cells = splitCells(line);
    if (!cells) continue;
    // header and separator rows
    if (cells[0] === "#" || cells.every((cell) => /^:?-{3,}:?$/.test(cell))) continue;
    if (cells.length < 4) {
      errors.push({ line: index + 1, id: cells[0] ?? null, reason: "a seed row needs id, seed, settled by and feeds" });
      continue;
    }

    const [id, question = "", settledBy = "", feeds = ""] = cells;
    if (!lever) {
      errors.push({ line: index + 1, id, reason: "row is outside a lever section (## D/R/T/P)" });
      continue;
    }
    if (!LEVERS.has(id[0])) {
      errors.push({ line: index + 1, id, reason: `id does not start with a lever (${id[0] ?? "none"})` });
      continue;
    }
    if (id[0] !== lever) {
      errors.push({ line: index + 1, id, reason: `id belongs to lever ${id[0]} but sits under section ${lever}` });
      continue;
    }
    if (seen.has(id)) {
      errors.push({ line: index + 1, id, reason: "duplicate id — the first row wins" });
      continue;
    }
    if (!question.trim()) {
      errors.push({ line: index + 1, id, reason: "empty question — not a seed" });
      continue;
    }
    if (!settledBy.trim()) {
      // Deliberately not filled in. The markdown must say what settles the question.
      errors.push({ line: index + 1, id, reason: "no settled_by — not imported (the markdown must name what answers it)" });
      continue;
    }

    seen.add(id);
    seeds.push({
      id,
      lever: id[0],
      question: question.trim(),
      settled_by: settledBy.trim(),
      feeds: feeds.trim() ? feeds.trim() : null,
      status: "open",
      promoted_to: null,
      produced_rows: [],
      rejected_reason: null,
      source: FILE_SOURCE,
    });
  }

  return { seeds, errors };
}

function printErrors(errors) {
  for (const error of errors) {
    console.error(`  ✗ line ${error.line}${error.id ? ` ${error.id}` : ""}: ${error.reason}`);
  }
}

async function main(argv) {
  const dryRun = argv.includes("--dry-run");
  const json = argv.includes("--json");
  const path = argv.find((arg) => !arg.startsWith("--")) ?? "docs/research-seeds.md";

  let markdown;
  try {
    markdown = readFileSync(path, "utf8");
  } catch {
    console.error(`import-seeds: cannot read ${path} — pass the markdown path as the first argument`);
    return 2;
  }

  const { seeds, errors } = parseSeeds(markdown);
  console.log(`import-seeds: parsed ${seeds.length} seed${seeds.length === 1 ? "" : "s"} from ${path}, ${errors.length} rejected`);
  if (errors.length) printErrors(errors);
  if (json) console.log(JSON.stringify(seeds, null, 2));
  if (dryRun) return errors.length ? 1 : 0;

  if (seeds.length === 0) {
    console.error("import-seeds: nothing valid to import");
    return errors.length ? 1 : 2;
  }

  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.error(
      "import-seeds: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required (use /work/ops/bin/with-secret supabase …)",
    );
    return 2;
  }

  const endpoint = `${url.replace(/\/$/, "")}/rest/v1/research_seeds?on_conflict=id`;
  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        // Keep an existing row exactly as it is: status, promoted_to and produced_rows are workflow state.
        Prefer: "resolution=ignore-duplicates,return=representation",
      },
      body: JSON.stringify(seeds),
    });
  } catch (error) {
    console.error(`import-seeds: could not reach Supabase — ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }

  if (!response.ok) {
    console.error(`import-seeds: write failed with HTTP ${response.status}`);
    console.error((await response.text()).slice(0, 1_000));
    return 2;
  }

  const inserted = await response.json();
  const insertedIds = new Set(inserted.map((row) => row.id));
  const skipped = seeds.filter((seed) => !insertedIds.has(seed.id)).map((seed) => seed.id);
  console.log(`import-seeds: inserted ${inserted.length}, already present/unchanged ${skipped.length}`);
  if (skipped.length) console.log(`  existing: ${skipped.join(", ")}`);
  return errors.length ? 1 : 0;
}

// Importable by the test suite without running the CLI.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
