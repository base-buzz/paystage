#!/usr/bin/env node
/**
 * A key in a commit is the one mistake this project cannot take back (#134).
 *
 * It survives a revert: the blob stays in history and in every clone, and `git push --force` does not recall what other
 * people already fetched. So this blocks the commit rather than reporting it afterwards.
 *
 *   node scripts/check-staged-secrets.mjs          # scans the staged diff
 *   node scripts/check-staged-secrets.mjs --all    # scans the staged diff plus untracked text files
 *
 * Exit 0 nothing that looks like a credential · 1 something does · 2 cannot read the index.
 *
 * Allowlisted on purpose: the values we publish (the Supabase publishable key, the receipt-signing JWK in tests, the
 * faucet address) and the well-known public test keys that are documented as fixtures. A guard that fires on our own
 * public material is a guard people learn to bypass.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

const sha256 = (s) => createHash("sha256").update(s).digest("hex");

/**
 * Short digest (first 16 hex of SHA-256) used to match a candidate private key against the known-test-key
 * allowlist. Deliberately not a full 64-hex digest: the file must contain no 64-hex string at all, because
 * GitHub push protection flags bare 64-hex values as secret material.
 */
export function keyDigest(key) {
  return sha256(key.toLowerCase()).slice(0, 16);
}

const args = process.argv.slice(2);
const scanAll = args.includes("--all");

/** Values we ship deliberately. Keep this list short and each entry explained. */
const ALLOWLIST = [
  // Supabase publishable/anon key: designed to be public, enforced by row-level security.
  /^sb_publishable_/,
  /^eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9\.eyJpc3MiOiJzdXBhYmFzZSI/, // the anon JWT shape we publish
];

/**
 * Well-known public test keys, stored as 16-hex SHA-256 prefixes so this file carries neither a private key
 * nor any 64-hex string (GitHub push protection flags both).
 *
 * These are the anvil/hardhat development accounts #0..#9 — documented fixtures, never funded on mainnet. The
 * guard allowlists them by digest prefix only; an unknown 64-hex literal next to `privateKeyToAccount` is still
 * refused (audit MEDIUM-1, 2026-12-29). Do not replace these prefixes with the keys themselves: GitHub push
 * protection refuses the literal key string at the remote.
 */
export const KNOWN_TEST_KEYS = new Set([
  "095101cf732c298a",
  "59feecfa04eb096b",
  "5de22089c247b9b2",
  "60a09e4357868c1e",
  "b69d88ff1ad5834a",
  "b6b9ee08c38f62da",
  "bb4978fbe7638de8",
  "be394de37f9d6cf6",
  "dd0102d1cd0c6ac7",
  "f02322197a196ceb",
]);

/** A line is allowed only when every 64-hex token on it is an explicitly known test key (matched by digest prefix). */
function allowKnownTestKeys(line) {
  const hexes = line.match(/\b(?:0x)?[a-f0-9]{64}\b/gi) ?? [];
  return hexes.length > 0 && hexes.every((hex) => KNOWN_TEST_KEYS.has(keyDigest(hex)));
}

