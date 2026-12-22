/**
 * Pure helpers for the figures register (#1101).
 *
 * The register is generated from the pages' data files by `scripts/gen-figure-register.mjs`; this
 * module holds the rules so the generator and `scripts/check-figure-labels.mjs` (and the test
 * suite) exercise the same code.
 *
 * The rules, from R306, R307, R309 and R311:
 *
 *  1. Two register entries may share a `label` only when they share the whole tuple
 *     `population / unit / window / source`. A second meaning gets a distinct label.
 *  2. Every registered figure must carry a `data-figure="<id>"` placement on a scanned surface,
 *     and every `data-figure` on a scanned surface must be in the register.
 *  3. Tables declare their figure once on the column `<th>` and carry `data-row-key` on each
 *     `<tr>`; a cell that overrides its column's figure makes the column resolve to more than one
 *     figure, which is a definition defect and fails — not a rendering option.
 *  4. (#1871) Every `data-figure` placement renders its population string (`<FigurePopulation id="…" />`
 *     in the same file), and a label that shares only generic terms with a figure on another page must
 *     carry a population-specific qualifier. `income 7d` named three different numbers on three pages
 *     ($586,811 observatory, $246,456 payee join, $198,436 chain split); the label, not only the
 *     tooltip, has to say which.
 */

/** `a.b.0.c` → the value, or `undefined` when any step is missing. */
export function resolvePath(value, path) {
  if (typeof path !== "string" || path === "") return undefined;
  return path.split(".").reduce((current, key) => {
    if (current === null || current === undefined) return undefined;
    return current[key];
  }, value);
}

/** The tuple a label must uniquely identify. */
export function tupleOf(entry) {
  return [entry.population, entry.unit, entry.window, entry.source].map((part) => String(part ?? "").trim()).join(" · ");
}

/**
 * Every literal figure id in one source file, with its 1-based line.
 *
 * A literal `data-figure="<id>"` marks the number directly. R309's smallest change for an
 * internally-formatting panel is a `figureId="<id>"` prop whose value the panel puts on its own
 * root; both are a placement, and both are scanned.
 */
export function collectPlacements(file, text) {
  const placements = [];
  const lines = text.split("\n");
  lines.forEach((line, index) => {
    for (const match of line.matchAll(/(?:data-figure|figureId)="([^"]+)"/g)) {
      placements.push({ file, id: match[1], line: index + 1 });
    }
  });
  return placements;
}

