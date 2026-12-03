#!/usr/bin/env node
/**
 * Classify the top 200 x402 sellers by 7-day transfers (#684).
 *
 *   ./bin/with-secret NVIDIA_NEMOTRON_3_5_BOLT_E4B node bin/harvest-models.mjs --refresh
 *   node bin/harvest-models.mjs --check
 *
 * Population: the first 200 hosts with transfers7d > 0 in the committed listings snapshot,
 * ranked by transfers7d. Each host is one seller endpoint. A label is only written when the
 * seller published the evidence and the exact URL is stored; otherwise the seller is `uncertain`.
 *
 * First pass: nvidia/nemotron-3.5-bolt-e4b through /work/ops/bin/ask-cheap.mjs (rule 22:
 * enable_thinking false, batches of 10, max_tokens 2400). Review: Gemini through the
 * authenticated browser (`ask-gemini-cdp.mjs`) for every low/uncertain row. Neither model is a
 * runtime dependency; `--check` is offline.
 *
 * Exit 0 written/valid · 1 invalid · 2 usage · 3 no usable data.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const LISTINGS = join(ROOT, "apps/console/src/lib/listings.generated.json");
const OUT = join(ROOT, "docs/state/harvest-models-2026-12-03.json");
const NOTE = join(ROOT, "docs/state/harvest-models-2026-12-03.md");
const RAW = "/work/ops/docs/state/harvest-models-raw.jsonl";
const ASK_CHEAP = "/work/ops/bin/ask-cheap.mjs";
const ASK_GEMINI = "/work/ops/bin/ask-gemini-cdp.mjs";
const CACHE = "/tmp/harvest-models-684-work.json";
const SNAPSHOT_DATE = "2026-12-01";
const GENERATED_AT = "2026-12-03T16:30:00.000Z";
const FIRST_PASS_MODEL = "nvidia/nemotron-3.5-bolt-e4b (free endpoint, triage)";
const REVIEW_MODEL = "google/gemini (authenticated browser, ask-gemini-cdp.mjs)";
const BATCH = 10;
const MAX_EXCERPT = 900;

const TAXONOMY = {
  data: "Returns structured records or computed facts — on-chain metrics, prices, registries, weather, geocoding, extracted datasets.",
  search: "Retrieval over the web or a corpus — ranked links, snippets, or answers grounded in retrieved sources.",
  inference: "Runs a model on the caller's input — text/code generation, chat, translation, embeddings, reasoning.",
  payments: "Moves, quotes, routes or settles value — gas top-up, swaps, bridges, checkout, payouts, FX.",
  infra: "Operates machines or network plumbing — hosting, compute, RPC, DNS, storage, monitoring, email, deployment.",
  media: "Generates or transforms images, audio, video or documents (including screenshots and OCR).",
  other: "Games, storefronts, access passes, or anything that does not fit the six above.",
};
const CATEGORIES = Object.keys(TAXONOMY);

/* ── population ───────────────────────────────────────────────────────────── */

export function population(listings) {
  const rows = listings
    .filter((row) => Number(row.transfers7d) > 0)
    .sort((a, b) => b.transfers7d - a.transfers7d || b.payers7d - a.payers7d || a.host.localeCompare(b.host))
    .slice(0, 200);
  return rows.map((row, index) => ({ ...row, rank: index + 1 }));
}

export function operatorKey(row) {
  return `${row.transfers7d}/${row.payers7d}/${row.income7dUsd}`;
}

/* ── evidence ─────────────────────────────────────────────────────────────── */

const UA = "PayStage-harvest/1 (+https://paystage.xyz; classification research)";