const PATTERNS = [
  { name: "Supabase secret key", re: /\bsb_secret_[A-Za-z0-9_-]{10,}/ },
  { name: "Supabase access token", re: /\bsbp_[a-f0-9]{20,}/ },
  { name: "GitHub token", re: /\bgh[pousr]_[A-Za-z0-9]{20,}/ },
  { name: "npm token", re: /\bnpm_[A-Za-z0-9]{30,}/ },
  { name: "OpenAI-style key", re: /\bsk-[A-Za-z0-9_-]{20,}/ },
  { name: "private key block", re: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/ },
  { name: "JWT", re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { name: "Stripe live key", re: /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}/ },
  { name: "Cloudflare token", re: /\bcf-[A-Za-z0-9_-]{30,}/ },
  // The audit's MEDIUM-1 shape: a key passed straight into viem's privateKeyToAccount. The word "privateKey" is
  // camelCase, so a snake_case-only rule can miss it; this has its own name and its own error.
  {
    name: "64-hex literal passed to privateKeyToAccount",
    re: /\bprivateKeyToAccount\s*\([^\n]{0,40}\b(?:0x)?[a-f0-9]{64}\b/i,
    allow: allowKnownTestKeys,
  },
  // A 64-hex literal is only suspicious next to a word that names it. The (0x)? is deliberate: a bare 64-hex
  // check missed every 0x-prefixed key because "0x" and the hex share a word boundary.
  {
    name: "64-hex literal near key material",
    re: /\b(?:private[_-]?key|secret|mnemonic)[^\n]{0,40}\b(?:0x)?[a-f0-9]{64}\b/i,
    allow: allowKnownTestKeys,
  },
  { name: "32-byte base64 blob near key material", re: /\b(?:private[^_\n]{0,10}key|secret)[^\n]{0,40}\b[A-Za-z0-9+/]{43}=\b/i },
];

function main() {
  let diff;
  try {
    diff = execFileSync("git", ["diff", "--cached", "-U0", "--no-color"], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  } catch (error) {
    console.error(`secrets: cannot read the staged diff (${error.message})`);
    process.exit(2);
  }

  /**
   * Paths that must never enter a public commit, whatever is inside them.
   *
   * The pattern scan below catches a *value*; these catch a *place*. 2026-11-25: `.research-ledger/` was tracked for a
   * week and one of its evidence objects was a 437 KB snapshot of the internal backlog — no secret-shaped string in it,
   * so a value scan would never have fired. A `.gitignore` does not stop `git add -f`, and it does not stop a tool that
   * writes the directory afresh; this does.
   */
  const FORBIDDEN_PATHS = [
    { re: /^\.research-ledger\//, why: "the research ledger is private evidence, including snapshots of the backlog" },
    { re: /^\.env(?:\.|$)/, why: "an environment file holds credentials" },
    { re: /^\.dev\.vars/, why: "a Wrangler dev-vars file holds credentials" },
    { re: /\.(?:p12|pem|mobileprovision)$/i, why: "a certificate or provisioning profile is an identity document" },
  ];

  let forbidden = [];
  try {
    forbidden = execFileSync("git", ["diff", "--cached", "--name-only", "--diff-filter=ACMR"], { encoding: "utf8" })
      .split("\n")
      .filter(Boolean)
      .flatMap((file) => {
        const hit = FORBIDDEN_PATHS.find((p) => p.re.test(file));
        return hit ? [{ file, why: hit.why }] : [];
      });
  } catch {
    /* no index: the diff read above already failed with a clearer message */
  }

  if (forbidden.length > 0) {
    console.error(`secrets: ${forbidden.length} staged path(s) must not be in a public repo`);
    for (const f of forbidden) console.error(`  ${f.file} — ${f.why}`);
    console.error("  unstage it: git rm -r --cached <path>. History is not rewritten by this check; see #441.");
    process.exit(1);
  }

  if (scanAll) {
    try {
      const untracked = execFileSync("git", ["ls-files", "--others", "--exclude-standard"], { encoding: "utf8" })
        .split("\n")
        .filter((f) => f && !/\.(png|jpg|jpeg|webp|gif|ico|woff2?|pdf|zip|gz)$/i.test(f));
      for (const file of untracked) {
        try {
          diff += `\n+++ ${file}\n` + execFileSync("cat", [file], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
        } catch {
          /* binary or unreadable: skip */
        }
      }
    } catch {
      /* not a repository with untracked files: fine */
    }
  }

  /** Only added lines matter: a secret removed in this commit is already in history, and blocking now cannot help. */
  const additions = diff
    .split("\n")
    .filter((line) => line.startsWith("+") && !line.startsWith("+++"))
    .map((line) => line.slice(1));

  const findings = scanLines(additions);

  if (findings.length === 0) {
    console.log(`secrets: ${additions.length} added line(s) scanned, nothing that looks like a credential`);
    process.exit(0);
  }
  console.error("secrets: this commit appears to contain credentials — refusing it:");
  for (const f of [...new Set(findings)]) console.error(`  ${f}`);
  console.error("  A key in a commit survives a revert: it stays in history and in every clone.");
  console.error("  Remove it from the staged change, rotate the key if it was real, and commit again.");
  process.exit(1);

}

// Run the CLI only when invoked directly, so the test can import the module.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}

/**
 * The scan core, exported for tests. `lines` are added lines (already stripped of the diff's leading `+`).
 */
export function scanLines(lines) {
  const findings = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    if (ALLOWLIST.some((re) => re.test(trimmed))) continue;
    for (const { name, re, allow } of PATTERNS) {
      const match = re.exec(line);
      if (match === null) continue;
      if (allow?.(line)) continue;
      findings.push(`${name}: ${match[0].slice(0, 8)}…`);
      break;
    }
  }
  return findings;
}

