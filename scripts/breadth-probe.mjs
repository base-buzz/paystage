#!/usr/bin/env node
/**
 * `breadth-probe` — #686: one status code, one API verdict and one robots verdict for 50 state
 * unclaimed-property portals and 50 state business/entity registries, then the guarded ratio per
 * category and the five-category ranking.
 *
 *   node scripts/breadth-probe.mjs --refresh            # probe the web, write docs/state/breadth-probe.json
 *   node scripts/breadth-probe.mjs --refresh --limit 5  # short run; the rest stay `unreached`
 *   node scripts/breadth-probe.mjs --check              # offline: validate the committed state file
 *
 * One request per landing URL (redirects followed), one robots.txt per host. A normal
 * user-agent, no retries, no captcha work, no result scraping: a 403 is a result.
 *
 * "guarded ratio" is the row's definition: the share of entries that are reachable **and**
 * robot-allowed **and** not explicitly forbidding reuse. Higher is better. The three categories
 * not re-probed here carry the R63 blocked share, converted and labelled as carried.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const POPULATIONS = join(ROOT, "data/breadth-probe/populations.json");
const OUT = join(ROOT, "docs/state/breadth-probe.json");
const UA = "paystage-research/1.0 (breadth probe; one request per URL; contact project team)";
const READ_AT = "2026-12-03";

const args = process.argv.slice(2);
const refresh = args.includes("--refresh");
const checkMode = args.includes("--check");
const limitArg = args.indexOf("--limit");
const limit = limitArg >= 0 ? Number(args[limitArg + 1]) : Infinity;

// The five categories the row ranks. Two are re-measured by this probe; three carry R63's
// blocked share (R63's "guarded" meant the blocked share), converted to the open share.
const CARRIED = [
  { id: "courts", label: "State courts", denominator: 11, blocked: 0.73, source: "R63 carried", sourceUrl: "/work/ops/docs/research/r63-category-ranking.md", readAt: "2026-12-03", buyer: "litigation finance, debt buyers, insurers" },
  { id: "county-recorders", label: "County recorders", denominator: 14, blocked: 0.43, source: "R63 carried", sourceUrl: "/work/ops/docs/research/r63-category-ranking.md", readAt: "2026-12-03", buyer: "title insurers, iBuyers, distressed debt" },
  { id: "licence-boards", label: "Licence boards", denominator: 14, blocked: 0.29, source: "R63 carried", sourceUrl: "/work/ops/docs/research/r63-category-ranking.md", readAt: "2026-12-03", buyer: "marketplaces, insurers, recruiters" },
];

const BUYERS = {
  "unclaimed-property": "finders, compliance officers",
  "state-registry": "KYC vendors, sales-ops tools, M&A",
};

function classifyStatus(httpStatus, error) {
  if (error) return { status: "unreached", note: error };
  if (httpStatus >= 200 && httpStatus < 300) return { status: "ok" };
  if ([401, 403, 429, 451].includes(httpStatus)) return { status: "guarded", note: `HTTP ${httpStatus} is a guard` };
  if (httpStatus >= 300 && httpStatus < 400) return { status: "unreached", note: `redirect not resolved (${httpStatus})` };
  if (httpStatus === 404 || httpStatus === 410) return { status: "unreached", note: `stale link (HTTP ${httpStatus})` };
  if (httpStatus >= 500) return { status: "unreached", note: `server error (HTTP ${httpStatus})` };
  return { status: "unreached", note: `HTTP ${httpStatus}` };
}

function visibleText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function sentenceAround(text, index, max = 260) {
  const start = Math.max(0, text.lastIndexOf(".", index) + 1, index - 160);
  const end = Math.min(text.length, index + max);
  return text.slice(start, end).trim();
}

function detectApi(html, finalUrl) {
  if (!html) return { verdict: "unknown", evidence: { sentence: "no page body read", url: finalUrl, readAt: READ_AT } };
  const text = visibleText(html);
  const anchors = [...html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)].map((m) => ({
    href: m[1],
    label: visibleText(m[2]),
  }));
  const apiish = anchors.find((a) => {
    const hay = `${a.href} ${a.label}`.toLowerCase();
    const pointsAtApi = /\/(api|openapi|swagger)(\/|\.|$)/.test(hay) || /openapi|swagger|\.json(\b|$)/.test(hay);
    const saysApi = /\b(api|bulk download|download (the )?data|data download|export)\b/.test(hay);
    return pointsAtApi || saysApi;
  });
  const textApi = text.match(/\b(openapi|swagger|rest api|json api|bulk download|bulk data|download (the )?(full )?(data|dataset))\b/i);
  if (apiish && (apiish.label || apiish.href)) {
    return {
      verdict: "yes",
      evidence: { sentence: `${apiish.label || apiish.href} → ${apiish.href}`.slice(0, 260), url: finalUrl, readAt: READ_AT },
    };
  }
  if (textApi) {
    return { verdict: "no", evidence: { sentence: `mentions "${textApi[0]}" but no machine endpoint link was found`, url: finalUrl, readAt: READ_AT } };
  }
  return { verdict: "no", evidence: { sentence: "page read; no JSON/OpenAPI/bulk link found", url: finalUrl, readAt: READ_AT } };
}

const STRICT_GRANT = /(public domain|creative commons|cc[ -]by\b|open government licen[cs]e|may be (freely )?(reused|reproduced|redistributed|downloaded)|no (known )?restrictions on (re)?use)/i;
const STRICT_RESTRICT = /((may not|must not|shall not) (be )?(used|sold|resold|reproduced|redistributed|scraped|harvested|copied)|(commercial use|resale|reselling|redistribution|scraping|harvesting)[^.]{0,48}(prohibited|not permitted|forbidden)|(prohibited|forbidden)[^.]{0,48}(commercial|resale|scrap|harvest)|not for commercial (use|purposes))/i;

// The quoted sentence is the evidence. A sentence that only says "forms may be downloaded" or
// "open data tools" is not a reuse grant, so the offline review downgrades it rather than publish it.
function reviewReuse(row) {
  const sentence = row.reuse?.evidence?.sentence || "";
  if (row.reuse?.verdict === "reusable") {
    const credible = STRICT_GRANT.test(sentence) && /(data|record|dataset|information|licen[cs]e)/i.test(sentence);
    if (!credible) return { ...row, reuse: { verdict: "unknown", evidence: { sentence: "no statement found", url: row.finalUrl || row.url, readAt: READ_AT } } };
  }
  if (row.reuse?.verdict === "restricted") {
    const credible = STRICT_RESTRICT.test(sentence) && !/may or may not/i.test(sentence) && /(data|record|information|commercial|reuse|download)/i.test(sentence);
    if (!credible) return { ...row, reuse: { verdict: "unknown", evidence: { sentence: "no statement found", url: row.finalUrl || row.url, readAt: READ_AT } } };
  }
  return row;
}

function detectReuse(html, finalUrl) {
  if (!html) return { verdict: "unknown", evidence: { sentence: "no statement found", url: finalUrl, readAt: READ_AT } };
  const text = visibleText(html);
  // A prohibition wins over a grant; a clause is only relevant when it is near data/commercial words.
  const restrictMatch = text.match(STRICT_RESTRICT);
  if (restrictMatch && !/may or may not/i.test(sentenceAround(text, restrictMatch.index ?? 0))) {
    const sentence = sentenceAround(text, restrictMatch.index ?? 0);
    if (/(data|record|information|commercial|reuse|resell|resale|scrap|download)/i.test(sentence)) {
      return { verdict: "restricted", evidence: { sentence, url: finalUrl, readAt: READ_AT } };
    }
  }
  const grantMatch = text.match(STRICT_GRANT);
  if (grantMatch) {
    const sentence = sentenceAround(text, grantMatch.index ?? 0);
    if (/(data|record|dataset|information|licen[cs]e)/i.test(sentence)) {
      return { verdict: "reusable", evidence: { sentence, url: finalUrl, readAt: READ_AT } };
    }
  }
  return { verdict: "unknown", evidence: { sentence: "no statement found", url: finalUrl, readAt: READ_AT } };
}

function parseRobots(text) {
  const groups = [];
  let current = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === "user-agent") {
      current = { agents: [value.toLowerCase()], rules: [] };
      groups.push(current);
    } else if ((key === "allow" || key === "disallow") && current) {
      current.rules.push({ allow: key === "allow", path: value });
    }
  }
  return groups;
}

function robotsVerdict(robots, path) {
  if (!robots) return { verdict: "unknown", rule: "robots.txt could not be read" };
  if (robots.kind === "absent") return { verdict: "absent", rule: "no robots.txt (HTTP 404/410); crawling not restricted" };
  if (robots.kind === "blocked") return { verdict: "blocked", rule: `robots.txt answered HTTP ${robots.status}` };
  if (robots.kind === "unknown") return { verdict: "unknown", rule: robots.reason };
  const groups = parseRobots(robots.text);
  const star = groups.filter((g) => g.agents.includes("*") || g.agents.some((a) => a !== "" && UA.toLowerCase().includes(a)));
  const rules = star.flatMap((g) => g.rules).filter((r) => r.path);
  const matches = (rulePath, requestPath) => {
    const escaped = rulePath.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
    const anchored = escaped.endsWith("$") ? escaped.slice(0, -1) + "$" : escaped;
    return new RegExp("^" + anchored).test(requestPath);
  };
  let best = null;
  for (const r of rules) {
    if (!matches(r.path, path)) continue;
    if (!best || r.path.replace(/\*/g, "").length > best.path.replace(/\*/g, "").length) best = r;
    else if (best && r.path.replace(/\*/g, "").length === best.path.replace(/\*/g, "").length && r.allow) best = r;
  }
  if (!best) return { verdict: "allowed", rule: "no matching rule" };
  return best.allow
    ? { verdict: "allowed", rule: `Allow: ${best.path}` }
    : { verdict: "disallowed", rule: `Disallow: ${best.path}` };
}