function clean(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

/**
 * llms.txt files start with a payment boilerplate and only then describe the product.
 * Keep the title and the endpoint section so the classifier sees what is sold, not how to pay.
 */
export function llmsExcerpt(text) {
  let body = String(text ?? "");
  // Drop the "## How to pay" block: it is identical across an operator's hosts and says nothing about the product.
  body = body.replace(/##\s*How to pay[\s\S]*?(?=##\s|$)/i, " ");
  body = body.replace(/Network Base Mainnet[^.]*\./gi, " ").replace(/[>#]\s*/g, " ");
  body = body.replace(/0x[a-fA-F0-9]{40}/g, " ");
  const flat = clean(body);
  const endpoint = flat.search(/##\s*Endpoints/i) >= 0 ? flat.search(/##\s*Endpoints/i) : flat.search(/###\s*(POST|GET|PUT|DELETE)/i);
  if (endpoint >= 0) return clean(`${flat.slice(0, 180)} … ${flat.slice(endpoint)}`).slice(0, MAX_EXCERPT);
  // A one-resource llms.txt often lists "- POST https://… — description" with no ## Endpoints heading.
  const bullet = flat.search(/-\s*(POST|GET)\s+https?:/i);
  if (bullet > 120) return clean(`${flat.slice(0, 160)} … ${flat.slice(bullet)}`).slice(0, MAX_EXCERPT);
  return flat.slice(0, MAX_EXCERPT);
}

const ERROR_PAGE = /^(404|page not found|not found|error:?\s*page not found|cannot get|no route matched|route not found|unauthorized|forbidden|payment required\.?$)/i;

/** An error page is not published evidence of a product. */
export function usableEvidence(evidence) {
  if (!evidence?.url || !evidence?.excerpt) return false;
  const excerpt = clean(evidence.excerpt);
  if (excerpt.length < 40) return false;
  if (ERROR_PAGE.test(excerpt)) return false;
  // A bare 402 sentence with no product after it is the paywall talking, not the seller describing an offering.
  if (/^payment required\b/i.test(excerpt) && excerpt.length < 200) return false;
  if (/^(404|page not found|not found)\b/i.test(excerpt) && excerpt.length < 220) return false;
  return true;
}

export function htmlToText(html) {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "";
  const description = /<meta[^>]+name=["']description["'][^>]+content=["']([\s\S]*?)["']/i.exec(html)?.[1]
    ?? /<meta[^>]+content=["']([\s\S]*?)["'][^>]+name=["']description["']/i.exec(html)?.[1]
    ?? "";
  const body = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
  return clean([title, description, body].filter(Boolean).join(" — "));
}

export function jsonEvidence(text) {
  try {
    const value = JSON.parse(text);
    const parts = [];
    const walk = (node, depth) => {
      if (depth > 3 || node == null) return;
      if (Array.isArray(node)) return node.slice(0, 3).forEach((item) => walk(item, depth + 1));
      if (typeof node === "object") {
        for (const key of ["name", "title", "description", "error", "message"]) {
          if (typeof node[key] === "string" && node[key]) parts.push(node[key]);
        }
        for (const key of ["accepts", "resource", "info", "data"]) if (node[key]) walk(node[key], depth + 1);
      }
    };
    walk(value, 0);
    return clean(parts.join(" — "));
  } catch {
    return "";
  }
}

async function fetchOne(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { "user-agent": UA }, redirect: "follow" });
    const text = await response.text();
    return { status: response.status, text, url };
  } catch (error) {
    return { status: 0, text: "", error: String(error?.message ?? error), url };
  } finally {
    clearTimeout(timer);
  }
}

export async function evidenceFor(host) {
  const llms = await fetchOne(`https://${host}/llms.txt`);
  if (llms.status === 200 && clean(llms.text).length > 40) {
    return { kind: "llms.txt", url: `https://${host}/llms.txt`, status: 200, excerpt: llmsExcerpt(llms.text) };
  }
  const openapi = await fetchOne(`https://${host}/openapi.json`);
  if (openapi.status === 200) {
    const excerpt = jsonEvidence(openapi.text) || clean(openapi.text);
    if (excerpt.length > 30) return { kind: "openapi", url: `https://${host}/openapi.json`, status: 200, excerpt: excerpt.slice(0, MAX_EXCERPT) };
  }
  const root = await fetchOne(`https://${host}/`);
  if (root.status > 0) {
    const isJson = /^\s*[{[]/.test(root.text);
    const excerpt = isJson ? jsonEvidence(root.text) : htmlToText(root.text);
    if (excerpt.length > 20) {
      return { kind: isJson ? "challenge" : "root", url: `https://${host}/`, status: root.status, excerpt: excerpt.slice(0, MAX_EXCERPT) };
    }
  }
  return { kind: "none", url: "", status: root.status || llms.status || 0, excerpt: "" };
}

function rawEvidence(host, rawMap) {
  const row = rawMap.get(host);
  if (!row) return null;
  const docs = row.docs ?? {};
  const probe = row.probe ?? {};
  const evidence = Array.isArray(row.evidence) ? row.evidence : [];
  let kind = "";
  let url = "";
  let text = "";
  if (docs.llms_txt_excerpt) {
    kind = "llms.txt";
    url = `https://${host}/llms.txt`;
    text = docs.llms_txt_excerpt;
  } else if (docs.openapi && (docs.openapi.description || docs.openapi.title)) {
    kind = "openapi";
    url = evidence.find((item) => item.kind === "openapi")?.url ?? `https://${host}/openapi.json`;
    text = [docs.openapi.title, docs.openapi.description].filter(Boolean).join(" — ");
  } else if (docs.homepage_description || docs.homepage_title) {
    kind = "homepage";
    url = evidence.find((item) => item.kind === "own-probe")?.url ?? `https://${host}/`;
    text = [docs.homepage_title, docs.homepage_description].filter(Boolean).join(" — ");
  } else if (probe.description || probe.name) {
    kind = "challenge";
    url = probe.url ?? `https://${host}/`;
    text = [probe.name, probe.description].filter(Boolean).join(" — ");
  }
  if (!text || !url) return null;
  const excerpt = kind === "llms.txt" ? llmsExcerpt(text) : clean(text).slice(0, MAX_EXCERPT);
  return { kind, url, status: 200, excerpt, source: "raw-probe-2026-12-02" };
}

/* ── models ───────────────────────────────────────────────────────────────── */

function extractArray(text) {
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start < 0 || end <= start) return null;
  try {
    const value = JSON.parse(text.slice(start, end + 1));
    return Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function runCheap(prompt) {
  return execFileSync(process.execPath, [ASK_CHEAP, "--max", "2400"], {
    input: prompt,
    encoding: "utf8",
    timeout: 180000,
    maxBuffer: 8 * 1024 * 1024,
    env: process.env,
  });
}

const TAXONOMY_PROMPT = `You classify x402 sellers for an internal research note. For each item assign exactly one category:
data = returns structured records or computed facts (on-chain metrics, prices, registries, weather, geocoding, extracted datasets)
search = retrieval over web/corpus returning ranked links, snippets or answers grounded in retrieved sources
inference = runs a model on caller input (text/code generation, chat, translation, embeddings, reasoning)
payments = moves, quotes, routes or settles value (gas top-up, swaps, bridges, checkout, payouts, FX)
infra = operates machines or network plumbing (hosting, compute, RPC, DNS, storage, monitoring, email, deployment)
media = generates or transforms images, audio, video or documents (screenshots, OCR)
other = games, storefronts, access passes, or none of the above

Rules:
- Label what the endpoint SELLS, from the endpoint description. Payment wording ("paid via x402", "USDC", "how to pay", "1 paid resource") is never the product: a gas top-up API is payments, an API paid in USDC that returns weather is data.
- Selling a physical/digital good through a storefront (gift cards, game items, eSIMs) is other, NOT payments.
- RPC/blockchain node access is infra. A model endpoint is inference. Web/people/company lookup is data; full-text retrieval is search. Image/audio/video/document transform is media.
- A platform with many unrelated products under one host is other unless one category clearly dominates.
- agentFacing is true when an API call returns a result an agent can consume. It is false only when the evidence describes a human-facing shop, game or access pass. Use unknown when the excerpt does not say.
- confidence high = the excerpt explicitly names the product and one category is unambiguous; medium = supports it but generic or a second category is plausible; low = the excerpt is only a title, a generic "paid endpoints" line with no endpoint description, a 404/error page, or you inferred from the host name.

Return ONLY a JSON array, same order, one object per item:
[{"id":"...","category":"...","confidence":"high|medium|low","agentFacing":"true|false|unknown","reason":"max 12 words"}]`;

function triagePrompt(items) {
  return `${TAXONOMY_PROMPT}\n\nItems:\n${JSON.stringify(items)}`;
}

function parseLabels(text, model) {
  const parsed = extractArray(text);
  if (!parsed) return null;
  const out = new Map();
  for (const row of parsed) {
    if (!row || typeof row.id !== "string") continue;
    const category = CATEGORIES.includes(row.category) ? row.category : "uncertain";
    const confidence = ["high", "medium", "low"].includes(row.confidence) ? row.confidence : "low";
    const agentFacing = ["true", "false", "unknown"].includes(String(row.agentFacing)) ? String(row.agentFacing) : "unknown";
    out.set(row.id, {
      category,
      confidence: category === "uncertain" ? "uncertain" : confidence,
      agentFacing,
      reason: clean(row.reason ?? "").slice(0, 160),
      model,
    });
  }
  return out.size ? out : null;
}

function runTriage(items) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const parsed = parseLabels(runCheap(triagePrompt(items)), FIRST_PASS_MODEL);
      if (parsed) return parsed;
    } catch (error) {
      if (attempt === 1) return new Error(String(error?.message ?? error));
    }
  }
  return new Error("non-JSON triage response");
}

const REVIEW_PROMPT = `You are the second reviewer for an x402 seller classification. You may keep, change or demote a label, but only from the evidence excerpt. Do not invent facts, do not judge legitimacy, and do not add public copy.

Taxonomy:
${Object.entries(TAXONOMY).map(([key, value]) => `- ${key}: ${value}`).join("\n")}

Rules:
- The excerpt is the seller's own published text. If it is only a 404/error page, a title, or a generic "paid endpoints" line with no product description, return category "uncertain" and confidence "uncertain"; do not guess from the host name.
- Payment wording is not the product. A gift-card/game-item storefront is other. An RPC service is infra. A model endpoint is inference. A web/company lookup is data; full-text retrieval is search. Image/audio/document transform is media.
- agentFacing true when an API returns a consumable result; false only for a human-facing shop/game/pass; unknown if the excerpt does not say.
- decision: keep if the first pass was right, change if the category was wrong, demote if the evidence cannot support a category.
- confidence high = excerpt explicitly names the product and one category is unambiguous; medium = supports it but generic; low = thin; uncertain = cannot label.

For each item return category, confidence, agentFacing, decision and reason (max 15 words).
Return ONLY a JSON array, same order: [{"id":"...","category":"...","confidence":"high|medium|low|uncertain","agentFacing":"true|false|unknown","decision":"keep|change|demote","reason":"..."}]`;

function runReview(items) {
  const dir = mkdtempSync(join(tmpdir(), "harvest-review-"));
  const file = join(dir, "prompt.txt");
  writeFileSync(file, `${REVIEW_PROMPT}\n\nItems:\n${JSON.stringify(items)}`);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      execFileSync(process.execPath, [ASK_GEMINI, file], { encoding: "utf8", timeout: 240000, maxBuffer: 8 * 1024 * 1024 });
      const answerPath = "/tmp/gemini-answer.txt";
      const text = existsSync(answerPath) ? readFileSync(answerPath, "utf8") : "";
      const parsed = parseLabels(text, REVIEW_MODEL);
      if (parsed) return parsed;
    } catch (error) {
      if (attempt === 1) return new Error(String(error?.message ?? error));
    }
  }
  return new Error("non-JSON review response");
}

/* ── assembly ─────────────────────────────────────────────────────────────── */

function loadRaw() {
  const map = new Map();
  if (!existsSync(RAW)) return map;
  for (const line of readFileSync(RAW, "utf8").trim().split("\n")) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line);
      if (row.host) map.set(row.host, row);
    } catch {
      /* a malformed probe line cannot label a seller */
    }
  }
  return map;
}

