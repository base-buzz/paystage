/**
 * Landing-file declarations: does a findings file say what population a number is over, and how
 * that population was obtained?
 *
 * R358 measured the corpus: 0 of 299 findings files carry a `## Sets` heading, while 25 of 34
 * sampled landing files state a population and its acquisition in a sentence. So the declaration
 * test reads the prose (and JSON), not a heading:
 *
 *   - a file passes when one clause names a population and how it was obtained ("probed 200 hosts
 *     sampled from the observatory capture");
 *   - an inherited set passes only when the declaring subject is named ("inherits the twelve valid
 *     payloads from R26"), and fails when it just says "inherited by reference";
 *   - a population named without an acquisition fails (the r53 shape: "3,681 is every seller with
 *     a settlement");
 *   - a JSON file with `population` and `method` values passes;
 *   - a file that declares `type: document-reading` or `type: template` has no population to
 *     declare, so it is skipped rather than failed (#1238).
 *
 * The whole file is read, including the opening tagline: R359 found five of nine files already
 * state their acquisition there, three lines above the line a one-line scan quoted.
 *
 * This is a declaration reader, not a population-count audit: it does not require a `## Sets`
 * block and it does not retro-fit the corpus.
 */

const EXEMPT_TYPES = new Set(["document-reading", "template"]);

/** A line declaring `type: document-reading` or `type: template` (front matter or metadata). */
const EXEMPT_TYPE_LINE =
  /^\s*(?:[-*>]\s*)?(?:\*\*|`)?["']?type["']?(?:\*\*|`)?\s*:\s*(?:\*\*|`)?\s*["']?(document-reading|template)["']?\s*(?:\*\*|`)?\s*$/im;

/** The exempt declaration type in a markdown body, or null. */
export function declaredType(body) {
  const match = EXEMPT_TYPE_LINE.exec(stripFences(body));
  return match ? match[1].toLowerCase() : null;
}

/** The exempt declaration type on a JSON object (top-level `type`), or null. */
export function declaredTypeOfJson(record) {
  if (record === null || typeof record !== "object" || Array.isArray(record)) return null;
  if (typeof record.type !== "string") return null;
  const value = record.type.trim().toLowerCase();
  return EXEMPT_TYPES.has(value) ? value : null;
}

const POPULATION_NOUN =
  "(?:hosts?|hostnames?|sellers?|payees?|providers?|rows?|responses?|responses?|files?|records?|" +
  "payloads?|pages?|listings?|addresses?|transactions?|transfers?|settlements?|endpoints?|" +
  "challenges?|wallets?|payers?|buyers?|entries?|items?|sites?|domains?|origins?|portals?|" +
  "members?|requests?|calls?|documents?|subjects?|markets?|counties?|jurisdictions?|offers?|" +
  "servers?|operators?|blocks?|tokens?|contracts?|chains?|probes?|datasets?|directories?|" +
  "registries?|states?)";

const COUNT = "\\d[\\d,]*(?:\\.\\d+)?";

/** A number beside a population noun, an explicit "population of", or "every/all/each <noun>". */
export function hasPopulation(sentence) {
  const text = String(sentence ?? "");
  if (new RegExp(`\\b${COUNT}\\s+(?:[A-Za-z][A-Za-z-]*\\s+){0,3}${POPULATION_NOUN}\\b`, "i").test(text)) return true;
  if (new RegExp(`\\b(?:population|sample|cohort|set)\\s+of\\s+${COUNT}\\b`, "i").test(text)) return true;
  if (new RegExp(`\\b(?:every|all|each)\\s+(?:[A-Za-z][A-Za-z-]*\\s+){0,2}${POPULATION_NOUN}\\b`, "i").test(text)) return true;
  return false;
}

const ACQUISITION_VERB =
  "probed?|fetched?|sampled?|scanned?|reads?|collected?|captured?|swept?|measured?|decoded?|" +
  "queried?|crawled?|enumerated?|downloaded?|requested?|listed?|counted?|checked?|walked?|" +
  "searched?|pulled?|drawn?|taken?|extracted?|parsed?|joined?|ranked?|filtered?|aggregated?|" +
  "reconciled?|derived?|compared?|found?";

const ACQUISITION_SOURCE =
  "\\b(?:from|via|using|through|by\\s+(?:probing|fetching|sampling|scanning|reading|querying|sweeping))\\b";

/** How the population was obtained: an acquisition verb or a source clause in the same sentence. */
export function hasAcquisition(sentence) {
  const text = String(sentence ?? "");
  if (new RegExp(`\\b(?:${ACQUISITION_VERB})\\b`, "i").test(text)) return true;
  if (new RegExp(ACQUISITION_SOURCE, "i").test(text)) return true;
  return false;
}

const INHERITANCE_CLAIM =
  /\binherits?\b|\binherited\b|\bby reference\b|\bfollows?\s+(?:from\s+)?R\d+\b|\bfollow-up to\b|\bsuccessor to\b/i;

