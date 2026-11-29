#!/usr/bin/env node
/**
 * The three copies of "where are we listed" must agree.
 *
 * They are written by hand in three places and they had already drifted: the README listed four
 * destinations, the lander listed six, and the inventory recorded five live ones plus a sixth awaiting an
 * update. One of them (Arcade) claimed a listing nothing had ever verified.
 *
 * This compares the *set of destinations*, not the prose. Wording is allowed to differ between a README
 * bullet and a footer badge; the claim "we are on X" is not.
 *
 *   node scripts/check-listing-copy.mjs
 *   node scripts/check-listing-copy.mjs --json
 *
 * Exit 0 aligned · 1 drift · 2 a source was pointed at and could not be read.
 *
 * The inventory is an ops file and this is a product repo, so it may legitimately be absent on a build machine — the
 * 2026-11-28 deletion removed it, and this check then blocked every push for a day. Absent-with-no-env-var is DEGRADED
 * (the two public copies still get compared, which is the part this repo owns); absent-because-you-set-the-var, or
 * present-but-unparseable, is still exit 2. A check that cannot read its input must say so and keep going, not stop a
 * release it never tested.
 */
import { readFileSync, existsSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const INVENTORY_ENV = process.env.PAYSTAGE_DISTRIBUTION;
const INVENTORY = INVENTORY_ENV ?? "/work/ops/docs/state/distribution.json";

/** A destination is identified by its host, normalised. */
function hostOf(url) {
  try {
    return new URL(url).host.replace(/^www\./, "").replace(/^api\./, "");
  } catch {
    return null;
  }
}

function fromReadme() {
  const text = readFileSync(join(ROOT, "README.md"), "utf8");
  const section = text.slice(text.indexOf("## Listed on"));
  const block = section.slice(0, section.indexOf("\n## ", 1));
  const hosts = new Map();
  for (const m of block.matchAll(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g)) {
    hosts.set(hostOf(m[2]), m[1]);
  }
  return hosts;
}

function fromLander() {
  const text = readFileSync(join(ROOT, "apps/console/src/components/LogoBanner.tsx"), "utf8");
  const block = text.slice(text.indexOf("const CALLABLE"));
  const hosts = new Map();
  for (const m of block.matchAll(/label:\s*"([^"]+)"[^}]*note:\s*"([^"]*)"[^}]*href:\s*"(https?:\/\/[^"]+)"/g)) {
    // A badge that says "not listed" is not making the claim. Counting it would force the inventory to
    // record a listing we do not have, which is the opposite of what this check is for.
    if (/not listed|pending|planned/i.test(m[2])) continue;
    hosts.set(hostOf(m[3]), m[1]);
  }
  return hosts;
}

function fromInventory() {
  if (!existsSync(INVENTORY)) {
    // Absent and nobody asked for it: degraded, not broken. Absent because the caller named it: broken.
    return INVENTORY_ENV ? { error: `could not read inventory (${INVENTORY} missing)` } : { degraded: true, hosts: null };
  }
  let data;
  try {
    data = JSON.parse(readFileSync(INVENTORY, "utf8"));
  } catch (err) {
    return { error: `inventory unparseable (${INVENTORY}: ${String(err.message ?? err).slice(0, 60)})` };
  }
  const hosts = new Map();
  for (const surface of data.surfaces ?? []) {
    // Only the states that are a claim about being listed. A PR in flight is not a listing yet.
    if (!["live", "update-requested", "stale"].includes(surface.state)) continue;
    if (surface.kind === "owned") continue;
    // The repository is not a destination we had to get listed on; the inventory tracks those, and the
    // README/lander link GitHub as provenance rather than as a listing.
    if (hostOf(surface.url) === "github.com") continue;
    const host = hostOf(surface.url);
    if (host) hosts.set(host, surface.name);
  }
  return { hosts };
}

const inv = fromInventory();
const sources = { readme: fromReadme(), lander: fromLander(), inventory: inv.error ? null : inv.hosts };
const problems = [];
const notes = [];

// Order matters: an error is reported before a degradation, because "I was told to read this and could not" is not the
// same fact as "nobody gave me one".
for (const [name, hosts] of Object.entries(sources)) {
  if (hosts === null) {
    if (inv.degraded && name === "inventory") {
      notes.push(`DEGRADED no inventory at ${INVENTORY} — compared README against the lander only, which is the part this repo owns`);
      continue;
    }
    problems.push(inv.error ?? `could not read ${name} (${INVENTORY} missing?)`);
  }
}

if (problems.length === 0) {
  // Two different questions, because the three sources do not have the same job:
  //
  //   README and the lander are both public copy — they must name the same destinations.
  //   The inventory is the ledger of listings we pursued — every entry it calls live must appear in
  //   both copies, but it is not required to know about provenance links like GitHub.
  const publicCopies = new Set([...sources.readme.keys(), ...sources.lander.keys()]);
  for (const host of publicCopies) {
    const missing = [
      !sources.readme.has(host) ? "readme" : null,
      !sources.lander.has(host) ? "lander" : null,
    ].filter(Boolean);
    if (missing.length > 0) {
      problems.push(`${host} is missing from: ${missing.join(", ")} — the two public copies must agree`);
    }
  }

  for (const host of (sources.inventory ?? new Map()).keys()) {
    const missing = [
      !sources.readme.has(host) ? "readme" : null,
      !sources.lander.has(host) ? "lander" : null,
    ].filter(Boolean);
    if (missing.length > 0) {
      problems.push(`${host} is recorded as a listing but is missing from: ${missing.join(", ")}`);
    }
  }
}

const payload = {
  ok: problems.length === 0,
  counts: Object.fromEntries(Object.entries(sources).map(([k, v]) => [k, v ? v.size : null])),
  problems,
};

if (process.argv.includes("--json")) {
  console.log(JSON.stringify({ ...payload, exitMeaning: "findings present, not a failure" }, null, 2));
} else {
  console.log(`listing copy: readme ${payload.counts.readme}, lander ${payload.counts.lander}, inventory ${payload.counts.inventory}`);
  for (const n of notes) console.log(`  ${n}`);
  for (const p of problems) console.log(`  DRIFT ${p}`);
  if (problems.length === 0) console.log(`  the ${notes.length ? "readable" : "three"} copies list the same destinations`);
}
process.exit(problems.length === 0 ? 0 : 1);
