#!/usr/bin/env node
/**
 * #1829 — recompute the grouped protocol asks vs named supply artifact from dated snapshots.
 *
 *   node scripts/gen-demand-supply.mjs          # write docs/state/demand-supply.json and the console mirror
 *   node scripts/gen-demand-supply.mjs --check  # exit 1 if the artifact/mirror is stale, malformed, or dated >7 days apart
 *
 * Inputs:
 *   docs/state/x402-issues-<date>.json           open x402 issues (100 newest, gh issue list shape)
 *   docs/state/market-snapshots/<date>-<hash>.json.gz  observatory provider capture
 *
 * The classification rule is the one from #1228 / ops bin/demand-supply-gap.mjs; it is copied into the artifact so the
 * page can print it beside the table. Name matching undercounts sellers, so the caveat travels with the artifact and
 * the page. The check refuses to publish when the issue snapshot date and the capture date differ by more than 7 days.
 *
 * Exit 0 written / in sync · 1 stale, invalid, or dated >7 days apart · 2 missing/unreadable input.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const STATE_DIR = join(ROOT, "docs/state");
const SNAPSHOT_DIR = join(STATE_DIR, "market-snapshots");
const DEFAULT_OUT = join(STATE_DIR, "demand-supply.json");
const DEFAULT_MIRROR = join(ROOT, "apps/console/src/lib/demand-supply.generated.json");
const REPO = "x402-foundation/x402";

export const MAX_DAY_GAP = 7;
const DAY_MS = 86_400_000;

/**
 * Ordered category rules, identical to ops bin/demand-supply-gap.mjs. `asks` matches issue titles; `sellers` matches
 * `host + " " + name`. Categories overlap: they are signals, not a partition.
 */
export const CATEGORIES = [
  {
    name: "payment-on-delivery",
    description: "payment released on proof/verification of delivery: escrow, bond, auth-capture, delivery receipts, payout manifests",
    asks: /escrow|bond|auth[- ]?capture|delivery|proof condition|payout.manifest|payout.address|outside.verdict|verifiable measurement|enforced audit|batch[- ]?settlement|conditioned on|release.*(payment|funds)|proof of delivery|independent verif|verif.*delivery/i,
    sellers: /escrow|\.bond\b|on-chain bond|bond extension/i,
  },
  {
    name: "discovery",
    description: "discovery and marketplace semantics: Bazaar, listings, directories, callable examples",
    asks: /discover|marketplace|bazaar|directory|index|catalog|\blist(ing)?\b|output\.example|dynamic route|reuse terms/i,
    sellers: /discover|directory|marketplace|bazaar|index|catalog|search|listing/i,
  },
  {
    name: "proofs-receipts-audit",
    description: "proofs, receipts, attestations, audit and verification",
    asks: /receipt|proof|audit|attest|verif|manifest|measurement|notari|witness/i,
    sellers: /proof|receipt|audit|attest|notari|witness|verif/i,
  },
  {
    name: "policy-spend",
    description: "client policy and spend controls: budgets, limits, refusal, idempotency",
    asks: /spend|policy|guard|budget|limit|refusal|idempotency|reject.*payto|refuse|control/i,
    sellers: /policy|guard|spend|budget|limit|control|firewall|protect|compliance/i,
  },
  {
    name: "trust-reputation-identity",
    description: "trust, reputation, identity and who-is-paid proofs",
    asks: /trust|reputation|identity|kyc|kyb|credential|payout.address|who is paid/i,
    sellers: /trust|reputation|identity|reput|kyc|kyb|credential|score/i,
  },
  {
    name: "negotiation",
    description: "machine-negotiated price or quote before settlement",
    asks: /negotiat|unit price|bid|auction/i,
    sellers: /negotiat|quote|quotation|bid|auction/i,
  },
  {
    name: "dispute",
    description: "dispute and arbitration",
    asks: /dispute|arbitrat/i,
    sellers: /dispute|arbitrat/i,
  },
];