async function get(url, timeoutMs) {
  try {
    const response = await fetch(url, {
      redirect: "follow",
      headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const contentType = response.headers.get("content-type") || "";
    const body = /text|html|xml|json/i.test(contentType) ? await response.text() : "";
    return { ok: true, status: response.status, finalUrl: response.url, contentType, body };
  } catch (error) {
    return { ok: false, error: String(error?.message || error).slice(0, 160) };
  }
}

async function probeRow(row, robotsCache) {
  const landing = await get(row.url, 12000);
  const base = {
    id: row.id,
    state: row.state,
    name: row.name,
    category: row.category,
    url: row.url,
    selection: row.selection,
    readAt: READ_AT,
  };
  if (!landing.ok) {
    return {
      ...base,
      status: "unreached",
      httpStatus: null,
      finalUrl: row.url,
      note: landing.error,
      api: { verdict: "unknown", evidence: { sentence: "no page body read", url: row.url, readAt: READ_AT } },
      robots: { verdict: "unknown", path: new URL(row.url).pathname || "/", robotsUrl: null, rule: "host not reached" },
      reuse: { verdict: "unknown", evidence: { sentence: "no statement found", url: row.url, readAt: READ_AT } },
    };
  }
  const status = classifyStatus(landing.status);
  const parsed = new URL(landing.finalUrl);
  const path = parsed.pathname || "/";
  let robots = robotsCache.get(parsed.origin);
  if (robots === undefined) {
    const robotsUrl = `${parsed.origin}/robots.txt`;
    const r = await get(robotsUrl, 8000);
    if (!r.ok) robots = { kind: "unknown", reason: `robots.txt unreachable (${r.error})`, url: robotsUrl };
    else if (r.status === 404 || r.status === 410) robots = { kind: "absent", url: robotsUrl };
    else if ([401, 403].includes(r.status)) robots = { kind: "blocked", status: r.status, url: robotsUrl };
    else if (r.status >= 200 && r.status < 300) robots = { kind: "text", text: r.body, url: robotsUrl };
    else robots = { kind: "unknown", reason: `robots.txt HTTP ${r.status}`, url: robotsUrl };
    robotsCache.set(parsed.origin, robots);
  }
  const robotsV = robotsVerdict(robots, path);

  return {
    ...base,
    status: status.status,
    httpStatus: landing.status,
    finalUrl: landing.finalUrl,
    note: status.note ?? null,
    api: detectApi(landing.body, landing.finalUrl),
    robots: { verdict: robotsV.verdict, path, robotsUrl: robots.url || null, rule: robotsV.rule },
    reuse: detectReuse(landing.body, landing.finalUrl),
  };
}

function guarded(row) {
  if (row.status !== "ok") return true;
  if (["disallowed", "blocked", "unknown"].includes(row.robots.verdict)) return true;
  if (row.reuse.verdict === "restricted") return true;
  return false;
}

function ratioFor(rows) {
  const open = rows.filter((r) => !guarded(r)).length;
  const blocked = rows.length - open;
  return { numerator: open, denominator: rows.length, ratio: rows.length ? open / rows.length : 0, blocked };
}

function buildPayload(populations, probed) {
  const byCategory = new Map();
  for (const raw of probed) {
    const row = reviewReuse(raw);
    if (!byCategory.has(row.category)) byCategory.set(row.category, []);
    byCategory.get(row.category).push(row);
  }
  const populated = populations.map((population) => {
    const rows = byCategory.get(population.id) || [];
    const r = ratioFor(rows);
    return {
      id: population.id,
      label: population.label,
      denominator: population.denominator,
      guardedRatio: Number(r.ratio.toFixed(4)),
      counts: {
        ok: rows.filter((x) => x.status === "ok").length,
        guarded: rows.filter((x) => x.status === "guarded").length,
        unreached: rows.filter((x) => x.status === "unreached").length,
        apiYes: rows.filter((x) => x.api.verdict === "yes").length,
        robotsDisallowed: rows.filter((x) => x.robots.verdict === "disallowed").length,
        robotsBlocked: rows.filter((x) => x.robots.verdict === "blocked").length,
        reuseReusable: rows.filter((x) => x.reuse.verdict === "reusable").length,
        reuseRestricted: rows.filter((x) => x.reuse.verdict === "restricted").length,
        reuseUnknown: rows.filter((x) => x.reuse.verdict === "unknown").length,
      },
      rows,
    };
  });

  const categories = populated.map((p) => ({
    id: p.id,
    label: p.label,
    numerator: p.guardedRatio * p.denominator,
    denominator: p.denominator,
    ratio: p.guardedRatio,
    source: "fresh probe",
    readAt: READ_AT,
    buyer: BUYERS[p.id],
  }));
  for (const c of CARRIED) {
    categories.push({
      id: c.id,
      label: c.label,
      numerator: Math.round((1 - c.blocked) * c.denominator),
      denominator: c.denominator,
      ratio: Number((1 - c.blocked).toFixed(4)),
      blockedShareStated: c.blocked,
      source: c.source,
      sourceUrl: c.sourceUrl,
      readAt: c.readAt,
      buyer: c.buyer,
      note: "R63 stated the blocked share; converted to the open share so every row uses the row's definition",
    });
  }
  categories.sort((a, b) => b.ratio - a.ratio || a.id.localeCompare(b.id));
  categories.forEach((c, i) => (c.rank = i + 1));

  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    readAt: READ_AT,
    method: "one GET per landing URL (redirects followed), one robots.txt per host; normal UA; no retries, no captcha work, no result scraping",
    definition:
      "guarded ratio = share of entries that are reachable (final 2xx) AND robot-allowed AND not explicitly forbidding reuse. A 403, a robots disallow and a quoted no-resale clause are each a guard; robots `unknown` is treated as a guard. Reuse `unknown` is not a prohibition and does not remove an entry, but it is never recorded as `reusable`.",
    timeBox: "20 minutes of probing; anything past it is `unreached` with the reason",
    populations: populated,
    categories,
    ranking: categories.map((c) => ({ rank: c.rank, id: c.id, ratio: c.ratio, denominator: c.denominator, source: c.source })),
  };
}

function validate(payload, populations) {
  const failures = [];
  if (!payload || !Array.isArray(payload.populations)) return ["payload has no populations"];
  if (payload.populations.length !== 2) failures.push("expected exactly 2 populations");
  const ids = populations.map((p) => p.id);
  for (const id of ids) {
    const pop = payload.populations.find((p) => p.id === id);
    if (!pop) {
      failures.push(`missing population ${id}`);
      continue;
    }
    if (pop.rows.length !== 50) failures.push(`${id}: ${pop.rows.length} rows, expected 50`);
    if (new Set(pop.rows.map((r) => r.state)).size !== pop.rows.length) failures.push(`${id}: duplicate states`);
    for (const row of pop.rows) {
      if (!row.id || !row.state || !row.url) failures.push(`${id}: row missing id/state/url`);
      if (!row.readAt) failures.push(`${row.id}: no read date`);
      if (!["ok", "guarded", "unreached"].includes(row.status)) failures.push(`${row.id}: bad status ${row.status}`);
      if (!["yes", "no", "unknown"].includes(row.api?.verdict)) failures.push(`${row.id}: bad api verdict ${row.api?.verdict}`);
      if (!["allowed", "disallowed", "absent", "blocked", "unknown"].includes(row.robots?.verdict)) failures.push(`${row.id}: bad robots verdict ${row.robots?.verdict}`);
      if (!["reusable", "restricted", "unknown"].includes(row.reuse?.verdict)) failures.push(`${row.id}: bad reuse verdict ${row.reuse?.verdict}`);
      const sentence = row.reuse?.evidence?.sentence;
      if (!sentence) failures.push(`${row.id}: reuse has neither a quoted sentence nor "no statement found"`);
      if (row.reuse?.verdict === "reusable") {
        if (!row.reuse.evidence?.sentence || !row.reuse.evidence?.url || !row.reuse.evidence?.readAt) failures.push(`${row.id}: reusable without quote+url+date`);
        if (row.reuse.evidence.sentence === "no statement found") failures.push(`${row.id}: reusable backed by "no statement found"`);
      }
    }
    if (pop.counts.ok + pop.counts.guarded + pop.counts.unreached !== pop.rows.length) failures.push(`${id}: status counts do not sum`);
    const open = pop.rows.filter((r) => !guarded(r)).length;
    if (Math.abs(pop.guardedRatio - open / pop.rows.length) > 1e-9) failures.push(`${id}: guarded ratio does not match rows`);
  }
  if (!Array.isArray(payload.categories) || payload.categories.length !== 5) failures.push("expected five ranked categories");
  else {
    const ratios = payload.categories.map((c) => c.ratio);
    for (let i = 1; i < ratios.length; i++) if (ratios[i] > ratios[i - 1]) failures.push("categories are not ranked by guarded ratio");
  }
  return failures;
}

async function main() {
  const source = JSON.parse(readFileSync(POPULATIONS, "utf8"));
  if (args.includes("--review")) {
    // Offline: re-apply the evidence review to a payload already written, no new web requests.
    const existing = JSON.parse(readFileSync(OUT, "utf8"));
    const rows = existing.populations.flatMap((p) => p.rows);
    const payload = buildPayload(source.populations, rows);
    writeFileSync(OUT, JSON.stringify(payload, null, 2) + "\n");
    console.log(`breadth-probe --review: rewrote ${OUT} with ${rows.length} rows reviewed offline`);
    for (const c of payload.categories) console.log(`  #${c.rank} ${c.id}: ${(c.ratio * 100).toFixed(1)}% (${c.numerator}/${c.denominator}) ${c.source}`);
    return;
  }
  if (checkMode) {
    let payload;
    try {
      payload = JSON.parse(readFileSync(OUT, "utf8"));
    } catch (error) {
      console.error(`breadth-probe: cannot read ${OUT}: ${String(error).slice(0, 160)}`);
      process.exit(2);
    }
    const failures = validate(payload, source.populations);
    if (failures.length) {
      console.error(`breadth-probe --check: ${failures.length} failure(s)`);
      for (const f of failures.slice(0, 25)) console.error("  - " + f);
      process.exit(1);
    }
    console.log(`breadth-probe --check: 2×50 rows, ${payload.categories.length} categories ranked, valid`);
    return;
  }

  if (!refresh) {
    console.error("usage: node scripts/breadth-probe.mjs --refresh [--limit N] | --check");
    process.exit(2);
  }

  const robotsCache = new Map();
  const probed = [];
  let remaining = Number.isFinite(limit) ? limit : Infinity;
  for (const population of source.populations) {
    const take = Math.max(0, Math.min(population.rows.length, remaining));
    const rows = population.rows.slice(0, take);
    remaining -= rows.length;
    let done = 0;
    const queue = rows.slice();
    const workers = Array.from({ length: Math.min(6, queue.length) }, async () => {
      while (queue.length) {
        const row = queue.shift();
        const result = await probeRow(row, robotsCache);
        probed.push(result);
        done += 1;
        process.stderr.write(`\r${done}/${rows.length} ${row.id}`.padEnd(60));
      }
    });
    await Promise.all(workers);
    for (const row of population.rows.slice(take)) {
      probed.push({
        id: row.id, state: row.state, name: row.name, category: row.category, url: row.url,
        selection: row.selection, readAt: READ_AT, status: "unreached", httpStatus: null, finalUrl: row.url,
        note: "not reached inside the probe window (--limit)",
        api: { verdict: "unknown", evidence: { sentence: "no page body read", url: row.url, readAt: READ_AT } },
        robots: { verdict: "unknown", path: new URL(row.url).pathname || "/", robotsUrl: null, rule: "host not reached" },
        reuse: { verdict: "unknown", evidence: { sentence: "no statement found", url: row.url, readAt: READ_AT } },
      });
    }
  }
  process.stderr.write("\n");

  const payload = buildPayload(source.populations, probed);
  const failures = validate(payload, source.populations);
  if (failures.length) {
    console.error(`breadth-probe: ${failures.length} failure(s) after probing`);
    for (const f of failures.slice(0, 25)) console.error("  - " + f);
    process.exit(1);
  }
  writeFileSync(OUT, JSON.stringify(payload, null, 2) + "\n");
  console.log(`breadth-probe: wrote ${OUT}`);
  for (const c of payload.categories) console.log(`  #${c.rank} ${c.id}: ${(c.ratio * 100).toFixed(1)}% (${c.numerator}/${c.denominator}) ${c.source}`);
  console.log("  " + payload.populations.map((p) => `${p.id} ${(p.guardedRatio * 100).toFixed(1)}% (${p.counts.ok} ok, ${p.counts.guarded} guarded, ${p.counts.unreached} unreached)`).join(" · "));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

export { validate, guarded, ratioFor, reviewReuse };