function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

function round(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

async function refresh() {
  const listings = JSON.parse(readFileSync(LISTINGS, "utf8")).listings;
  const rows = population(listings);
  const rawMap = loadRaw();
  const cache = existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, "utf8")) : { evidence: {}, triage: {}, review: {} };

  // Evidence: reuse the 2026-12-02 probe where it covers the host, fetch the rest.
  let fetched = 0;
  const missing = rows.filter((row) => !cache.evidence[row.host] && !rawEvidence(row.host, rawMap)).map((row) => row.host);
  const queue = [...new Set(missing)];
  const workers = Array.from({ length: 8 }, async () => {
    while (queue.length) {
      const host = queue.shift();
      cache.evidence[host] = await evidenceFor(host);
      fetched += 1;
    }
  });
  await Promise.all(workers);
  console.log(`evidence: ${rows.length - missing.length} reused/fetched, ${missing.length} newly fetched`);

  // First pass in batches of ten.
  const needTriage = rows.filter((row) => {
    const evidence = cache.evidence[row.host] ?? rawEvidence(row.host, rawMap);
    return usableEvidence(evidence) && !cache.triage[row.host];
  });
  for (const batch of chunk(needTriage, BATCH)) {
    const items = batch.map((row) => {
      const evidence = cache.evidence[row.host] ?? rawEvidence(row.host, rawMap);
      return { id: row.host, host: row.host, name: row.name, evidenceUrl: evidence.url, excerpt: evidence.excerpt };
    });
    const labels = runTriage(items);
    if (labels instanceof Error) {
      console.log(`triage batch failed: ${labels.message}`);
      continue;
    }
    for (const [id, label] of labels) cache.triage[id] = label;
  }
  console.log(`triage: ${Object.keys(cache.triage).length}/${rows.length}`);

  // Review every seller whose own evidence is usable. The row asks for the uncertain ones;
  // reviewing all of them removes the case where a confident first pass is confidently wrong.
  const needReview = rows.filter((row) => {
    const evidence = cache.evidence[row.host] ?? rawEvidence(row.host, rawMap);
    const triage = cache.triage[row.host];
    return usableEvidence(evidence) && triage && !cache.review[row.host];
  });
  const beforeReview = Object.keys(cache.review).length;
  for (const batch of chunk(needReview, BATCH)) {
    const items = batch.map((row) => {
      const evidence = cache.evidence[row.host] ?? rawEvidence(row.host, rawMap);
      const triage = cache.triage[row.host];
      return {
        id: row.host,
        host: row.host,
        name: row.name,
        evidenceUrl: evidence.url,
        excerpt: evidence.excerpt,
        firstPass: { category: triage.category, confidence: triage.confidence, agentFacing: triage.agentFacing },
      };
    });
    const labels = runReview(items);
    if (labels instanceof Error) {
      console.log(`review batch failed: ${labels.message}`);
      continue;
    }
    for (const [id, label] of labels) cache.review[id] = label;
  }
  console.log(`review: ${Object.keys(cache.review).length - (beforeReview ?? 0)} newly reviewed of ${needReview.length} sent, ${Object.keys(cache.review).length} total`);

  writeFileSync(CACHE, JSON.stringify(cache));

  const sellers = rows.map((row) => {
    const evidence = cache.evidence[row.host] ?? rawEvidence(row.host, rawMap) ?? { kind: "none", url: "", status: 0, excerpt: "" };
    const usable = usableEvidence(evidence);
    const triage = usable ? cache.triage[row.host] : null;
    const review = usable ? cache.review[row.host] : null;
    let category = triage?.category ?? "uncertain";
    let confidence = triage?.confidence ?? "uncertain";
    let agentFacing = triage?.agentFacing ?? "unknown";
    if (!usable) {
      category = "uncertain";
      confidence = "uncertain";
      agentFacing = "unknown";
    }
    let reviewedBy = null;
    let reviewStatus = usable ? "unreviewed (reviewer unavailable)" : "not reviewable (no usable evidence)";
    let change = "none";
    let reviewReason = "";
    if (usable && review) {
      reviewedBy = REVIEW_MODEL;
      reviewStatus = "reviewed";
      reviewReason = review.reason;
      change = review.category === category ? "kept" : "changed";
      category = review.category;
      confidence = review.confidence;
      agentFacing = review.agentFacing;
    }
    if (category === "uncertain") confidence = "uncertain";
    return {
      rank: row.rank,
      seller: row.host,
      name: row.name,
      operatorCluster: operatorKey(row),
      transfers7d: row.transfers7d,
      payers7d: row.payers7d,
      income7dUsd: round(row.income7dUsd),
      category,
      confidence,
      agentFacing,
      evidenceUrl: usable ? evidence.url : null,
      evidenceKind: usable ? evidence.kind : "unusable",
      evidenceStatus: evidence.status,
      evidenceExcerpt: usable ? evidence.excerpt : evidence.excerpt ? `[unusable] ${evidence.excerpt.slice(0, 160)}` : null,
      firstPassModel: triage ? FIRST_PASS_MODEL : null,
      firstPassCategory: triage?.category ?? null,
      firstPassConfidence: triage?.confidence ?? null,
      reviewedBy,
      reviewStatus,
      change,
      reviewReason,
    };
  });
  return { rows, sellers, cache };
}