export const CAVEATS = [
  "Name match undercounts sellers: a provider can sell escrow or payment-on-delivery without the word in its hostname or display name. The ask counts are keyword matches on issue titles too; the seller counts are directional, not a census of capability.",
  "An ask is a feature/proposal issue, not revenue: a spec issue is evidence of a protocol gap, not proof an agent would pay. The demand side of this market is still unmeasured.",
];

const RULE = {
  issuePopulation:
    "Open issues among the 100 newest returned for x402-foundation/x402 whose title starts with [Feature], [Extension proposal], [RFC], Proposal:, or a spec prefix; [Bug] issues, bug-labelled issues and SDK-drift notices are excluded.",
  issueClassification:
    "Each feature/proposal issue is matched on its title against every category's ask keywords; an issue may count in more than one category (the categories are overlapping signals, not a partition).",
  sellerPopulation:
    "Every provider row in the newest committed observatory capture, matched on hostname plus display name against each category's seller keywords; categories can overlap.",
  ratio:
    "asks divided by sellers for the same category. Sellers are only providers whose hostname or display name says the word; when sellers is 0 the ratio is null and the page prints 'no named seller', not zero or infinity.",
};

const FLAG = (argv, name, dflt = null) => {
  const i = argv.indexOf(`--${name}`);
  return i > -1 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};

export function isFeatureProposalIssue(issue) {
  const title = String(issue?.title ?? "").trim().toLowerCase();
  const labels = Array.isArray(issue?.labels)
    ? issue.labels.map((l) => (typeof l === "string" ? l : l?.name ?? "")).map((l) => String(l).toLowerCase())
    : [];
  if (!title) return false;
  if (labels.includes("bug") || title.startsWith("[bug]")) return false;
  if (title.includes("sdk drift")) return false;
  return (
    title.startsWith("[feature]") ||
    title.startsWith("proposal:") ||
    title.startsWith("[extension proposal]") ||
    title.startsWith("[rfc]") ||
    title.startsWith("[spec") ||
    title.startsWith("spec:") ||
    title.startsWith("spec ") ||
    title.startsWith("spec(")
  );
}

export function classifyIssue(issue) {
  const title = String(issue?.title ?? "");
  return CATEGORIES.filter((c) => c.asks.test(title)).map((c) => c.name);
}

export function classifyProvider(row) {
  const text = `${String(row?.host ?? "")} ${String(row?.name ?? "")}`;
  return CATEGORIES.filter((c) => c.sellers.test(text)).map((c) => c.name);
}

export function newestIssues(dir = STATE_DIR) {
  const files = readdirSync(dir)
    .filter((f) => /^x402-issues-\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .sort();
  if (files.length === 0) throw new Error(`no x402-issues-<date>.json snapshot in ${dir}`);
  const file = files[files.length - 1];
  return { file, path: join(dir, file), date: file.slice("x402-issues-".length, "x402-issues-".length + 10) };
}

export function newestSnapshot(dir = SNAPSHOT_DIR) {
  const files = readdirSync(dir)
    .filter((f) => /^\d{4}-\d{2}-\d{2}-[0-9a-f]+\.json\.gz$/.test(f))
    .sort();
  if (files.length === 0) throw new Error(`no market snapshot found in ${dir}`);
  const file = files[files.length - 1];
  return { file, path: join(dir, file), date: file.slice(0, 10) };
}

export function loadSnapshot(path) {
  const raw = path.endsWith(".gz") ? gunzipSync(readFileSync(path)).toString("utf8") : readFileSync(path, "utf8");
  const rows = JSON.parse(raw);
  if (!Array.isArray(rows)) throw new Error(`${path} is not a provider array`);
  return rows;
}

export function loadIssues(path) {
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(parsed)) throw new Error(`${path} is not an array of issues`);
  return parsed;
}

