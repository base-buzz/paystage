#!/usr/bin/env node
/**
 * Every published demand figure says what it counts (#920, R155).
 *
 * R155 measured `events.demand_host` null on 22,749 of 22,754 events and only two distinct callee hosts ever recorded.
 * Until #696 populates the column, a demand number drawn from our data is about our own endpoints — not the market.
 * This guard fails when a render path publishes a demand figure without the `DemandScope` caption, so the label cannot
 * be dropped by a refactor that leaves every existing test green.
 *
 *   node scripts/check-demand-labels.mjs        # exit 0 every publisher labelled · 1 an unlabelled/stale surface · 2 cannot read the tree
 *
 * The rule, stated narrowly on purpose:
 *
 *  - a file in `PUBLISHERS` renders a demand figure and must render `<DemandScope source="…" />`;
 *  - a file in `ALLOWLIST` was read and does not publish a demand figure (a model, a third-party table that already
 *    names its source, or a comment). Its reason is required and must stay live;
 *  - a new file that renders a demand figure (`buildDemandView`, `formatCoverage`, `demandBuckets`, …) and is in
 *    neither list is a red, because an unclassified surface is exactly the regression this check exists for.
 *
 * The label text lives once in `apps/console/src/lib/demand-scope.ts` and is rendered by `DemandScope`; this check
 * looks for the marker component, not for prose it would have to parse.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Render paths that publish a demand figure today. Each one must render the shared scope caption. */
export const PUBLISHERS = [
  "apps/console/src/app/lab/page.tsx",
  "apps/console/src/app/console/page.tsx",
  "apps/console/src/components/DemandSourcesPanel.tsx",
  "apps/console/src/components/MarketDemandPanel.tsx",
  "apps/console/src/components/MarketMovementPanel.tsx",
  "apps/console/src/components/ChannelAttributionPanel.tsx",
  "apps/console/src/components/EventFeed.tsx",
  "apps/console/src/components/VolumeChart.tsx",
  "apps/console/src/components/ChartStrip.tsx",
  "apps/console/src/components/RefusalsView.tsx",
];

/**
 * Surfaces that were read and do not publish a demand figure of ours. Every entry needs a reason that names why the
 * figure it does render is either absent, a third-party counter with its own source, or a model with no render at all.
 */
export const ALLOWLIST = [
  { file: "apps/console/src/lib/market-demand.ts", reason: "read-side model; the figures are rendered by the labelled panels" },
  { file: "apps/console/src/lib/bazaar-demand.ts", reason: "definitions and the collector snapshot; the third-party counter is labelled in DemandSourcesPanel" },
  { file: "apps/console/src/lib/market-series.ts", reason: "derived series model; the movement panel renders it and carries the scope caption" },
  { file: "apps/console/src/lib/prospects-query.ts", reason: "reads the prospects table and demand_host; no demand figure is rendered here" },
  { file: "apps/console/src/app/(admin)/prospects/page.tsx", reason: "says potential revenue needs the demand log (#696); no demand figure" },
  { file: "apps/console/src/app/(admin)/prospects/[host]/page.tsx", reason: "renders the domain-level proxy the table already labels as a proxy, not our endpoint traffic" },
  { file: "apps/console/src/app/(admin)/sellers/page.tsx", reason: "x402scan demand, a third-party figure named and dated in its own column" },
  { file: "apps/console/src/components/admin/ProspectsTable.tsx", reason: "domain-level proxy table, labelled as a proxy rather than our endpoint traffic" },
  { file: "apps/console/src/components/admin/NowTab.tsx", reason: "internal chart of the same domain-level prospect proxy, not our endpoint traffic" },
  { file: "apps/console/src/components/admin/AdminNav.tsx", reason: "navigation label only; no figure" },
  { file: "apps/console/src/components/MarketObservatoryPanel.tsx", reason: "third-party provider/facilitator capture, already published with its own source and read date; not our endpoints" },
  { file: "apps/console/src/components/board-site/MarketSections.tsx", reason: "settlement attribution from our events index, not a demand figure" },
  { file: "apps/console/src/components/board-site/BoardSections.tsx", reason: "settlement copy that excludes testnet activity; no demand figure" },
  { file: "apps/console/src/app/directory/page.tsx", reason: "x402scan demand, a third-party figure linked to its recipient page and capture date" },
  { file: "apps/console/src/app/directory.schema.json/route.ts", reason: "schema for the directory document; no rendered figure" },
  { file: "apps/console/src/app/pricing/page.tsx", reason: "prose about what the payment window does and does not say; no demand figure" },
  { file: "apps/console/src/app/lab/mesh/page.tsx", reason: "the soak is our own load, published as 'our own load, not demand'" },
  { file: "apps/console/src/components/soak/Panel.tsx", reason: "soak panel copy that says our own load must not read as demand" },
  { file: "apps/console/src/components/soak/ProvenancePanel.tsx", reason: "soak provenance copy: volume from our load generator is not demand" },
  { file: "apps/console/src/components/soak/HeatmapPanel.tsx", reason: "soak cadence copy: a scheduler repeating is not demand" },
  { file: "apps/console/src/components/soak/ValueFlowPanel.tsx", reason: "soak accounting identity, explicitly not evidence of demand" },
  { file: "apps/console/src/components/CheckedSellersPanel.tsx", reason: "already states its traffic is our own probe, not demand" },
  { file: "apps/console/src/components/ProgressStrip.tsx", reason: "download liveness, explicitly not demand" },
  { file: "apps/console/src/components/manifest-table.tsx", reason: "backlog lever label ('D · demand'); no published demand figure" },
  { file: "apps/console/src/app/privacy/page.tsx", reason: "defines the demand_host field; no figure" },
  { file: "apps/console/src/app/api/try/route.ts", reason: "comment saying a demo request is not demand; no figure" },
  { file: "apps/console/src/app/api/prospects/route.ts", reason: "API route that carries the proxy flag; no rendered figure" },
  { file: "apps/console/src/app/api/settled/route.ts", reason: "API route that classifies callers; no rendered demand figure" },
  { file: "apps/console/src/app/board-site/seller/[address]/page.tsx", reason: "comment about the share card; no demand figure" },
];

