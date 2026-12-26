/**
 * The watchtower's pure scan core (#1182).
 *
 * `scripts/watchtower-scan.mjs` owns the network and the database; this module owns the four
 * decisions that must be testable without either:
 *
 *   1. **semantic fragments, not pages.** `extractFragments()` keeps only the pricing block, the
 *      spec/version, changelog entries, the x402 dependency list, endpoints and (for tier 3) a
 *      member's presence. Navigation, timestamps and layout never enter a fragment, so a restyled
 *      page is not a change.
 *   2. **a snapshot is new only when the bytes are new.** The sha256 of the fetched bytes is the
 *      identity; equal sha means no snapshot, no diff and no event.
 *   3. **a first capture is a baseline, not a change.** Diffing against nothing would announce every
 *      fragment as an event, so the first snapshot writes zero changes.
 *   4. **classification follows provenance.** C is a third party's page and is never upgraded; A is
 *      a dependency, version/tag or changelog we fetched; everything else fetched from their own
 *      page is B.
 *
 * The diff is per fragment key, never per page, which is the row's "diff per semantic fragment" rule.
 */

import { createHash } from "node:crypto";

export const SCHEMA = "paystage-competitors-scan/v1";

/** The only fields a fragment diff may emit. A page-level blob is deliberately absent. */
export const FRAGMENT_FIELDS = Object.freeze([
  "dependency",
  "version",
  "changelog",
  "pricing",
  "endpoints",
  "spec",
]);

const MAX_EXCERPT = 300;
const MAX_CHANGELOG = 1_200;

/** A sha256 of exactly the bytes fetched, hex, lowercase. */
export function sha256Bytes(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Strip markup and decode the handful of entities that would otherwise split a phrase. */
export function normaliseText(input) {
  return String(input)
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function sortedUnique(values) {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))].sort();
}

function pricingBlock(text) {
  const patterns = [
    /\$\s?\d+(?:\.\d+)?(?:\s?(?:USD|USDC))?(?:\s?(?:per|\/)\s?(?:call|request|query|page|1k tokens))?/gi,
    /\b\d+(?:\.\d+)?\s?(?:USDC|USD)\b(?:\s?(?:per|\/)\s?(?:call|request|query|page))?/gi,
  ];
  const found = [];
  for (const pattern of patterns) for (const match of text.matchAll(pattern)) found.push(match[0].replace(/\s+/g, " ").toLowerCase());
  return found.length === 0 ? null : sortedUnique(found).join(" | ");
}

function versionBlock(text, json) {
  if (json && typeof json.version === "string") return `version ${json.version}`;
  const patterns = [
    /\bx402\s+(?:spec(?:ification)?\s+)?(?:version|v)\s*([0-9][0-9A-Za-z.-]*)/i,
    /\b(?:spec(?:ification)?|protocol)\s+(?:version|v)\s*([0-9][0-9A-Za-z.-]*)/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match) return `version ${match[1]}`;
  }
  return null;
}