/** Every `data-figure={...}` that is not a string literal — an id the scanner cannot resolve. */
export function collectDynamicFigures(file, text) {
  const found = [];
  const boundToProp = /data-figure=\{\s*figureId\s*\}/.test(text) && /figureId\s*:\s*string/.test(text);
  text.split("\n").forEach((line, index) => {
    for (const match of line.matchAll(/data-figure=\{(?!\s*["'`])/g)) {
      /* `data-figure={figureId}` is the R309 prop shape; anything else is an id the scan cannot resolve. */
      if (boundToProp && /data-figure=\{\s*figureId\s*\}/.test(line)) continue;
      found.push({ file, line: index + 1, source: line.trim() });
    }
  });
  return found;
}

/** The `<th>`/`<td>`/`<tr>` facts a table needs for the R311 locator rule. */
export function collectTables(file, text) {
  const tables = [];
  const tableBlocks = text.matchAll(/<table\b[\s\S]*?<\/table>/g);
  for (const block of tableBlocks) {
    const body = block[0];
    const thIds = [...body.matchAll(/<th\b[^>]*data-figure="([^"]+)"/g)].map((match) => match[1]);
    /* Only body rows carry a row key; the header row is the column declaration, not a subject. */
    const bodyBlocks = [...body.matchAll(/<tbody\b[\s\S]*?<\/tbody>/g)].map((match) => match[0]).join("\n") || body;
    const rowMatches = [...bodyBlocks.matchAll(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/g)];
    const rowKeys = rowMatches.filter((match) => /data-row-key=/.test(match[1])).length;
    /* A cell that declares its own figure must match the figure of the column at that index. */
    const cells = [];
    for (const row of rowMatches) {
      const tds = [...row[2].matchAll(/<td\b([^>]*)>/g)];
      tds.forEach((td, index) => {
        const own = /data-figure="([^"]+)"/.exec(td[1]);
        if (own) cells.push({ index, figure: own[1], column: thIds[index] ?? null });
      });
    }
    if (thIds.length === 0 && cells.length === 0) continue;
    tables.push({ file, thIds, rows: rowMatches.length, rowKeys, cells });
  }
  return tables;
}

/**
 * Audit one already-collected register against one already-collected set of surface placements.
 * Returns an array of human-readable problems; empty means green.
 *
 * `entries` are register entries (`{id, label, population, unit, window, source, page}`).
 * `placements` are `{file, id, line}` from `collectPlacements`.
 * `tables` are `{file, thIds, rows, rowKeys, tdFigures}` from `collectTables`.
 * `dynamic` are dynamic `data-figure` attributes the scanner cannot resolve.
 */
export function auditFigureRegister({ entries, placements, tables = [], dynamic = [] }) {
  const problems = [];
  const ids = new Set(entries.map((entry) => entry.id));

  /* 1. one label, one tuple */
  const byLabel = new Map();
  for (const entry of entries) {
    const tuple = tupleOf(entry);
    if (!byLabel.has(entry.label)) byLabel.set(entry.label, new Map());
    byLabel.get(entry.label).set(tuple, entry.id);
  }
  for (const [label, tuples] of byLabel) {
    if (tuples.size > 1) {
      const ids2 = [...tuples.values()].join(", ");
      problems.push(`label "${label}" names ${tuples.size} different definitions (${ids2}) — a second meaning needs a distinct label`);
    }
  }

  /* 2. every rendered figure has a register id, and every id is rendered */
  const placed = new Set(placements.map((placement) => placement.id));
  for (const entry of entries) {
    if (!placed.has(entry.id)) problems.push(`register entry "${entry.id}" has no data-figure placement on its surface`);
  }
  for (const placement of placements) {
    if (!ids.has(placement.id)) problems.push(`${placement.file}:${placement.line} renders data-figure "${placement.id}", which is not in the register`);
  }
  for (const item of dynamic) {
    problems.push(`${item.file}:${item.line} uses a dynamic data-figure the scan cannot resolve — use a literal id: ${item.source}`);
  }

  /* 3. a table column resolves to exactly one figure */
  for (const table of tables) {
    if (table.thIds.length > 0 && table.rowKeys !== table.rows) {
      problems.push(`${table.file}: a table with a data-figure column has ${table.rows - table.rowKeys} row(s) without data-row-key`);
    }
    for (const cell of table.cells) {
      if (cell.figure !== cell.column) {
        problems.push(`${table.file}: a cell declares data-figure "${cell.figure}" while its column declares "${cell.column ?? "none"}" — the column's cells resolve to more than one figure`);
      }
    }
  }

  return problems;
}

/* ── #1871: population strings and population-specific labels ─────────────────────────────────────── */

/**
 * The nouns a figure label shares across surfaces. They are not wrong on their own, but a label made
 * only of these (plus a window and a unit) does not say which population it counts.
 */
export const GENERIC_TERMS = new Set([
  "income", "share", "shares", "concentration", "settlement", "settlements", "transfer", "transfers",
  "wallet", "wallets", "payer", "payers", "provider", "providers", "payee", "payees", "seller",
  "sellers", "accept", "accepts", "count", "counts", "counted", "reported", "total", "totals",
  "distinct", "top", "value", "usd", "amount", "volume", "listings", "settled", "median",
]);

/** Window and unit words: they date or measure a figure, they do not say what it counts. */
const WINDOW_TERMS = new Set([
  "7d", "7", "days", "day", "6h", "6", "h", "hour", "hours", "1", "weekly", "latest", "row",
  "series", "each", "window", "capture", "read", "per", "vs", "by", "at", "in", "of", "the", "a",
  "an", "and", "to", "for", "is", "with", "from", "over", "as", "not", "our", "its", "this",
]);

/** `["top", "10", "share", …]` from a label, lower-cased and punctuation-split. */
export function labelTokens(label) {
  return String(label ?? "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

const NUMBER_WORDS = new Set(["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "ten"]);

/** The tokens that make a label more than a generic noun and a window: the population qualifier. */
export function specificTokens(label) {
  return labelTokens(label).filter(
    (token) => !GENERIC_TERMS.has(token) && !WINDOW_TERMS.has(token) && !NUMBER_WORDS.has(token) && !/^\d+$/.test(token),
  );
}

/**
 * One problem per label that is only generic nouns while another page publishes a figure under the
 * same generic term. The fix is a qualifier in the label ("income 7d · observatory payout-address
 * transfers"), not a longer tooltip: the label is what a reader compares.
 */
export function auditPopulationSpecificLabels(entries) {
  const problems = [];
  const families = new Map();
  for (const entry of entries) {
    for (const token of new Set(labelTokens(entry.label))) {
      if (!GENERIC_TERMS.has(token)) continue;
      if (!families.has(token)) families.set(token, []);
      families.get(token).push(entry);
    }
  }
  for (const [term, members] of families) {
    if (new Set(members.map((entry) => entry.page)).size < 2) continue;
    for (const entry of members) {
      if (specificTokens(entry.label).length === 0) {
        problems.push(
          `label "${entry.label}" (${entry.id}) is only generic terms around "${term}" while another page publishes a figure under the same term ` +
            `(${members.filter((member) => member.page !== entry.page).map((member) => member.id).join(", ")}) — the label must name its population`,
        );
      }
    }
  }
  return problems;
}

/**
 * `<FigurePopulation id="…" />` in one source file, with its 1-based line. A literal id only: the
 * register's tuple is what renders, so an id the scan cannot resolve is the same defect as a
 * dynamic `data-figure`.
 */
export function collectPopulations(file, text) {
  const found = [];
  text.split("\n").forEach((line, index) => {
    for (const match of line.matchAll(/<FigurePopulation\b[^>]*\bid="([^"]+)"/g)) {
      found.push({ file, id: match[1], line: index + 1 });
    }
    for (const match of line.matchAll(/<FigurePopulation\b[^>]*\bid=\{(?!\s*["'`])/g)) {
      const boundToProp = /id=\{\s*figureId\s*\}/.test(line) && /figureId\s*:\s*string/.test(text);
      if (!boundToProp) {
        found.push({ file, id: null, line: index + 1, source: line.trim() });
      }
    }
  });
  return found;
}

/**
 * Every `data-figure` needs its population rendered in the same file. The register holds the tuple,
 * so a page that omits the component is a page printing a number with no definition beside it.
 */
export function auditPopulationRendered({ entries, placements, populations }) {
  const problems = [];
  const ids = new Set(entries.map((entry) => entry.id));
  for (const item of populations) {
    if (item.id === null) {
      problems.push(`${item.file}:${item.line} uses a dynamic FigurePopulation id the scan cannot resolve — use a literal id: ${item.source}`);
    } else if (!ids.has(item.id)) {
      problems.push(`${item.file}:${item.line} renders a population for "${item.id}", which is not in the register`);
    } else if (!placements.some((placement) => placement.id === item.id && placement.file === item.file)) {
      problems.push(`${item.file}:${item.line} renders the population for "${item.id}" but no data-figure="${item.id}" is in that file`);
    }
  }
  for (const placement of placements) {
    if (!populations.some((item) => item.id === placement.id && item.file === placement.file)) {
      problems.push(`${placement.file}:${placement.line} renders data-figure "${placement.id}" without its population string — add <FigurePopulation id="${placement.id}" /> beside it`);
    }
  }
  return problems;
}