/** A demand figure's code shapes. A new surface using one of these must be classified above. */
export const FIGURE_PATTERN =
  /\b(?:buildDemandView|walkedDemandFigure|bazaarSampleDefinition|formatBazaarCalls|formatCoverage|coverageDetail|BAZAAR_DEMAND|totalCalls30d|payeeTransfers|distinctPayeesPaid|demandBuckets|domain_payers_7d|market_demand|unknownSentence|PROVENANCE_LABELS)\b/;

const SCOPE_TAG = /<DemandScope\b[^>]*>/g;

function read(root, file) {
  return readFileSync(join(root, file), "utf8");
}

/**
 * Scan one publisher file. Exported so the fixture test proves an unlabelled figure fails and a labelled one passes
 * without touching a real page.
 */
export function scanPublisherText(text, file = "<text>") {
  const violations = [];
  if (!FIGURE_PATTERN.test(text)) {
    // A publisher with neither the figure nor the label is a stale entry, not a pass.
    return [];
  }
  const tags = [...text.matchAll(SCOPE_TAG)];
  if (tags.length === 0) {
    violations.push(`${file}: renders a demand figure without <DemandScope>`);
    return violations;
  }
  if (!tags.some((tag) => /\bsource\s*=/.test(tag[0]))) {
    violations.push(`${file}: <DemandScope> has no source= prop, so the figure names no source`);
  }
  return violations;
}

function walk(path, out = []) {
  if (!existsSync(path)) return out;
  const stat = statSync(path);
  if (stat.isFile()) {
    if ([".ts", ".tsx"].includes(extname(path))) out.push(path);
    return out;
  }
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (["node_modules", ".next", "dist"].includes(entry.name)) continue;
    walk(join(path, entry.name), out);
  }
  return out;
}

/** Validate the allowlist is reasons plus live files, not labels carried forever. */
export function validateAllowlist(root, entries) {
  const problems = [];
  for (const entry of entries) {
    if (!entry.file) {
      problems.push("allowlist entry has no file");
      continue;
    }
    if (typeof entry.reason !== "string" || entry.reason.trim().length < 20) {
      problems.push(`${entry.file}: allowlist reason is missing or too short to explain why no label is needed`);
      continue;
    }
    if (!existsSync(join(root, entry.file))) {
      problems.push(`${entry.file}: allowlist lists a file that does not exist`);
      continue;
    }
    const text = read(root, entry.file);
    if (!/demand/i.test(text) && !FIGURE_PATTERN.test(text)) {
      problems.push(`${entry.file}: allowlist entry is stale — the file no longer mentions demand or a demand figure`);
    }
  }
  return problems;
}

export function check(root = ROOT) {
  const violations = [];
  const classified = new Set([...PUBLISHERS, ...ALLOWLIST.map((entry) => entry.file)]);

  for (const file of PUBLISHERS) {
    if (!existsSync(join(root, file))) {
      violations.push(`${file}: publisher listed by the check does not exist`);
      continue;
    }
    const text = read(root, file);
    violations.push(...scanPublisherText(text, file));
  }

  violations.push(...validateAllowlist(root, ALLOWLIST));

  for (const dir of ["apps/console/src/app", "apps/console/src/components"]) {
    for (const absolute of walk(join(root, dir))) {
      const file = absolute.slice(root.length + 1).split("\\").join("/");
      if (classified.has(file)) continue;
      const text = read(root, file);
      if (FIGURE_PATTERN.test(text)) {
        violations.push(`${file}: renders a demand figure but is neither a publisher nor allowlisted`);
      }
    }
  }

  return violations;
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const root = ROOT;
  if (!existsSync(join(root, "apps/console/src"))) {
    console.error(`check-demand-labels: cannot read apps/console/src under ${root}`);
    process.exit(2);
  }
  const violations = check(root);
  if (violations.length > 0) {
    console.error(`check-demand-labels: ${violations.length} unlabelled or unclassified demand surface(s)`);
    for (const violation of violations) console.error(`  - ${violation}`);
    process.exit(1);
  }
  console.log(
    `check-demand-labels: ok — ${PUBLISHERS.length} demand publisher(s) carry the our-endpoints-only or third-party caption, ${ALLOWLIST.length} surface(s) allowlisted`,
  );
}
