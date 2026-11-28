/**
 * The pack manifest: the table `/brand` renders and the check compares with the zip.
 *
 * It is built from the entries **actually in the archive**, so the page cannot hand-list a file
 * that is not in the download and the download cannot gain a file the page does not show. The
 * `use` line and the `format` come from `brand-catalogue.mjs` (the pack's file list); the
 * dimensions are measured from the entry bytes by `brand-inspect.mjs`.
 *
 * `scripts/gen-brand-pack-manifest.mjs` writes `brand/pack-manifest.json`; the check rebuilds the
 * same object from a fresh zip and fails when the committed copy differs. Pure: no filesystem.
 */
import { PACK_ENTRIES } from "./brand-catalogue.mjs";
import { measureAndFormat } from "./brand-inspect.mjs";

/**
 * @param {string} version the spec date the pack follows
 * @param {Map<string, Uint8Array>} entries the archive, read by `readStoreZip`
 */
export function buildPackManifest(version, entries) {
  if (!(entries instanceof Map)) throw new TypeError("brand-pack-manifest: entries must be a Map");
  const rows = PACK_ENTRIES.map((item) => {
    const data = entries.get(item.name);
    if (!data) {
      throw new Error(`brand-pack-manifest: the archive has no ${item.name}, so the table cannot describe it`);
    }
    return {
      name: item.name,
      format: item.format,
      dimensions: measureAndFormat(data, item.format),
      use: item.use,
    };
  });
  return {
    version,
    entryCount: rows.length,
    entries: rows,
  };
}

/**
 * Compare a committed manifest with one rebuilt from the archive. Returns named differences:
 * a missing or extra row, a changed dimension, a changed format or a changed use line.
 *
 * @param {{ version?: string, entryCount?: number, entries?: { name: string }[] } | null} committed
 * @param {{ version: string, entryCount: number, entries: { name: string, format: string, dimensions: string, use: string }[] }} expected
 * @returns {string[]}
 */
export function manifestProblems(committed, expected) {
  const problems = [];
  if (committed === null || typeof committed !== "object") {
    return ["brand/pack-manifest.json is not a JSON object"];
  }
  if (committed.version !== expected.version) {
    problems.push(`manifest version is ${JSON.stringify(committed.version)}, expected ${JSON.stringify(expected.version)}`);
  }
  const rows = Array.isArray(committed.entries) ? committed.entries : [];
  const byName = new Map(rows.map((row) => [row.name, row]));
  const expectedNames = expected.entries.map((row) => row.name);
  const actualNames = rows.map((row) => row.name);

  for (const name of expectedNames) {
    if (!byName.has(name)) problems.push(`the page table has no row for ${name}, which is in the zip`);
  }
  for (const name of actualNames) {
    if (!expectedNames.includes(name)) problems.push(`the page table lists ${name}, which is not in the zip`);
  }
  if (committed.entryCount !== expected.entryCount) {
    problems.push(`manifest entryCount is ${committed.entryCount}, expected ${expected.entryCount}`);
  }
  for (const row of expected.entries) {
    const actual = byName.get(row.name);
    if (!actual) continue;
    if (actual.format !== row.format) {
      problems.push(`${row.name}: table format is ${JSON.stringify(actual.format)}, the zip says ${JSON.stringify(row.format)}`);
    }
    if (actual.dimensions !== row.dimensions) {
      problems.push(`${row.name}: table says ${JSON.stringify(actual.dimensions)}, the zip entry measures ${JSON.stringify(row.dimensions)}`);
    }
    if (actual.use !== row.use) {
      problems.push(`${row.name}: the table's use line differs from the catalogue's`);
    }
  }
  if (JSON.stringify(actualNames) !== JSON.stringify(expectedNames) && problems.length === 0) {
    problems.push("the page table is not in zip order");
  }
  return problems;
}