function cleanTitle(title) {
  return String(title ?? "").replace(/`/g, "").replace(/\s+/g, " ").trim();
}

function rel(path) {
  const r = relative(ROOT, path);
  return r.startsWith("..") ? path : r;
}

export function buildDemandSupply({ issues, providers, asOf, issueSource, capture, snapshotDate }) {
  const featureProposal = issues.filter(isFeatureProposalIssue);
  if (featureProposal.length === 0) throw new Error("no open feature/proposal issues matched the title rule");
  if (!Array.isArray(providers) || providers.length === 0) throw new Error("the capture has no provider rows");

  const askMatches = new Map();
  for (const issue of featureProposal) {
    for (const name of classifyIssue(issue)) {
      const list = askMatches.get(name) ?? [];
      list.push(issue);
      askMatches.set(name, list);
    }
  }

  const sellerMatches = new Map();
  for (const row of providers) {
    for (const name of classifyProvider(row)) {
      const list = sellerMatches.get(name) ?? [];
      list.push(row);
      sellerMatches.set(name, list);
    }
  }

  const categories = CATEGORIES.map((category) => {
    const askList = askMatches.get(category.name) ?? [];
    const sellerList = sellerMatches.get(category.name) ?? [];
    const sellers = sellerList.length;
    return {
      name: category.name,
      asks: askList.length,
      sellers,
      ratio: sellers > 0 ? Number((askList.length / sellers).toFixed(2)) : null,
      description: category.description,
      examples: askList
        .slice()
        .sort((a, b) => Number(b.number) - Number(a.number))
        .slice(0, 4)
        .map((i) => `#${i.number} ${cleanTitle(i.title)}`),
      sellerExamples: sellerList
        .map((r) => String(r.host ?? ""))
        .filter(Boolean)
        .sort()
        .slice(0, 5),
    };
  });

  const matchedIssues = new Set([...askMatches.values()].flat().map((i) => i.number)).size;
  const matchedProviders = new Set([...sellerMatches.values()].flat().map((r) => r.host)).size;

  return {
    asOf,
    issueSource: {
      ...issueSource,
      issueDate: asOf,
      featureProposalIssues: featureProposal.length,
    },
    capture: {
      ...capture,
      captureDate: snapshotDate,
      providers: providers.length,
    },
    rule: RULE,
    populations: {
      issuesSampled: issues.length,
      featureProposalIssues: featureProposal.length,
      issuesInAtLeastOneCategory: matchedIssues,
      providersInCapture: providers.length,
      providersInAtLeastOneCategory: matchedProviders,
    },
    caveats: CAVEATS,
    categories,
  };
}

function parseDate(value) {
  if (typeof value !== "string") return null;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
  if (!m) return null;
  const ts = Date.parse(`${m[1]}T00:00:00Z`);
  return Number.isFinite(ts) ? ts : null;
}

