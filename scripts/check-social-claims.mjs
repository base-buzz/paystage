#!/usr/bin/env node
/**
 * A social note may not imply a presence or an ownership we cannot show (#1958).
 *
 * Measured 2026-12-24 (R814): @paystage_xyz has bio "paystage | agent payments", 11 followers,
 * following 184 and 12 posts; its last post is 2026-11-18, a link to the mcp.so listing
 * https://mcp.so/servers/paystage-6d8a8f. Nothing was posted after that date, and the account's
 * ownership is asserted by Dave, not API-verified (r.jina.ai returns an X login wall and Wayback
 * has no snapshot).
 *
 * This check fails a social claim (an outbound note in a README, launch or reachability doc, or a
 * rendered social surface) when it:
 *   - omits @paystage_xyz, its bio, or the last-post date and listing link;
 *   - describes the account as active or its ownership as verified;
 *   - is the landing page or /llms.txt and fails to render the handle and last-post date from
 *     SOCIALS rather than keeping a bare label.
 *
 *   node scripts/check-social-claims.mjs
 *
 * Exit 0 all social notes carry the account and evidence · 1 a note omits it or claims presence/verified ownership.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const FACTS = {
  handle: "@paystage_xyz",
  bio: "paystage | agent payments",
  lastPostDate: "2026-11-18",
  lastPostUrl: "mcp.so/servers/paystage-6d8a8f",
  ownership: "asserted by Dave, not API-verified",
};

const STATIC_FILES = [
  "README.md",
  "launch/promote-to-agents.md",
  "docs/x-account.md",
];

const RENDERED_FILES = {
  manifest: "apps/console/src/lib/agent-manifest.ts",
  page: "apps/console/src/app/page.tsx",
  llms: "apps/console/src/app/llms.txt/route.ts",
};

/** Files that carry an outbound/reachability note about X, resolved from the repo root. */
export function socialClaimFiles(root = ROOT) {
  const files = [...STATIC_FILES];
  const packages = join(root, "packages");
  if (existsSync(packages) && statSync(packages).isDirectory()) {
    for (const entry of readdirSync(packages, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory()) continue;
      const rel = join("packages", entry.name, "README.md");
      if (existsSync(join(root, rel))) files.push(rel);
    }
  }
  const launch = join(root, "launch");
  if (existsSync(launch) && statSync(launch).isDirectory()) {
    for (const entry of readdirSync(launch, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
      const rel = join("launch", entry.name);
      if (!files.includes(rel)) files.push(rel);
    }
  }
  return [...new Set(files)];
}

export function loadSocialFiles(root = ROOT) {
  const files = new Map();
  for (const rel of socialClaimFiles(root)) {
    files.set(rel, readFileSync(join(root, rel), "utf8"));
  }
  for (const rel of Object.values(RENDERED_FILES)) {
    files.set(rel, readFileSync(join(root, rel), "utf8"));
  }
  return files;
}

function claimsActivePresence(text) {
  const re = /\b(?:follow us|follow @paystage_xyz|active on x|posts regularly|posting regularly|we post (?:on|to) x|active presence)\b/gi;
  for (const match of text.matchAll(re)) {
    const before = text.slice(Math.max(0, match.index - 24), match.index).toLowerCase();
    if (!/(?:not|no|never|isn't|is not|without)\s+(?:an?\s+)?$/.test(before)) return match[0];
  }
  return null;
}

function claimsVerifiedOwnership(text) {
  const re = /\b(?:verified ownership|ownership (?:is |was )?(?:api[- ]?)?verified|handle (?:is |was )?(?:api[- ]?)?verified|(?:api|x|twitter)[- ]verified|x-verified|verified by (?:x|twitter|api))\b/gi;
  for (const match of text.matchAll(re)) {
    const before = text.slice(Math.max(0, match.index - 24), match.index).toLowerCase();
    if (!/(?:not|never|no|without|un)\s*$/.test(before)) return match[0];
  }
  return null;
}

/** Check the loaded tree. Pure over the map so the fixture test can break one note at a time. */
export function evaluateSocialClaims(files) {
  const problems = [];
  let checked = 0;

  for (const [file, source] of files) {
    if (!/paystage_xyz/i.test(source)) continue;
    checked += 1;
    const text = source.replace(/\s+/g, " ");
    if (!text.includes(FACTS.handle)) problems.push(`${file}: names X without the account ${FACTS.handle}`);
    if (!text.includes(FACTS.bio)) problems.push(`${file}: omits the bio "${FACTS.bio}"`);
    if (!text.includes(FACTS.lastPostDate)) problems.push(`${file}: omits the last-post date ${FACTS.lastPostDate}`);
    if (!text.includes(FACTS.lastPostUrl)) problems.push(`${file}: omits the last post link ${FACTS.lastPostUrl}`);
    if (!text.toLowerCase().includes(FACTS.ownership.toLowerCase())) {
      problems.push(`${file}: omits the ownership caveat "${FACTS.ownership}"`);
    }
    const active = claimsActivePresence(text);
    if (active) problems.push(`${file}: claims an active presence ("${active}")`);
    const verified = claimsVerifiedOwnership(text);
    if (verified) problems.push(`${file}: claims verified ownership ("${verified}")`);
  }

  const manifest = files.get(RENDERED_FILES.manifest);
  if (typeof manifest !== "string") {
    problems.push(`${RENDERED_FILES.manifest}: missing`);
  } else {
    for (const [label, needle] of [
      ["handle", FACTS.handle],
      ["bio", FACTS.bio],
      ["last-post date", FACTS.lastPostDate],
      ["last-post link", FACTS.lastPostUrl],
      ["ownership caveat", FACTS.ownership],
    ]) {
      if (!manifest.includes(needle)) problems.push(`${RENDERED_FILES.manifest}: missing ${label} (${needle})`);
    }
    if (!/active:\s*false/.test(manifest)) {
      problems.push(`${RENDERED_FILES.manifest}: X_ACCOUNT must state active: false`);
    }
  }

  for (const [key, label] of [
    ["page", "the landing page"],
    ["llms", "/llms.txt"],
  ]) {
    const file = RENDERED_FILES[key];
    const source = files.get(file);
    if (typeof source !== "string") {
      problems.push(`${file}: missing`);
      continue;
    }
    for (const [what, needle] of [
      ["the account handle", "social.handle"],
      ["the last-post date", "social.lastPost.date"],
      ["the last-post link", "social.lastPost.url"],
      ["the bio", "social.bio"],
    ]) {
      if (!source.includes(needle)) problems.push(`${file}: ${label} does not render ${what} (${needle})`);
    }
  }

  return { problems, checked };
}

export function main() {
  if (!existsSync(join(ROOT, "README.md"))) {
    console.error(`check-social-claims: cannot read ${ROOT}`);
    process.exit(2);
  }
  let files;
  try {
    files = loadSocialFiles(ROOT);
  } catch (error) {
    console.error(`check-social-claims: cannot read social notes — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
  const { problems, checked } = evaluateSocialClaims(files);
  if (problems.length > 0) {
    console.error("check-social-claims: FAIL");
    for (const problem of problems.slice(0, 60)) console.error(`  - ${problem}`);
    if (problems.length > 60) console.error(`  … and ${problems.length - 60} more`);
    process.exit(1);
  }
  console.log(`check-social-claims: ok — ${checked} social note(s) name ${FACTS.handle}, its bio and ${FACTS.lastPostDate} last post`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
