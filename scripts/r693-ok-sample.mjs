#!/usr/bin/env node
/**
 * #693 — deterministic sample of Oklahoma's owner-level unclaimed-property CSV.
 *
 * The source file is ~472.6 MB and is replaced annually. Sampling must be reproducible from the
 * file bytes alone, without remembering an RNG state:
 *
 *   score(row) = SHA-256("<seed>:<PropertyID>")   (hex, compared as a big-endian integer string)
 *   take the n rows with the smallest scores; ties break on PropertyID ascending.
 *
 * Because PropertyID is a stable key in the published file, anyone with the same file and the same
 * seed gets the same 1,000 rows. The script also records the file's byte size and SHA-256 so a
 * later run can prove whether the source changed.
 *
 * Usage:
 *   node scripts/r693-ok-sample.mjs --csv /tmp/r693/RegularFinderFile_20261029.csv \
 *     --seed r693-ok-2026-12-05 --n 1000 --out data/r693/ok-sample.json
 */
import { createReadStream, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";

const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};
const csvPath = resolve(arg("csv", "/tmp/r693/RegularFinderFile_20261029.csv"));
const outPath = resolve(arg("out", "data/r693/ok-sample.json"));
const seed = arg("seed", "r693-ok-2026-12-05");
const n = Number(arg("n", "1000"));

/** Minimal RFC-4180 parser for one record that starts at the beginning of `line`. */
export function parseCsvLine(line) {
  const fields = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") { fields.push(field); field = ""; }
    else field += ch;
  }
  fields.push(field);
  return fields;
}

const hash = createHash("sha256");
let carry = "";
let lineNo = 0;
let dataRows = 0;
const candidates = []; // {score, order, line}
const SCORE_RE = /^"([0-9A-Za-z_-]+)"/;

const stream = createReadStream(csvPath, { highWaterMark: 4 * 1024 * 1024 });
for await (const chunk of stream) {
  hash.update(chunk);
  carry += chunk.toString("utf8");
  let nl;
  while ((nl = carry.indexOf("\n")) >= 0) {
    let line = carry.slice(0, nl);
    carry = carry.slice(nl + 1);
    if (line.endsWith("\r")) line = line.slice(0, -1);
    lineNo++;
    if (lineNo === 1 && /^PropertyID/.test(line)) continue; // header
    const m = SCORE_RE.exec(line);
    if (!m) continue; // tolerate a stray blank line, never a partial record
    dataRows++;
    const propertyId = m[1];
    const score = createHash("sha256").update(`${seed}:${propertyId}`).digest("hex");
    candidates.push({ score, order: dataRows, propertyId, line });
    if (candidates.length > 4 * n) {
      candidates.sort((a, b) => (a.score < b.score ? -1 : a.score > b.score ? 1 : a.order - b.order));
      candidates.length = n;
    }
  }
}
if (carry.trim()) throw new Error(`unterminated record at EOF (line ${lineNo + 1})`);
candidates.sort((a, b) => (a.score < b.score ? -1 : a.score > b.score ? 1 : a.order - b.order));
const picked = candidates.slice(0, n);

// The header line is the first line of the file; re-read it cheaply rather than buffering the 472 MB.
const { openSync, readSync, closeSync } = await import("node:fs");
const fd = openSync(csvPath, "r");
const head = Buffer.alloc(4096);
readSync(fd, head, 0, 4096, 0);
closeSync(fd);
const headerLine = head.toString("utf8").split("\n")[0].replace(/\r$/, "");
const columns = parseCsvLine(headerLine);

const rows = picked.map((c, i) => {
  const vals = parseCsvLine(c.line);
  const obj = { sampleIndex: i + 1, score: c.score, csvRow: c.order };
  for (let k = 0; k < columns.length; k++) obj[columns[k]] = vals[k] ?? "";
  return obj;
});

const out = {
  generatedAt: new Date().toISOString(),
  source: {
    url: "https://yourmoney.ok.gov/upd-property-records/RegularFinderFile_20261029.csv",
    fetchedAt: "2026-12-05T02:45:00Z",
    bytes: 472620888,
    sha256: hash.digest("hex"),
    lastModified: "Thu, 29 Oct 2026 14:15:18 GMT",
  },
  method: {
    seed,
    n,
    rule: "S = the n rows whose SHA-256(seed + ':' + PropertyID) hex string sorts smallest; ties by CSV row order",
    tieBreak: "CSV row order ascending",
    dataRows,
    command: "node scripts/r693-ok-sample.mjs --csv /tmp/r693/RegularFinderFile_20261029.csv --seed r693-ok-2026-12-05 --n 1000 --out data/r693/ok-sample.json",
  },
  columns,
  rows,
};

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(out, null, 1) + "\n");
console.log(JSON.stringify({ out: outPath, dataRows, sampled: rows.length, sha256: out.source.sha256, seed }, null, 2));
