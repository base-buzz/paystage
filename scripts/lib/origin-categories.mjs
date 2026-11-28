/**
 * The origin-category arithmetic, in one place (#528).
 *
 * `/state-of-x402` publishes how the 1,239 x402 origins divide by what they sell. Those counts are not typed into
 * JSX: the free Nemotron classifier writes `ops/docs/state/origins-classified-<date>.json`, this module derives every
 * published figure from its rows, `scripts/gen-origin-categories.mjs` copies the result into the repo, and
 * `scripts/derive-census.mjs` re-derives and fails on a disagreement.
 *
 * The 80% drop condition is arithmetic, not a judgement: a distribution read off under four fifths of the universe is
 * not published, and the page says so plainly instead. `publishable` carries that decision.
 *
 * The category is a title-reading, not a verdict: it says what an origin appears to sell, not whether it is good,
 * safe, or a real business. The one category that matters for this row is `agent-spend-control` — the only one that
 * can express "this org sells or gates agent spend".
 */

export const PUBLISH_THRESHOLD = 0.8;

/**
 * Display labels live here, not in the generator, so the page and the check cannot disagree about what a slug means.
 * The order is the published order. `agent-spend-control` is first because it is the finding.
 */
export const ORIGIN_CATEGORIES = [
  {
    slug: "agent-spend-control",
    label: "Sells or gates agent spend",
    note: "spend limits, budgets, treasury, payment approval/control, agent wallets",
  },
  { slug: "crypto-defi-market", label: "Crypto, DeFi and market data", note: "prices, on-chain analytics, trading signals" },
  { slug: "search-web-retrieval", label: "Search, web and retrieval", note: "web/news/social search, scraping, extraction" },
  {
    slug: "business-risk-intel",
    label: "Business, risk and compliance intelligence",
    note: "company, legal, regulatory, government, sanctions, security, OSINT",
  },
  { slug: "ai-inference-tools", label: "AI inference and agent tools", note: "LLM, image, audio, compute" },
  { slug: "communications", label: "Communications", note: "email, SMS, voice, telephony" },
  {
    slug: "infrastructure-utility",
    label: "Infrastructure and utility data",
    note: "weather, geo, time, files, science, reference",
  },
  { slug: "commerce-consumer", label: "Commerce and consumer", note: "travel, food, shopping, jobs, gaming" },
  {
    slug: "platform-marketplace",
    label: "x402 platform and marketplace",
    note: "gateways, directories, seller infrastructure, SDKs",
  },
  { slug: "other-unclear", label: "Other or unclear", note: "none of the above, or too vague from the title" },
];

export const ORIGIN_SLUGS = ORIGIN_CATEGORIES.map((category) => category.slug);

function finiteInteger(value, name) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0) throw new Error(`${name} is not a non-negative integer`);
  return number;
}

/**
 * Every figure the page publishes, derived from the classifier rows.
 *
 * Throws on a malformed row rather than skipping it: a silently dropped origin is how a denominator stops matching
 * the universe it claims to describe.
 */
export function deriveOriginCensus(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.rows)) {
    throw new Error("origin classifier snapshot has no rows[] array");
  }
  const rows = snapshot.rows;
  if (rows.length === 0) throw new Error("origin classifier snapshot has no rows");

  const counts = Object.fromEntries(ORIGIN_SLUGS.map((slug) => [slug, 0]));
  let unclassified = 0;
  for (const row of rows) {
    if (typeof row?.url !== "string" || typeof row?.title !== "string") {
      throw new Error(`origin row is missing url/title: ${JSON.stringify(row).slice(0, 120)}`);
    }
    if (row.category === "unclassified") {
      unclassified += 1;
      continue;
    }
    if (!(row.category in counts)) {
      throw new Error(`origin row has a category outside the taxonomy: ${String(row.category)}`);
    }
    counts[row.category] += 1;
  }

  const denominator = rows.length;
  const classified = denominator - unclassified;
  const coverage = Number((classified / denominator).toFixed(6));
  const byCategory = ORIGIN_CATEGORIES.map((category) => ({
    slug: category.slug,
    label: category.label,
    note: category.note,
    count: counts[category.slug],
    share: Number((counts[category.slug] / denominator).toFixed(6)),
  }));

  return {
    date: snapshot.date ?? null,
    denominator,
    classified,
    unclassified,
    coverage,
    publishable: coverage >= PUBLISH_THRESHOLD,
    threshold: PUBLISH_THRESHOLD,
    model: snapshot.model ?? null,
    batchSize: finiteInteger(snapshot.method?.batchSize, "method.batchSize"),
    byCategory,
  };
}
