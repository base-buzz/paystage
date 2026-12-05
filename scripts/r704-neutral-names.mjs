#!/usr/bin/env node
/**
 * #704 — the 1,000-name neutral population the bulk-file hit rate is measured on.
 *
 * The row needs a population that was **not** chosen to match Oklahoma's file. Nothing in the repo carried one, so this
 * script derives it from two public, documented US populations and records enough for anyone to reproduce the draw:
 *
 *   surnames     US Census Bureau, 2010 Census surnames (`Names_2010Census.csv`), weighted by the number of people
 *                carrying each name. The `ALL OTHER NAMES` aggregate row is dropped: it is not a name, and it would make
 *                the sample un-matchable.
 *   given names  US Census Bureau, 1990 Census first-name distributions (`dist.female.first`, `dist.male.first`),
 *                weighted by frequency. The two lists are combined at 50/50, because the files give each name as a
 *                percentage of its own sex and the reproduction assumes an even sex ratio — a stated assumption, not a
 *                hidden one.
 *
 * The draw is **weighted sampling without replacement** (Efraimidis–Spirakis): every candidate gets the exponential key
 *
 *     u    = (int(sha256("<seed>|<kind>|<NAME>")[0..13 hex], 16) + 1) / 2^52      (0 < u <= 1)
 *     key  = -ln(u) / weight
 *
 * and the n smallest keys win. A larger weight tends to produce a smaller key, and a bigger population name is therefore
 * more likely to be drawn — which is what "a random person's surname" means. The seed, the sources' SHA-256 hashes and
 * their byte sizes are written into the output, so the same files and the same seed give the same 1,000 names and a
 * changed source is detectable.
 *
 *   node scripts/r704-neutral-names.mjs \
 *     --surnames /tmp/r704/Names_2010Census.csv \
 *     --female /tmp/r704/dist.female.first --male /tmp/r704/dist.male.first \
 *     --out data/r704/neutral-names.json
 *   node scripts/r704-neutral-names.mjs --check     # exit 10 when the committed sample no longer re-derives
 *
 * Exit 0 written/in step · 10 out of step · 2 a source is missing or malformed.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};
const CHECK = argv.includes("--check");

const DEFAULTS = {
  surnames: "/tmp/r704/Names_2010Census.csv",
  female: "/tmp/r704/dist.female.first",
  male: "/tmp/r704/dist.male.first",
  out: resolve(ROOT, "data/r704/neutral-names.json"),
};
const paths = {
  surnames: resolve(arg("surnames", DEFAULTS.surnames)),
  female: resolve(arg("female", DEFAULTS.female)),
  male: resolve(arg("male", DEFAULTS.male)),
  out: resolve(arg("out", DEFAULTS.out)),
};
const SEED = arg("seed", "r704-neutral-2026-12-05");
const N = Number(arg("n", "1000"));
const READ_ON = arg("read-on", "2026-12-05");

const fail = (code, message) => {
  console.error(`r704-neutral-names: ${message}`);
  process.exit(code);
};

for (const key of ["surnames", "female", "male"]) {
  if (!existsSync(paths[key])) {
    fail(2, `no ${key} source at ${paths[key]} — download it from the URL recorded in the output and pass --${key}`);
  }
}

const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const bytes = (file) => statSync(file).size;

/** `(int(first 13 hex digits) + 1) / 2^52` — uniform in (0, 1], exact in a double. */
function unit(seed, kind, name) {
  const hex = createHash("sha256").update(`${seed}|${kind}|${name}`).digest("hex").slice(0, 13);
  return (Number.parseInt(hex, 16) + 1) / 2 ** 52;
}

/**
 * Efraimidis–Spirakis: keep the n smallest `-ln(u) / weight`. `weight` is an absolute population count (surnames) or a
 * relative frequency (given names); only the ordering matters, and both are positive.
 */
function weightedSample(candidates, n, seed, kind) {
  return candidates
    .map((candidate) => ({ ...candidate, key: -Math.log(unit(seed, kind, candidate.name)) / candidate.weight }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.name < b.name ? -1 : 1))
    .slice(0, n)
    .map(({ name, weight }) => ({ name, weight }));
}

/** 2010 Census surnames: `name,rank,count,...`; drop the aggregate row and anything with a non-positive count. */
function readSurnames(file) {
  const lines = readFileSync(file, "utf8").split("\n").filter(Boolean);
  const header = lines.shift();
  if (!/^name,rank,count/.test(header)) fail(2, `${file}: unexpected header — expected name,rank,count`);
  const rows = [];
  let dropped = 0;
  for (const line of lines) {
    const [name, , countText] = line.split(",");
    if (!name || name === "ALL OTHER NAMES") {
      dropped++;
      continue;
    }
    const count = Number(countText);
    if (!Number.isFinite(count) || count <= 0) continue;
    rows.push({ name: name.trim().toUpperCase(), weight: count });
  }
  return { rows, dropped, total: lines.length };
}