/** An inheritance clause names its declaring subject when it cites an R-id, a path or a URL. */
export function namesDeclaringSubject(sentence) {
  const text = String(sentence ?? "");
  return /\bR\d+\b/.test(text) || /https?:\/\//i.test(text) || /(?:^|[\s`'"(])[\w.-]+\/[\w./-]+/.test(text);
}

function stripFences(body) {
  return String(body ?? "").replace(/^```[\s\S]*?^```/gm, " ");
}

/**
 * Split prose into clauses. Headings are skipped so a file's own R-number in its title never
 * counts as the declaring subject of an inherited set; within a paragraph, wrapped lines stay one
 * sentence, and sentences/semicolons form the clauses.
 */
export function clauses(body) {
  const blocks = [];
  let current = [];
  const flush = () => {
    if (current.length > 0) {
      blocks.push(current.join(" ").replace(/[ \t]+/g, " ").trim());
      current = [];
    }
  };
  for (const raw of stripFences(body).split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || /^#{1,6}\s+/.test(line) || /^---+$/.test(line)) {
      flush();
      continue;
    }
    current.push(line);
  }
  flush();
  return blocks
    .flatMap((block) => block.split(/(?<=[.!?])\s+|;\s+/))
    .map((clause) => clause.trim())
    .filter(Boolean);
}

/**
 * Read a markdown finding's declaration.
 * @returns {{ok: boolean, kind: "method"|"inherited"|"missing-subject"|"no-acquisition"|"no-population", why: string}}
 */
export function declarationOfMarkdown(body) {
  const exemptType = declaredType(body);
  if (exemptType) {
    return { ok: true, exempt: true, kind: "exempt", type: exemptType, why: `declares type: ${exemptType} — no population to declare` };
  }
  const list = clauses(body);
  const inherited = list.filter((clause) => INHERITANCE_CLAIM.test(clause));
  if (inherited.length > 0) {
    const named = inherited.find((clause) => namesDeclaringSubject(clause));
    if (named) return { ok: true, kind: "inherited", why: "inherited set names its declaring subject" };
    return {
      ok: false,
      kind: "missing-subject",
      why: `inherited set names no declaring subject: "${inherited[0]}"`,
    };
  }

  const populationClauses = list.filter((clause) => hasPopulation(clause));
  const declared = populationClauses.find((clause) => hasAcquisition(clause));
  if (declared) return { ok: true, kind: "method", why: "population and acquisition in one clause" };

  if (populationClauses.length > 0) {
    return {
      ok: false,
      kind: "no-acquisition",
      why: `population named without an acquisition: "${populationClauses[0]}"`,
    };
  }
  return { ok: false, kind: "no-population", why: "no population named" };
}

function findKey(value, key, seen = new Set()) {
  if (value === null || typeof value !== "object" || seen.has(value)) return null;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findKey(item, key, seen);
      if (found !== null) return found;
    }
    return null;
  }
  if (Object.prototype.hasOwnProperty.call(value, key)) {
    const found = value[key];
    if (typeof found === "string" && found.trim() !== "") return found;
    if (found !== null && typeof found === "object" && Object.keys(found).length > 0) return found;
  }
  for (const child of Object.values(value)) {
    const found = findKey(child, key, seen);
    if (found !== null) return found;
  }
  return null;
}

/**
 * Read a JSON finding's declaration: a non-empty `population` and a non-empty `method` value.
 * @returns {{ok: boolean, why: string}}
 */
export function declarationOfJson(body) {
  let record;
  try {
    record = JSON.parse(String(body ?? ""));
  } catch (error) {
    return { ok: false, why: `JSON is unreadable: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (record === null || typeof record !== "object") return { ok: false, why: "JSON is not an object" };
  const exemptType = declaredTypeOfJson(record);
  if (exemptType) {
    return { ok: true, exempt: true, kind: "exempt", type: exemptType, why: `declares type: ${exemptType} — no population to declare` };
  }
  const population = findKey(record, "population");
  const method = findKey(record, "method");
  if (population === null && method === null) return { ok: false, why: "JSON declares neither population nor method" };
  if (population === null) return { ok: false, why: "JSON has method but no population" };
  if (method === null) return { ok: false, why: "JSON has population but no method" };
  return { ok: true, why: "JSON declares population and method" };
}

/** Run the declaration reader over `{ path, body }` entries; `.json` is read as JSON, anything else as markdown. */
export function auditDeclarations(files = []) {
  const problems = [];
  let exempt = 0;
  for (const file of files) {
    const result = String(file.path).toLowerCase().endsWith(".json")
      ? declarationOfJson(file.body)
      : declarationOfMarkdown(file.body);
    if (result.exempt) {
      exempt += 1;
      continue;
    }
    if (!result.ok) problems.push({ file: file.path, kind: result.kind ?? "json", why: result.why });
  }
  return { checked: files.length - exempt, exempt, files: files.length, problems };
}