/** Structural + date-gap checks on an artifact. Empty means publishable. */
export function demandSupplyProblems(artifact) {
  const problems = [];
  if (!artifact || typeof artifact !== "object" || Array.isArray(artifact)) return ["artifact is not a JSON object"];

  const issueTs = parseDate(artifact.asOf);
  const declaredIssueTs = parseDate(artifact.issueSource?.issueDate);
  const captureTs = parseDate(artifact.capture?.captureDate);
  if (issueTs === null) problems.push("issue snapshot date (asOf) is missing or unparseable");
  if (declaredIssueTs === null) problems.push("issueSource.issueDate is missing or unparseable");
  if (captureTs === null) problems.push("capture.captureDate is missing or unparseable");
  if (issueTs !== null && declaredIssueTs !== null && issueTs !== declaredIssueTs) {
    problems.push(`asOf ${artifact.asOf} and issueSource.issueDate ${artifact.issueSource.issueDate} disagree`);
  }
  const issueFileDate = /(\d{4}-\d{2}-\d{2})\.json$/.exec(String(artifact.issueSource?.file ?? ""))?.[1] ?? null;
  if (issueFileDate === null) problems.push("issueSource.file does not name a dated snapshot");
  else if (declaredIssueTs !== null && issueFileDate !== artifact.issueSource.issueDate) {
    problems.push(`issueSource.file date ${issueFileDate} does not match issueSource.issueDate ${artifact.issueSource.issueDate}`);
  }
  const captureFileDate = /(\d{4}-\d{2}-\d{2})-/.exec(String(artifact.capture?.file ?? ""))?.[1] ?? null;
  if (captureFileDate === null) problems.push("capture.file does not name a dated capture");
  else if (captureTs !== null && captureFileDate !== artifact.capture.captureDate) {
    problems.push(`capture.file date ${captureFileDate} does not match capture.captureDate ${artifact.capture.captureDate}`);
  }
  if (issueTs !== null && captureTs !== null) {
    const gap = Math.abs(issueTs - captureTs) / DAY_MS;
    if (gap > MAX_DAY_GAP) {
      problems.push(
        `issue file ${artifact.issueSource?.file ?? "(unknown)"} and capture ${artifact.capture?.file ?? "(unknown)"} are ` +
          `${gap} days apart (limit ${MAX_DAY_GAP}) — refusing to publish`,
      );
    }
  }

  if (!Number.isInteger(artifact.issueSource?.featureProposalIssues) || artifact.issueSource.featureProposalIssues <= 0) {
    problems.push("issueSource.featureProposalIssues must be a positive integer");
  }
  if (!Number.isInteger(artifact.capture?.providers) || artifact.capture.providers <= 0) {
    problems.push("capture.providers must be a positive integer");
  }

  for (const key of ["issuePopulation", "issueClassification", "sellerPopulation", "ratio"]) {
    if (typeof artifact.rule?.[key] !== "string" || artifact.rule[key].trim() === "") {
      problems.push(`classification rule field rule.${key} is missing`);
    }
  }

  const caveatText = (Array.isArray(artifact.caveats) ? artifact.caveats.join(" ") : String(artifact.caveats ?? "")).toLowerCase();
  if (!caveatText.includes("name match undercounts")) {
    problems.push('the "name match undercounts" caveat is missing from the artifact');
  }

  if (!Array.isArray(artifact.categories) || artifact.categories.length === 0) {
    problems.push("categories must be a non-empty array");
  } else {
    const seen = new Set();
    artifact.categories.forEach((category, index) => {
      const label = category && typeof category.name === "string" && category.name.trim() ? category.name : `category[${index}]`;
      if (!category || typeof category !== "object" || Array.isArray(category)) {
        problems.push(`${label}: category is not an object`);
        return;
      }
      if (typeof category.name !== "string" || category.name.trim() === "") problems.push(`${label}: missing category name`);
      else if (seen.has(category.name)) problems.push(`${label}: duplicate category name`);
      else seen.add(category.name);
      if (!Number.isInteger(category.asks) || category.asks < 0) {
        problems.push(`${label}: published without an asks count (got ${JSON.stringify(category.asks)})`);
      }
      if (!Number.isInteger(category.sellers) || category.sellers < 0) {
        problems.push(`${label}: published without a named-seller count (got ${JSON.stringify(category.sellers)})`);
      }
      if (Number.isInteger(category.sellers) && Number.isInteger(category.asks)) {
        if (category.sellers === 0) {
          if (category.ratio !== null) problems.push(`${label}: sellers is 0 so ratio must be null, not ${JSON.stringify(category.ratio)}`);
        } else {
          const expected = Number((category.asks / category.sellers).toFixed(2));
          if (typeof category.ratio !== "number" || Math.abs(category.ratio - expected) > 0.005) {
            problems.push(`${label}: ratio ${JSON.stringify(category.ratio)} does not match asks/sellers (${expected})`);
          }
        }
      }
    });
  }
  return problems;
}

function buildFromFiles({ issuesPath, capturePath }) {
  const issues = loadIssues(issuesPath);
  const providers = loadSnapshot(capturePath);
  const asOf = /(\d{4}-\d{2}-\d{2})\.json$/.exec(issuesPath)?.[1] ?? null;
  const snapshotDate = /(\d{4}-\d{2}-\d{2})-/.exec(capturePath)?.[1] ?? null;
  if (!asOf) throw new Error(`issue file ${issuesPath} does not carry a YYYY-MM-DD date`);
  if (!snapshotDate) throw new Error(`capture ${capturePath} does not carry a YYYY-MM-DD date`);
  const artifact = buildDemandSupply({
    issues,
    providers,
    asOf,
    issueSource: {
      repo: REPO,
      kind: "open feature/proposal issues among the 100 newest open issues",
      url: `https://github.com/${REPO}/issues?q=is%3Aissue+is%3Aopen`,
      file: rel(issuesPath),
      fetchedWith: "committed JSON (gh issue list shape)",
    },
    capture: {
      file: rel(capturePath),
      population: "provider rows in the newest committed observatory capture (hostname + display name)",
    },
    snapshotDate,
  });
  return { artifact, issuesPath, capturePath };
}