/** 1990 Census first names: `NAME freq cumfreq rank`, whitespace separated. Combined at 50/50 male/female. */
function readGiven(file, sex) {
  const rows = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 2) continue;
    const [name, freqText] = parts;
    const freq = Number(freqText);
    if (!name || !Number.isFinite(freq) || freq <= 0) continue;
    // `freq` is a percentage *of its own sex*; halve it so the two lists together are one population.
    rows.push({ name: name.toUpperCase(), weight: freq * 0.5, sex });
  }
  return rows;
}

if (!Number.isInteger(N) || N <= 0) fail(2, `--n must be a positive integer, got ${arg("n", "1000")}`);

const surnames = readSurnames(paths.surnames);
const given = [...readGiven(paths.female, "female"), ...readGiven(paths.male, "male")];
if (surnames.rows.length < N) fail(2, `only ${surnames.rows.length} usable surnames — cannot draw ${N}`);
if (given.length < N) fail(2, `only ${given.length} usable given names — cannot draw ${N}`);

const drawnSurnames = weightedSample(surnames.rows, N, SEED, "surname");
const drawnGiven = weightedSample(given, N, SEED, "given");

/**
 * Pair the two independent draws in rank order. Both lists come out of their own weighted draw; pairing by rank is an
 * arbitrary but deterministic and sex-neutral join. The pair is the person; the last-name + first-initial key is what the
 * Oklahoma file is matched on.
 */
const names = drawnSurnames.map((surname, i) => {
  const givenName = drawnGiven[i].name;
  return {
    surname: surname.name,
    given: givenName,
    initial: givenName[0],
  };
});

const payload = {
  schema: "paystage-neutral-names/v1",
  purpose:
    "A neutral population of 1,000 names, drawn from public US name distributions and not from Oklahoma's unclaimed-property file, for the #704 bulk-file hit-rate measurement.",
  seed: SEED,
  n: N,
  readOn: READ_ON,
  derivation: {
    method: "Efraimidis-Spirakis weighted sampling without replacement, exponential keys",
    formula: "key = -ln(u) / weight, where u = (int(sha256('<seed>|<kind>|<NAME>')[0..13 hex], 16) + 1) / 2^52; keep the n smallest keys",
    surnameWeight: "US Census 2010 count of people carrying the surname",
    givenWeight: "US Census 1990 first-name frequency (percent of that sex), halved and pooled across the female and male lists",
    pairing: "the two independent draws are paired by rank (the i-th surname with the i-th given name)",
    sexRatioAssumption: "50/50, because the 1990 files give each name as a percentage of its own sex",
    tieBreak: "name ascending",
  },
  sources: [
    {
      kind: "surnames",
      url: "https://www2.census.gov/topics/genealogy/2010surnames/names.zip",
      file: "Names_2010Census.csv (inside names.zip)",
      sha256: sha256(paths.surnames),
      bytes: bytes(paths.surnames),
      readOn: READ_ON,
      candidates: surnames.rows.length,
      excludedAggregateRows: surnames.dropped,
      note: "The 'ALL OTHER NAMES' row is an aggregate of 29,312,001 people, not a surname, so it is excluded; the 162,254 listed surnames cover the rest of the 2010 population.",
    },
    {
      kind: "given-female",
      url: "https://www2.census.gov/topics/genealogy/1990surnames/dist.female.first",
      sha256: sha256(paths.female),
      bytes: bytes(paths.female),
      readOn: READ_ON,
      candidates: readGiven(paths.female, "female").length,
    },
    {
      kind: "given-male",
      url: "https://www2.census.gov/topics/genealogy/1990surnames/dist.male.first",
      sha256: sha256(paths.male),
      bytes: bytes(paths.male),
      readOn: READ_ON,
      candidates: readGiven(paths.male, "male").length,
    },
  ],
  names,
};

const text = `${JSON.stringify(payload, null, 2)}\n`;

if (CHECK) {
  if (!existsSync(paths.out)) fail(10, `${paths.out} is missing — run without --check and commit the result`);
  const committed = readFileSync(paths.out, "utf8");
  if (committed !== text) {
    fail(
      10,
      `${paths.out} no longer re-derives from the recorded sources and seed — a name was edited, the seed changed, or a source file changed. Re-run and commit.`,
    );
  }
  console.log(`r704-neutral-names: ${N} names re-derive from seed ${SEED} and ${payload.sources.length} hashed sources`);
  process.exit(0);
}

mkdirSync(dirname(paths.out), { recursive: true });
writeFileSync(paths.out, text);
console.log(
  `r704-neutral-names: ${N} names from ${surnames.rows.length} surnames and ${given.length} given names, seed ${SEED} → ${paths.out.replace(`${ROOT}/`, "")}`,
);
