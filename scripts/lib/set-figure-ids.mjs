/**
 * One id namespace for a set, shared by findings `## Sets` blocks and the page figure register (#1208).
 *
 * R354 measured that findings declared no sets and the page side (`PUBLISHED_FIGURES`) carried
 * coverage ids with no population/unit/window/source fields. Once both sides exist a number must
 * resolve to one id or the two will drift. The convention:
 *
 *   ## Sets
 *
 *   set: <count> <noun> — <source path/URL> · figure.<id> · population: <...> · unit: <...> · window: <...>
 *
 * - `figure.<id>` is the citation token; `<id>` is the id the figure register uses for the same number.
 *   The register may also key the entry by `figure.<id>`; both canonicalise to `<id>` so #1101's
 *   existing ids (`board.settlements7d`, `market.payees.count`, …) stay comparable without a rename.
 * - `population`, `unit`, `window` and `source` are the definition tuple. `source` sits immediately
 *   after the em dash so the older #1187 parser (`set: <count> <noun> — <source> · <definition>`)
 *   still reads the source from the same position.
 * - A findings file that has no `## Sets` block is outside this check (#1187 owns "a count must
 *   declare a set"); this check enforces the id namespace and definition agreement once a set is
 *   declared, and cross-checks the register once `figure-register.generated.json` exists.
 *
 * Kept as a pure module so the fixture suite can drive the exact rules through the CLI.
 */

