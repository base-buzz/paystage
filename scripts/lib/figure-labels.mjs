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