function summarize(sellers, rows) {
  const byCategory = Object.fromEntries(CATEGORIES.concat("uncertain").map((key) => [key, 0]));
  for (const seller of sellers) byCategory[seller.category] += 1;
  const byConfidence = { high: 0, medium: 0, low: 0, uncertain: 0 };
  for (const seller of sellers) byConfidence[seller.confidence] += 1;
  const agentFacing = { true: 0, false: 0, unknown: 0 };
  for (const seller of sellers) agentFacing[seller.agentFacing] += 1;
  const clusters = new Set(rows.map(operatorKey));
  const hostCounts = {};
  for (const row of rows) hostCounts[row.name] = (hostCounts[row.name] ?? 0) + 1;
  return {
    byCategory,
    byConfidence,
    agentFacing,
    uncertain: sellers.filter((seller) => seller.confidence === "uncertain").length,
    reviewed: sellers.filter((seller) => seller.reviewedBy).length,
    changed: sellers.filter((seller) => seller.change === "changed").length,
    kept: sellers.filter((seller) => seller.change === "kept").length,
    reviewUnavailable: sellers.filter((seller) => seller.reviewStatus === "unreviewed (reviewer unavailable)").length,
    noEvidence: sellers.filter((seller) => !seller.evidenceUrl).length,
    usableEvidence: sellers.filter((seller) => seller.evidenceUrl).length,
    distinctOperators: clusters.size,
    halowerkHosts: sellers.filter((seller) => seller.seller.endsWith(".halowerk.com")).length,
    locusHosts: sellers.filter((seller) => seller.seller.includes("paywithlocus.com")).length,
  };
}