function readJsonOrNull(path) {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(`usage: gen-demand-supply.mjs [--check] [--issues <path>] [--capture <path>] [--out <path>] [--mirror <path>]

Recomputes the grouped x402 asks-vs-named-supply artifact from the newest docs/state/x402-issues-*.json
snapshot and docs/state/market-snapshots/*.json.gz capture. --check exits 1 when the committed artifact or
console mirror is stale or when the issue snapshot and capture are more than ${MAX_DAY_GAP} days apart.`);
    process.exit(0);
  }
  const check = argv.includes("--check");
  const issuesPath = resolve(FLAG(argv, "issues", null) ?? newestIssues().path);
  const capturePath = resolve(FLAG(argv, "capture", null) ?? newestSnapshot().path);
  const outPath = resolve(FLAG(argv, "out", DEFAULT_OUT));
  const mirrorPath = resolve(FLAG(argv, "mirror", DEFAULT_MIRROR));

  let built;
  try {
    built = buildFromFiles({ issuesPath, capturePath });
  } catch (error) {
    console.error(`gen-demand-supply: ${String(error?.message ?? error)}`);
    process.exit(2);
  }
  const { artifact } = built;
  const problems = demandSupplyProblems(artifact);

  if (check) {
    const committed = readJsonOrNull(outPath);
    const mirror = readJsonOrNull(mirrorPath);
    if (!committed) problems.push(`missing or unreadable committed artifact ${rel(outPath)}`);
    else if (JSON.stringify(committed) !== JSON.stringify(artifact)) {
      problems.push(`committed artifact ${rel(outPath)} is stale — run node scripts/gen-demand-supply.mjs`);
    }
    if (!mirror) problems.push(`missing or unreadable console mirror ${rel(mirrorPath)}`);
    else if (JSON.stringify(mirror) !== JSON.stringify(artifact)) {
      problems.push(`console mirror ${rel(mirrorPath)} is stale — run node scripts/gen-demand-supply.mjs`);
    }
    if (problems.length > 0) {
      console.error(`gen-demand-supply: REFUSING to publish (${problems.length} problem(s))`);
      for (const p of problems) console.error(`  · ${p}`);
      process.exit(1);
    }
    const top = artifact.categories
      .filter((c) => c.asks > 0 || c.sellers > 0)
      .map((c) => `${c.name} ${c.asks}/${c.sellers}${c.ratio === null ? "" : `=${c.ratio}`}`)
      .join(" · ");
    console.log(
      `gen-demand-supply: in sync · issues ${artifact.asOf} (${artifact.issueSource.featureProposalIssues}/${artifact.populations.issuesSampled}) · ` +
        `capture ${artifact.capture.captureDate} (${artifact.capture.providers} providers) · ${top}`,
    );
    process.exit(0);
  }

  if (problems.length > 0) {
    console.error(`gen-demand-supply: REFUSING to write (${problems.length} problem(s))`);
    for (const p of problems) console.error(`  · ${p}`);
    process.exit(1);
  }
  mkdirSync(dirname(outPath), { recursive: true });
  mkdirSync(dirname(mirrorPath), { recursive: true });
  const serialised = `${JSON.stringify(artifact, null, 2)}\n`;
  writeFileSync(outPath, serialised);
  writeFileSync(mirrorPath, serialised);
  console.log(
    `gen-demand-supply: wrote ${rel(outPath)} and ${rel(mirrorPath)} · asOf ${artifact.asOf} · capture ${artifact.capture.captureDate} · ` +
      `${artifact.issueSource.featureProposalIssues} feature/proposal issues · ${artifact.capture.providers} providers`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`gen-demand-supply: ${String(error?.stack ?? error)}`);
    process.exit(2);
  }
}
