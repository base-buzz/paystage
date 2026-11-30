#!/usr/bin/env node
/**
 * How many x402 sellers publish each discovery surface — derived, never quoted (#586).
 *
 * The research note said "OpenAPI 77%, llms.txt 15%, /mcp 9%" over "1,239 origins". That sentence cannot be true as written: 1,822 origins at 77% implies a
 * denominator near 2,366, and 77% of 1,239 is 954. The shares are real; the denominator in the sentence was wrong, which is why this generator exists —
 * **the predicate and the denominator travel with the number**.
 *
 *   node scripts/gen-discovery-shares.mjs            # write the snapshot
 *   node scripts/gen-discovery-shares.mjs --check    # fail when the committed snapshot and the atlas disagree
 *
 * The predicate: an origin counts as publishing a surface when its atlas entry has `sources[surface] > 0` — the number of tools the crawler recovered
 * *through* that surface, which is a stricter test than "the file exists".
 */
import { readFileSync, writeFileSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const ATLAS = "/work/ops/docs/state/tools-atlas.jsonl";
const OUT = join(ROOT, "apps/console/src/lib/discovery-shares.generated.json");
const CHECK = process.argv.includes("--check");

const SURFACES = [
  { id: "openapi", label: "/openapi.json", question: "Can an agent read a machine contract before calling?" },
  { id: "llms", label: "/llms.txt", question: "Is there a prose summary an agent can read first?" },
  { id: "mcp", label: "/mcp", question: "Is there a protocol endpoint an agent can speak to?" },
  { id: "wellKnown", label: "/.well-known/x402", question: "Is the resource list published for an indexer?" },
];

if (!existsSync(ATLAS)) {
  if (CHECK) {
    console.log("discovery-shares: the atlas is not present in this environment — the snapshot is not re-derived here");
    process.exit(0);
  }
  console.error(`discovery-shares: no atlas at ${ATLAS} — refusing to write a snapshot with no input`);
  process.exit(2);
}

const rows = readFileSync(ATLAS, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
const total = rows.length;
const counts = Object.fromEntries(SURFACES.map((s) => [s.id, rows.filter((r) => (r.sources?.[s.id] ?? 0) > 0).length]));

const snapshot = {
  measuredAt: rows[0]?.at?.slice(0, 10) ?? "unknown",
  generatedFrom: "ops/docs/state/tools-atlas.jsonl",
  atlasBytes: statSync(ATLAS).size,
  denominator: total,
  predicate: "an origin counts when its atlas entry has sources[surface] > 0 — tools recovered through that surface, not merely a file that exists",
  surfaces: SURFACES.map((s) => ({
    ...s,
    origins: counts[s.id],
    share: Math.round((counts[s.id] / total) * 10_000) / 10_000,
  })),
  note:
    "The research note quoted these shares against 1,239 origins; 77% of 1,239 is 954, so the denominator was wrong while the counts were right. " +
    "The atlas holds the counts, so the atlas supplies the denominator too.",
};

if (CHECK) {
  if (!existsSync(OUT)) {
    console.error("discovery-shares: no committed snapshot — run the generator");
    process.exit(10);
  }
  const committed = JSON.parse(readFileSync(OUT, "utf8"));
  const drift = [];
  if (committed.denominator !== snapshot.denominator) drift.push(`denominator ${committed.denominator} → ${snapshot.denominator}`);
  for (const s of snapshot.surfaces) {
    const was = committed.surfaces.find((c) => c.id === s.id);
    if (!was || was.origins !== s.origins) drift.push(`${s.label} ${was?.origins ?? "missing"} → ${s.origins}`);
  }
  if (drift.length) {
    console.error(`discovery-shares: ${drift.length} figure(s) moved — regenerate the snapshot`);
    for (const d of drift) console.error(`  ${d}`);
    process.exit(10);
  }
  console.log(`discovery-shares: ${snapshot.surfaces.length} surface(s) agree with the atlas over ${total.toLocaleString("en-US")} origins`);
  process.exit(0);
}

writeFileSync(OUT, JSON.stringify(snapshot, null, 2) + "\n");
console.log(`discovery-shares: wrote ${OUT.replace(ROOT, "")} — ${snapshot.surfaces.map((s) => `${s.label} ${(s.share * 100).toFixed(1)}%`).join(" · ")} over ${total.toLocaleString("en-US")} origins`);