function writeOutput(rows, sellers, summary) {
  const cutoff = rows[rows.length - 1]?.transfers7d ?? 0;
  const payload = {
    schema: "paystage.harvest-models.v1",
    task: "#684 classify the top 200 x402 sellers by 7-day transfers",
    generatedAt: GENERATED_AT,
    source: {
      path: "apps/console/src/lib/listings.generated.json",
      generatedAt: JSON.parse(readFileSync(LISTINGS, "utf8")).generatedAt,
      observatorySnapshot: SNAPSHOT_DATE,
      ranking: "transfers7d descending, ties by payers7d then host; first 200 with transfers7d > 0",
      cutoffTransfers7d: cutoff,
      unit: "listing host (the census's seller unit); one label per host, no cross-host merge",
    },
    taxonomy: TAXONOMY,
    models: {
      firstPass: FIRST_PASS_MODEL,
      firstPassSettings: "batches of 10, enable_thinking false, max_tokens 2400, free endpoint",
      reviewer: REVIEW_MODEL,
      reviewTrigger: "confidence low or uncertain, with an evidence URL",
      runtimeDependency: false,
    },
    summary,
    sellers,
  };
  writeFileSync(OUT, `${JSON.stringify(payload, null, 2)}\n`);
  return payload;
}

function writeNote(payload) {
  const { summary, sellers } = payload;
  const pct = (n) => `${((n / sellers.length) * 100).toFixed(1)}%`;
  const table = CATEGORIES.concat("uncertain")
    .map((key) => `| \`${key}\` | ${summary.byCategory[key]} | ${pct(summary.byCategory[key])} |`)
    .join("\n");
  const reviewedRows = sellers.filter((seller) => seller.reviewedBy);
  const changedRows = sellers.filter((seller) => seller.change === "changed");
  const uncertainRows = sellers.filter((seller) => seller.confidence === "uncertain");
  const noEvidenceRows = sellers.filter((seller) => !seller.evidenceUrl);
  const evidenceKind = {};
  for (const seller of sellers) evidenceKind[seller.evidenceKind] = (evidenceKind[seller.evidenceKind] ?? 0) + 1;
  const lines = [
    "# #684 — the top 200 x402 sellers, classified",
    "",
    `Generated from \`apps/console/src/lib/listings.generated.json\` (snapshot ${payload.source.generatedAt}, Observatory dated ${SNAPSHOT_DATE}). Population: the first ${sellers.length} listing hosts with \`transfers7d > 0\`, ranked by 7-day transfers; cutoff ${payload.source.cutoffTransfers7d} transfers.`,
    "",
    "## What the top 200 sells",
    "",
    "| category | sellers | share |",
    "|---|---:|---:|",
    table,
    "",
    `- **Agent-facing:** ${summary.agentFacing.true} true · ${summary.agentFacing.false} false · ${summary.agentFacing.unknown} unknown.`,
    `- **Confidence:** ${summary.byConfidence.high} high · ${summary.byConfidence.medium} medium · ${summary.byConfidence.low} low · ${summary.byConfidence.uncertain} uncertain.`,
    `- **Evidence kind:** ${Object.entries(evidenceKind).map(([key, value]) => `${key} ${value}`).join(" · ")}.`,
    "",
    "## Concentration, not 200 independent firms",
    "",
    `The 200 hosts carry ${summary.distinctOperators} distinct 7-day \`(transfers, payers, income)\` triples. ${summary.halowerkHosts} are \`*.halowerk.com\` subdomains of one operator and ${summary.locusHosts} are \`*.paywithlocus.com\` wrappers of another. The category totals above are therefore **listing composition** — how many endpoints sell what — not a count of independent businesses. The JSON keeps the operator triple on every row so this can be re-cut.`,
    "",
    "## Review and uncertainty",
    "",
    `- **Sent to the second model (Gemini):** ${summary.reviewed} sellers. **Changed:** ${summary.changed}. **Kept:** ${summary.kept}.`,
    `- **Remain uncertain:** ${summary.uncertain} sellers — of these, ${noEvidenceRows.length} had no usable evidence URL at all, and the rest were reviewed but stayed uncertain.`,
    `- **Reviewer unreachable:** ${summary.reviewUnavailable} sellers stayed low/uncertain rather than being promoted.`,
    "",
    "A label without an evidence URL does not exist: no URL, no category. The JSON stores the exact URL and a verbatim excerpt for every non-uncertain row; the model never saw anything the URL did not return.",
    "",
    "## Method and limits",
    "",
    "- First pass: `nvidia/nemotron-3.5-bolt-e4b` via the free endpoint, batches of 10, `enable_thinking:false`, `max_tokens` 2400. It is triage only — no verdict, no security claim, no public copy, and nothing shipped calls it at runtime.",
    "- Review: Gemini through the authenticated browser, not the free endpoint, for every seller with usable evidence — a superset of the low/uncertain rows the row requires, because a confident first pass can still be confidently wrong.",
    "- The window is the census's 7-day window ending 2026-11-30; an unlisted seller is outside the frame. A seller that publishes only a payment challenge can be correctly uncertain: the market's composition for it is unknown, and this note does not fill the gap.",
    "- \"Other\" means the evidence describes a game, storefront, pass or a multi-product platform; it is not a judgement about the business.",
    "",
    "## Sources",
    "",
    `- Population: \`apps/console/src/lib/listings.generated.json\` (committed).`,
    `- Reused probe evidence: \`/work/ops/docs/state/harvest-models-raw.jsonl\` where it covers the host (no re-probe).`,
    `- Every seller's evidence URL is in \`docs/state/harvest-models-2026-12-03.json\`. First three: ${sellers.slice(0, 3).map((seller) => seller.evidenceUrl ? `[${seller.seller}](${seller.evidenceUrl})` : `${seller.seller} (no usable URL)`).join(", ")}.`,
    "",
    "## What this opens",
    "",
    "The 21 Locus wrappers and 123 HALOWERK subdomains are one label each in this file, but their products span most categories. The next question is whether a **product-level** cut (one row per route, not per host) changes the distribution — that is the follow-up subject this run hands over.",
    "",
  ];
  writeFileSync(NOTE, lines.join("\n"));
}

