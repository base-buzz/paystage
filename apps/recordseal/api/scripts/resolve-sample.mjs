#!/usr/bin/env node
// Build the Recordseal entity graph for the staged US sample and print graph answers.
//
//   node scripts/resolve-sample.mjs                 # committed fixture subset
//   node scripts/resolve-sample.mjs --staged-dir /srv/warehouse/datasets/recordseal/raw
//
// The staged run reads the three staged CSV slices (NY property assessment,
// Chicago traffic crashes, CourtListener dockets), builds raw records with the
// SHA-256 of each exact source line and the licence row for its source, resolves
// entities/aliases/edges/candidates, and checks every edge traces to a raw record
// and a licence row. No network, no database writes.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import {
  answerGraphQuery,
  buildGraph,
  graphSummary,
  validateGraphTraceability,
} from "../src/resolve.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(HERE, "..", "tests", "fixtures", "resolve");

const STAGED_SOURCES = [
  {
    source_id: "ny-property-assessment-rolls",
    file: "ny-property-assessment-slice-1000.csv",
    source_class: "property",
    version: "ny-property-assessment-rolls@2026-12-30",
    licence: "ny-property-assessment-rolls-openny-2026-12-30",
    native: (d) => `${d.swis_code ?? ""}-${d.print_key_code ?? ""}`,
  },
  {
    source_id: "chicago-traffic-crashes",
    file: "chicago-traffic-crashes-slice-500.csv",
    source_class: "traffic",
    version: "chicago-traffic-crashes@2026-12-30",
    licence: "chicago-traffic-crashes-cot-2026-12-30",
    native: (d) => d.crash_record_id ?? "",
  },
  {
    source_id: "courtlistener-dockets-2026-09-30",
    file: "courtlistener-dockets-slice-500.csv",
    source_class: "court",
    version: "courtlistener-dockets-2026-09-30@2026-12-30",
    licence: "courtlistener-dockets-pdm-2026-12-30",
    native: (d) => d.id ?? "",
  },
];

function parseCsvLine(text) {
  const out = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      out.push(field);
      field = "";
    } else {
      field += ch;
    }
  }
  out.push(field);
  return out;
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function readStaged(stagedDir) {
  const rawRecords = [];
  for (const source of STAGED_SOURCES) {
    const buffer = readFileSync(join(stagedDir, source.file));
    const lines = buffer.toString("utf8").split("\n");
    const header = parseCsvLine(lines[0].replace(/^\ufeff/, ""));
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (line.trim() === "") continue;
      const values = parseCsvLine(line);
      const payload = Object.fromEntries(header.map((key, idx) => [key, values[idx] ?? ""]));
      rawRecords.push({
        id: `${source.source_id}:${i}`,
        source_id: source.source_id,
        source_class: source.source_class,
        source_version: source.version,
        native_id: source.native(payload),
        retrieved_at: "2026-12-30T00:00:00Z",
        raw_sha256: sha256(Buffer.from(line, "utf8")),
        licence_record_id: source.licence,
        payload,
        source_line: i,
      });
    }
  }
  return rawRecords;
}

function readJsonl(path) {
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line));
}

function main() {
  const args = process.argv.slice(2);
  const idx = args.indexOf("--staged-dir");
  const licences = readJsonl(join(FIXTURE, "licences.jsonl"));
  let rawRecords;
  let label;
  if (idx !== -1) {
    const dir = args[idx + 1];
    if (!dir) {
      console.error("--staged-dir needs a directory");
      process.exit(2);
    }
    rawRecords = readStaged(dir);
    label = `staged slices at ${dir}`;
  } else {
    rawRecords = readJsonl(join(FIXTURE, "raw-records.jsonl"));
    label = "committed fixture subset";
  }

  const graph = buildGraph({ rawRecords, licences });
  const trace = validateGraphTraceability(graph);
  const summary = graphSummary(graph);
  console.log(`resolve-sample: ${label}`);
  console.log(JSON.stringify(summary));
  if (!trace.ok) {
    console.error("traceability FAILED:");
    for (const p of trace.problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(`traceability PASS: ${summary.edges} edges + ${summary.candidates} candidates each name a raw record and licence row`);

  // One graph answer per staged source (an exact identifier from the sample).
  const queries = [
    { entity: "parcel", id: "010100-41.00-2-25" },
    { entity: "address", id: "3 W TERMINAL ST" },
    { entity: "entity", id: "azd:2:17-cr-00285" },
    { entity: "address", id: "45 rapp rd albany" },
  ];
  for (const query of queries) {
    const answer = answerGraphQuery(graph, query);
    const edgeSummary = answer.edges.map((e) => `${e.edge_type}:${e.match_method}@${e.match_confidence}`);
    console.log(
      `answer ${query.entity}:${query.id} -> ${answer.status}; entity=${answer.entity ? answer.entity.canonical_name : "null"}; edges=${edgeSummary.join(",") || "none"}; candidates=${answer.candidates.length}`,
    );
  }
  if (summary.edges === 0 || summary.candidates === 0) {
    console.error("expected resolved edges and unresolved candidates for the staged sample");
    process.exit(1);
  }
}

main();