/** Collapse whitespace so two spellings of the same definition compare equal. */
export function normalise(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

/** A source is a path or a URL — not a bare word and not a placeholder. */
export function validSource(source) {
  const s = normalise(source).replace(/^`|`$/g, "");
  if (!s || /^<.*>$/.test(s) || /^(?:tbd|todo|none|n\/a)$/i.test(s)) return false;
  if (/^https?:\/\//i.test(s)) return true;
  if (/\.(?:md|json|jsonl|csv|js|mjs|ts|tsx|html|txt|yaml|yml)$/i.test(s)) return true;
  return /^[\w.~@-]+(?:\/[\w.~@-]+)+/.test(s);
}

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** `figure.market.payees.count` → `market.payees.count`; `market.payees.count` → itself. */
export function canonicalId(raw) {
  const s = normalise(raw).replace(/^`|`$/g, "");
  return s.startsWith("figure.") ? s.slice("figure.".length) : s;
}

/** Is `<id>` a figure id in the shared namespace? */
export function validFigureId(raw) {
  const id = canonicalId(raw);
  return ID_RE.test(id) && !id.endsWith(".");
}

/** The declaration tuple. Order is fixed so the key is deterministic. */
export function definition(entry) {
  return {
    population: normalise(entry.population),
    unit: normalise(entry.unit),
    window: normalise(entry.window),
    source: normalise(entry.source),
  };
}

export function definitionKey(entry) {
  const d = definition(entry);
  return JSON.stringify([d.population, d.unit, d.window, d.source]);
}

export function describeDefinition(entry) {
  const d = definition(entry);
  return `population="${d.population}" unit="${d.unit}" window="${d.window}" source="${d.source}"`;
}

/** The text of the `## Sets` section, or null when the file has none. */
export function setsSection(body) {
  const sections = String(body ?? "").split(/^##\s+/m).slice(1);
  const section = sections.find((sec) => /^Sets\b/.test(sec));
  return section ? section.slice(section.indexOf("\n") + 1).trim() : null;
}

/**
 * Parse one `set:` line. The accepted shape is
 *
 *   set: <count> <noun> — <source> · figure.<id> · population: <p> · unit: <u> · window: <w>
 *
 * Segments after the source are order-independent; `source:` is accepted as an explicit override.
 * Returns `{ entry }` or `{ malformed, raw, line, why }`.
 */
function parseLine(raw, line) {
  const text = raw.trim().replace(/^[-*]\s*/, "");
  if (!/^set\s*:/i.test(text)) return null;
  const head = text.match(/^set\s*:\s*(\d[\d,]*(?:\.\d+)?)\s+([A-Za-z][A-Za-z-]*)\s+—\s+(.+)$/i);
  if (!head) return { malformed: true, raw: text, line, why: `malformed set entry (expected \`set: <count> <noun> — <source> · figure.<id> · population: … · unit: … · window: …\`)` };

  const parts = head[3].split(/\s+·\s+/).map((part) => part.trim()).filter(Boolean);
  let source = parts.shift() ?? "";
  let figureId = null;
  let population = null;
  let unit = null;
  let window = null;
  const extra = [];

  for (const part of parts) {
    const clean = part.replace(/^`|`$/g, "").trim();
    const fig = clean.match(/^figure\.([A-Za-z0-9][A-Za-z0-9._-]*)$/);
    if (fig) { figureId = clean; continue; }
    const field = part.match(/^(population|unit|window|source)\s*:\s*(.+)$/i);
    if (field) {
      const value = field[2].trim();
      if (field[1].toLowerCase() === "population") population = value;
      else if (field[1].toLowerCase() === "unit") unit = value;
      else if (field[1].toLowerCase() === "window") window = value;
      else source = value;
      continue;
    }
    extra.push(part);
  }

  const entry = {
    count: Number(head[1].replace(/,/g, "")),
    countText: head[1],
    noun: head[2],
    raw: text,
    line,
    source: normalise(source).replace(/^`|`$/g, ""),
    figureId,
    id: figureId ? canonicalId(figureId) : null,
    population: population === null ? null : normalise(population),
    unit: unit === null ? null : normalise(unit),
    window: window === null ? null : normalise(window),
    extra,
  };

  if (!figureId) return { malformed: true, raw: text, line, why: "set entry declares no `figure.<id>` id" };
  if (!validFigureId(figureId)) return { malformed: true, raw: text, line, why: `set entry has an invalid figure id "${figureId}"` };
  for (const field of ["population", "unit", "window"]) {
    if (typeof entry[field] !== "string" || entry[field] === "") {
      return { malformed: true, raw: text, line, why: `set entry for ${figureId} has no ${field}` };
    }
  }
  if (!entry.source) return { malformed: true, raw: text, line, why: `set entry for ${figureId} has no source` };
  if (!validSource(entry.source)) return { malformed: true, raw: text, line, why: `set entry for ${figureId} has an invalid source "${entry.source}"` };
  return { entry };
}

/**
 * Parse every `set:` line in a findings file's `## Sets` block.
 * Returns `null` when there is no block, otherwise `{ entries, malformed }`.
 */
export function parseSets(body) {
  const section = setsSection(body);
  if (section === null) return null;
  const entries = [];
  const malformed = [];
  section.split("\n").forEach((raw, index) => {
    const parsed = parseLine(raw, index + 1);
    if (!parsed) return;
    if (parsed.malformed) malformed.push(parsed);
    else entries.push(parsed.entry);
  });
  return { entries, malformed };
}

/** Register entries from a decoded register (accepts `{figures: […]}` or a bare array). */
export function registerEntries(register) {
  if (Array.isArray(register)) return register;
  if (register && Array.isArray(register.figures)) return register.figures;
  return null;
}

/**
 * Audit findings declarations and, when present, the page figure register.
 *
 * @param {object} input
 * @param {{path: string, body: string}[]} input.findings
 * @param {object|object[]|null} [input.register]
 * @returns {{problems: string[], declarations: number, registerPresent: boolean}}
 */
export function auditSetFigureIds({ findings = [], register = null }) {
  const problems = [];
  const valid = [];
  let malformedCount = 0;

  for (const file of findings) {
    const parsed = parseSets(file.body);
    if (parsed === null) continue;
    for (const bad of parsed.malformed) {
      malformedCount++;
      problems.push(`${file.path}:${bad.line}: ${bad.why}`);
    }
    for (const entry of parsed.entries) {
      valid.push({ ...entry, path: file.path });
    }
  }

  /** id → first declaration with that definition; a later different tuple is a conflict. */
  const byId = new Map();
  for (const entry of valid) {
    const prior = byId.get(entry.id);
    if (!prior) { byId.set(entry.id, entry); continue; }
    if (definitionKey(prior) !== definitionKey(entry)) {
      problems.push(
        `${entry.figureId} carries two definitions across files: ` +
          `${prior.path}:${prior.line} says ${describeDefinition(prior)}; ` +
          `${entry.path}:${entry.line} says ${describeDefinition(entry)}`,
      );
    }
  }

  const entries = registerEntries(register);
  const registerPresent = entries !== null;
  if (register !== null && entries === null) {
    problems.push("the figure register is not an object with a figures array (or an array of entries)");
    return { problems, declarations: valid.length, registerPresent: false };
  }

  if (registerPresent) {
    const registered = new Map();
    for (const raw of entries) {
      if (!raw || typeof raw !== "object") { problems.push("figure register contains a non-object entry"); continue; }
      if (typeof raw.id !== "string" || !validFigureId(raw.id)) {
        problems.push(`figure register entry has an invalid id "${String(raw.id ?? "")}"`);
        continue;
      }
      const id = canonicalId(raw.id);
      const entry = {
        id,
        figureId: `figure.${id}`,
        rawId: raw.id,
        population: raw.population,
        unit: raw.unit,
        window: raw.window,
        source: raw.source,
      };
      for (const field of ["population", "unit", "window", "source"]) {
        if (typeof entry[field] !== "string" || normalise(entry[field]) === "") {
          problems.push(`figure register entry "${raw.id}" has no ${field}`);
        }
      }
      const prior = registered.get(id);
      if (!prior) { registered.set(id, entry); continue; }
      if (definitionKey(prior) !== definitionKey(entry)) {
        problems.push(
          `figure.${id} carries two definitions in the figure register: ` +
            `"${prior.rawId}" says ${describeDefinition(prior)}; "${entry.rawId}" says ${describeDefinition(entry)}`,
        );
      }
    }

    for (const [id, declared] of byId) {
      const reg = registered.get(id);
      if (!reg) {
        problems.push(`${declared.figureId} declared in ${declared.path}:${declared.line} is absent from the figure register`);
        continue;
      }
      if (definitionKey(reg) !== definitionKey(declared)) {
        problems.push(
          `${declared.figureId} carries two definitions across files: ` +
            `${declared.path}:${declared.line} says ${describeDefinition(declared)}; ` +
            `the figure register says ${describeDefinition(reg)}`,
        );
      }
    }
  }

  return { problems, declarations: valid.length, registerPresent };
}