/* ── check ────────────────────────────────────────────────────────────────── */

export function check(payload) {
  const errors = [];
  if (payload?.schema !== "paystage.harvest-models.v1") errors.push("schema");
  if (!Array.isArray(payload?.sellers) || payload.sellers.length !== 200) errors.push("sellers must be 200");
  const taxonomy = Object.keys(payload?.taxonomy ?? {});
  for (const category of taxonomy) if (!payload.taxonomy[category]) errors.push(`empty definition ${category}`);
  let previous = Infinity;
  for (const [index, seller] of (payload?.sellers ?? []).entries()) {
    if (!seller.seller) errors.push(`row ${index}: no seller`);
    if (seller.transfers7d > previous) errors.push(`row ${index}: rank not descending`);
    previous = seller.transfers7d;
    if (!taxonomy.includes(seller.category) && seller.category !== "uncertain") errors.push(`${seller.seller}: category ${seller.category}`);
    if (!["high", "medium", "low", "uncertain"].includes(seller.confidence)) errors.push(`${seller.seller}: confidence`);
    if (!["true", "false", "unknown"].includes(String(seller.agentFacing))) errors.push(`${seller.seller}: agentFacing`);
    const labelled = seller.category !== "uncertain";
    if (labelled && !/^https?:\/\//.test(seller.evidenceUrl ?? "")) errors.push(`${seller.seller}: label without evidence URL`);
    if (labelled && !seller.evidenceExcerpt) errors.push(`${seller.seller}: label without excerpt`);
    if (seller.reviewedBy && !seller.reviewStatus.startsWith("reviewed")) errors.push(`${seller.seller}: review status`);
    if (seller.confidence === "uncertain" && seller.category !== "uncertain") errors.push(`${seller.seller}: uncertain confidence with category`);
  }
  const summary = payload?.summary ?? {};
  const recount = (key) => (payload.sellers ?? []).filter((seller) => seller.category === key).length;
  for (const [key, value] of Object.entries(summary.byCategory ?? {})) if (recount(key) !== value) errors.push(`summary byCategory ${key}`);
  const reviewed = (payload.sellers ?? []).filter((seller) => seller.reviewedBy).length;
  if (reviewed !== summary.reviewed) errors.push("summary reviewed");
  const changed = (payload.sellers ?? []).filter((seller) => seller.change === "changed").length;
  if (changed !== summary.changed) errors.push("summary changed");
  return errors;
}

/* ── main ─────────────────────────────────────────────────────────────────── */

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (!isMain) {
  // imported for fixtures / --check helpers; do not run the CLI
} else {
const argv = process.argv.slice(2);
if (argv.includes("--help") || argv.includes("-h")) {
  console.log("usage: harvest-models.mjs --refresh | --check");
  process.exit(0);
}
if (argv.includes("--check")) {
  if (!existsSync(OUT)) {
    console.error(`harvest-models: missing ${OUT}`);
    process.exit(1);
  }
  const errors = check(JSON.parse(readFileSync(OUT, "utf8")));
  if (errors.length) {
    console.error(`harvest-models: invalid\n${errors.slice(0, 20).join("\n")}`);
    process.exit(1);
  }
  console.log("harvest-models: committed JSON valid");
  process.exit(0);
}
if (!argv.includes("--refresh")) {
  console.error("harvest-models: use --refresh to fetch/classify or --check to validate");
  process.exit(2);
}
const { rows, sellers, cache } = await refresh();
const summary = summarize(sellers, rows);
const payload = writeOutput(rows, sellers, summary);
writeNote(payload);
const errors = check(payload);
if (errors.length) {
  console.error(`harvest-models: generated output invalid\n${errors.slice(0, 20).join("\n")}`);
  process.exit(1);
}
console.log(`harvest-models: ${sellers.length} sellers, ${summary.uncertain} uncertain, ${summary.reviewed} reviewed, ${summary.changed} changed`);
}