function changelogBlock(text) {
  const match = /\b(?:changelog|change log|release notes|what'?s new)\b/i.exec(text);
  if (!match) return null;
  return text.slice(match.index, match.index + MAX_CHANGELOG).trim();
}

function endpointsBlock(text, json) {
  const found = [];
  if (json && typeof json.paths === "object" && json.paths !== null) {
    for (const path of Object.keys(json.paths)) found.push(path);
  }
  for (const match of text.matchAll(/https?:\/\/[^\s"'<>]+/g)) found.push(match[0]);
  for (const match of text.matchAll(/\/(?:api|v1|v2|x402)\/[A-Za-z0-9._~\-/]+/g)) found.push(match[0]);
  return found.length === 0 ? null : sortedUnique(found).join(" | ");
}

function x402Dependencies(json) {
  if (!json || typeof json !== "object") return null;
  const found = [];
  for (const section of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
    const deps = json[section];
    if (!deps || typeof deps !== "object") continue;
    for (const [name, version] of Object.entries(deps)) {
      if (/x402/i.test(name)) found.push(`${name}@${String(version)}`);
    }
  }
  return found.length === 0 ? null : sortedUnique(found).join(" | ");
}

function specBlock(text) {
  const match = /\bx402\s+(?:protocol\s+)?specification\b/i.exec(text);
  if (!match) return null;
  return text.slice(match.index, match.index + 800).trim();
}

/**
 * Extract the semantic fragments from one fetched body.
 *
 * @param {string} body      decoded response text (the bytes are hashed separately)
 * @param {{contentType?: string, competitor?: {tier?: number, member?: string}}} [options]
 * @returns {Record<string, string>}
 */
export function extractFragments(body, options = {}) {
  const raw = String(body ?? "");
  const text = normaliseText(raw);
  const contentType = options.contentType ?? "";
  let json = null;
  if (/json/i.test(contentType) || /^\s*[\[{]/.test(raw)) {
    try {
      json = JSON.parse(raw);
    } catch {
      json = null;
    }
  }

  const fragments = {};
  const pricing = pricingBlock(text);
  if (pricing) fragments.pricing = pricing;
  const version = versionBlock(text, json);
  if (version) fragments.version = version;
  const changelog = changelogBlock(text);
  if (changelog) fragments.changelog = changelog;
  const endpoints = endpointsBlock(text, json);
  if (endpoints) fragments.endpoints = endpoints;
  const dependency = x402Dependencies(json);
  if (dependency) fragments.dependency = dependency;
  const spec = specBlock(text);
  if (spec) fragments.spec = spec;

  // Tier 3 watches the Foundation roster for membership changes alone.
  if (options.competitor?.tier === 3 && options.competitor.member) {
    const member = options.competitor.member;
    fragments[`membership:${member}`] = text.toLowerCase().includes(member.toLowerCase()) ? "listed" : "not listed";
  }
  return fragments;
}

/** A short, human-readable excerpt; never the whole page. */
export function shortExcerpt(body) {
  const text = normaliseText(body);
  return text.length <= MAX_EXCERPT ? text : `${text.slice(0, MAX_EXCERPT - 1)}…`;
}

/** Classification follows provenance, not importance. A C page can never produce an A/B row. */
export function classifyChange(competitor, field) {
  if (competitor?.evidence_source === "third-party") return "C";
  if (field === "dependency" || field === "version" || field === "changelog" || field === "tag") return "A";
  return "B";
}

/**
 * The scanner's registry gate. The typed copy of this check lives in
 * `apps/console/src/lib/competitors.ts`; this one is the runtime guard for the CLI so a bad seed
 * fails the scan before anything is fetched. Both enforce the same four promises: cap 30, all three
 * tiers present, known cadences/properties, unique ids.
 */
export function assertRegistryShape(registry, cap = 30) {
  const errors = [];
  if (!registry || typeof registry !== "object") return ["registry is not an object"];
  const competitors = Array.isArray(registry.competitors) ? registry.competitors : null;
  if (!competitors) return ["registry.competitors is not an array"];
  const declaredCap = Number.isFinite(registry.cap) ? registry.cap : cap;
  if (declaredCap > cap) errors.push(`declared cap ${declaredCap} exceeds ${cap}`);
  if (competitors.length > Math.min(declaredCap, cap)) {
    errors.push(`${competitors.length} competitors exceed the cap of ${Math.min(declaredCap, cap)}`);
  }
  const cadences = new Set(["daily", "weekly", "monthly"]);
  const properties = new Set(["facilitator", "spec", "bazaar", "cdp", "wallet", "directory", "safety"]);
  const ids = new Set();
  const tiers = new Set();
  for (const competitor of competitors) {
    const at = competitor?.id ?? "(no id)";
    if (!competitor?.id) errors.push(`${at}: id missing`);
    else if (ids.has(competitor.id)) errors.push(`${at}: duplicate id`);
    else ids.add(competitor.id);
    if (!competitor?.host) errors.push(`${at}: host missing`);
    if (!competitor?.name) errors.push(`${at}: name missing`);
    if (![1, 2, 3].includes(competitor?.tier)) errors.push(`${at}: tier must be 1, 2 or 3`);
    else tiers.add(competitor.tier);
    if (!Array.isArray(competitor?.cadences) || competitor.cadences.length === 0) errors.push(`${at}: no cadence`);
    else for (const cadence of competitor.cadences) if (!cadences.has(cadence)) errors.push(`${at}: unknown cadence ${cadence}`);
    if (!Array.isArray(competitor?.properties) || competitor.properties.length === 0) errors.push(`${at}: no properties`);
    else for (const property of competitor.properties) if (!properties.has(property)) errors.push(`${at}: unknown property ${property}`);
    if (typeof competitor?.url !== "string" || !competitor.url.startsWith("https://")) errors.push(`${at}: url must be https`);
    if (competitor?.evidence_source !== "own" && competitor?.evidence_source !== "third-party") {
      errors.push(`${at}: evidence_source must be own or third-party`);
    }
    if (!["A", "B", "C"].includes(competitor?.evidence_grade)) errors.push(`${at}: evidence_grade must be A, B or C`);
    if (competitor?.tier === 3 && !competitor.member) errors.push(`${at}: tier-3 row needs member`);
  }
  for (const tier of [1, 2, 3]) if (!tiers.has(tier)) errors.push(`no tier ${tier} competitor`);
  return errors;
}

/** A per-fragment diff: only keys present in one side or with a different value. */
export function diffFragments(previous, next) {
  const before = previous ?? {};
  const after = next ?? {};
  const keys = sortedUnique([...Object.keys(before), ...Object.keys(after)]);
  const changes = [];
  for (const field of keys) {
    const oldValue = typeof before[field] === "string" ? before[field] : null;
    const newValue = typeof after[field] === "string" ? after[field] : null;
    if (oldValue === newValue) continue;
    changes.push({ field, before: oldValue, after: newValue });
  }
  return changes;
}

/**
 * Plan one run: which snapshots are new, and which change events to append.
 *
 * @param {object} input
 * @param {Array<object>} input.registry    validated competitors (only `active` are scanned)
 * @param {Map<string, object>} input.captures keyed by competitor id: { sha256, bytes, text, contentType, fetchedAt, url }
 * @param {Map<string, object>} input.latest   keyed by competitor id: { sha256, fragments, fetched_at, url }
 * @returns {{snapshots: Array<object>, changes: Array<object>, unchanged: string[], skipped: Array<{id: string, reason: string}>}}
 */
export function planRun({ registry, captures, latest, now }) {
  const snapshots = [];
  const changes = [];
  const unchanged = [];
  const skipped = [];

  for (const competitor of registry) {
    if (!competitor.active) continue;
    const capture = captures.get(competitor.id);
    if (!capture) {
      skipped.push({ id: competitor.id, reason: "no capture for this competitor" });
      continue;
    }

    const previous = latest.get(competitor.id) ?? null;
    const isNew = !previous || previous.sha256 !== capture.sha256 || previous.url !== capture.url;
    if (!isNew) {
      unchanged.push(competitor.id);
      continue;
    }

    const fragments = extractFragments(capture.text, { contentType: capture.contentType, competitor });
    snapshots.push({
      competitor_id: competitor.id,
      url: capture.url,
      sha256: capture.sha256,
      fetched_at: capture.fetchedAt,
      excerpt: shortExcerpt(capture.text),
      fragments,
    });

    // A first capture establishes the baseline. Announcing every fragment as a change would turn a
    // new competitor into a page of events on day one.
    if (!previous) continue;

    const seenAt = capture.fetchedAt ?? new Date(now).toISOString();
    for (const change of diffFragments(previous.fragments, fragments)) {
      changes.push({
        competitor_id: competitor.id,
        field: change.field,
        before: change.before,
        after: change.after,
        classification: classifyChange(competitor, change.field),
        evidence_url: capture.url,
        snapshot_sha: capture.sha256,
        seen_at: seenAt,
      });
    }
  }

  return { snapshots, changes, unchanged, skipped };
}
