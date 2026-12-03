#!/usr/bin/env node
/**
 * The published profile must equal the generated one (#profile-publish, 2026-12-03).
 *
 * The page's whole job is being **current**, so staleness is the failure that matters: a JSON file that quietly froze a week ago reads as a status page and is
 * actually a diary. A stale deploy of the data becomes a red check instead of a wrong page.
 *
 *   node scripts/check-published-profile.mjs                     # compare the local artefact to the ops source
 *   node scripts/check-published-profile.mjs --url https://…     # compare the SERVED bytes to the ops source
 *
 * Exit 0 equal · 1 stale or missing · 2 the source or artefact is unreadable.
 */
import { existsSync, readFileSync } from "node:fs";

const ROOT = new URL("..", import.meta.url).pathname;
const SOURCE = process.env.PROFILE_PROJECTS_SOURCE ?? "/work/ops/docs/state/profile-projects.json";
const LOCAL = `${ROOT}apps/console/public/profile-projects.json`;
const urlIndex = process.argv.indexOf("--url");
const url = urlIndex >= 0 ? process.argv[urlIndex + 1] : null;

const readSource = () => {
  if (!existsSync(SOURCE)) {
    console.error(`published-profile: ${SOURCE} is missing — cannot say whether anything is current`);
    process.exit(2);
  }
  const parsed = JSON.parse(readFileSync(SOURCE, "utf8"));
  return {
    ...parsed,
    properties: [...parsed.properties].sort((a, b) => String(a.domain).localeCompare(String(b.domain))),
    publishedFrom: "docs/state/profile-projects.json",
  };
};

const expected = `${JSON.stringify(readSource(), null, 2)}\n`;

if (url) {
  const res = await fetch(url, { headers: { "cache-control": "no-cache" } }).catch(() => null);
  if (!res || !res.ok) {
    console.error(`published-profile: ${url} unreachable (${res ? res.status : "no response"})`);
    process.exit(1);
  }
  const body = await res.text();
  if (body !== expected) {
    const served = (() => {
      try {
        return JSON.parse(body);
      } catch {
        return null;
      }
    })();
    console.error(`published-profile: the served document is STALE — served generatedAt ${served?.generatedAt ?? "unparseable"}, source ${readSource().generatedAt}`);
    process.exit(1);
  }
  console.log(`published-profile: the served document matches the generated profile (${readSource().properties.length} properties)`);
  process.exit(0);
}

if (!existsSync(LOCAL)) {
  console.error(`published-profile: ${LOCAL} is missing — run apps/console/scripts/emit-profile-projects.mjs`);
  process.exit(1);
}
if (readFileSync(LOCAL, "utf8") !== expected) {
  console.error("published-profile: the built artefact does not match the generated profile — re-emit it");
  process.exit(1);
}
console.log(`published-profile: the built artefact matches the generated profile (${readSource().properties.length} properties)`);
