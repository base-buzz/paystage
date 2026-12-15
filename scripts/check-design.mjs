#!/usr/bin/env node
/**
 * Design lint — the five mistakes the admin Queue tab made, checked as a build gate (#1199).
 *
 * The failures this exists for were all visible in a rendered screenshot and invisible to the data tests:
 *
 *   1. a table cell holding a sentence instead of a value (> 40 characters);
 *   2. an enum column (gate, status, verdict, …) holding free prose instead of an enumerator;
 *   3. the same absence sentence repeated in more than one panel;
 *   4. a card with no title or no meta line;
 *   5. body text below 12px.
 *
 * A lane that wrote the layout reads the intent it had; a check reads the tree. This is the tree half —
 * the rendered screenshot half is the committed visual baseline in `docs/design/baselines/`, compared by
 * `scripts/check-visual.mjs`.
 *
 *   node scripts/check-design.mjs                 # the repo tree
 *   node scripts/check-design.mjs --root <dir>    # a fixture tree
 *   node scripts/check-design.mjs --json
 *
 * Exit 0 clean · 1 violation(s) · 2 unreadable tree.
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { baselineFilename, deriveVisualRoutes, VIEWPORTS } from "./visual-routes.mjs";

export const RULES = {
  tableCellLength: 40,
  bodyMinPx: 12,
};

const ENUM_HEADERS =
  /^(gate|status|state|verdict|ease|kind|outcome|decision|severity|result)$/i;

const ABSENCE =
  /\b(not configured|not available|unavailable|cannot be read|could not be read|can'?t be read|no data|not found|is empty|not connected|is closed|not reachable|unreachable|missing|unknown because|not live|no rows|never run|not measured|not captured|not recorded|not set|does not have)\b/i;

const PROSE_FIELD = /\.(reason|reasons|note|notes|detail|details|message|description|summary|explanation|text|raw|gate_reason|verdict_note)\b/;

const HIDDEN_CLASS = /\b(visually-hidden|sr-only|screen-reader-text)\b/;

const isJsx = (file) => /\.(tsx|jsx)$/i.test(file);
const isCss = (file) => /\.css$/i.test(file);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (isJsx(full) || isCss(full) || /\.html?$/i.test(full)) out.push(full);
  }
  return out;
}

/** Remove comments while leaving strings intact. */
export function stripComments(source) {
  let out = "";
  let quote = null;
  let escaped = false;
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (quote) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      // An apostrophe in JSX text ("doesn't") is not an opening quote. Only a quote in
      // expression position (after = ( [ { , : ? ! & | > or line start) starts a string.
      const prev = out.replace(/\s+$/, "").slice(-1);
      if (prev === "" || /[=([{,?:!&|>+;]/.test(prev)) {
        quote = ch;
      }
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end === -1 ? source.length : end + 2;
      out += source.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop;
      continue;
    }
    if (ch === "/" && next === "/") {
      const end = source.indexOf("\n", i + 2);
      const stop = end === -1 ? source.length : end;
      out += " ".repeat(stop - i);
      i = stop;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function lineAt(source, index) {
  return source.slice(0, Math.max(0, index)).split("\n").length;
}

function normaliseText(value) {
  return String(value).replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

/** Find the closing `>` of an opening JSX tag, respecting quotes and braces. */
function tagEnd(source, start) {
  let quote = null;
  let escaped = false;
  let brace = 0;
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "{") brace += 1;
    else if (ch === "}") brace = Math.max(0, brace - 1);
    else if (ch === ">" && brace === 0) return i;
  }
  return -1;
}

/** All opening tags in a TSX source: `{name, start, end, attrs, selfClosing}`. */
function openingTags(source) {
  const tags = [];
  let i = 0;
  while (i < source.length) {
    const lt = source.indexOf("<", i);
    if (lt === -1) break;
    const next = source[lt + 1];
    if (!next || !/[A-Za-z]/.test(next)) {
      i = lt + 1;
      continue;
    }
    const m = /^<([A-Za-z][\w.:-]*)/.exec(source.slice(lt));
    if (!m) {
      i = lt + 1;
      continue;
    }
    const end = tagEnd(source, lt);
    if (end === -1) break;
    const name = m[1];
    const raw = source.slice(lt, end + 1);
    const selfClosing = /\/\s*>$/.test(raw);
    tags.push({ name, start: lt, openEnd: end + 1, attrs: raw, selfClosing });
    i = end + 1;
  }
  return tags;
}

/** Balanced subtree for an opening tag, using its own tag name (nested same-name tags handled). */
function balancedSubtree(source, tag) {
  if (tag.selfClosing) return source.slice(tag.start, tag.openEnd);
  const re = new RegExp(`<(/?)${tag.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b[^>]*>`, "g");
  re.lastIndex = tag.openEnd;
  let depth = 1;
  let m;
  while ((m = re.exec(source))) {
    if (m[1] === "/") depth -= 1;
    else if (!/\/\s*>$/.test(m[0])) depth += 1;
    if (depth === 0) return source.slice(tag.start, m.index + m[0].length);
  }
  return source.slice(tag.start, Math.min(source.length, tag.openEnd + 400));
}

function attrValue(attrs, name) {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|\\{([^}]*)\\})`).exec(attrs);
  return m ? (m[1] ?? m[2] ?? m[3] ?? "") : null;
}

function classNames(attrs) {
  const cls = attrValue(attrs, "className") ?? attrValue(attrs, "class") ?? "";
  return cls.replace(/\$\{[^}]*\}/g, " ").split(/\s+/).filter(Boolean);
}

/** Visible static text inside a JSX fragment: text nodes and direct string-literal expressions. */
function staticText(fragment, source) {
  const withoutHidden = fragment
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<label\b[^>]*className\s*=\s*"[^"]*visually-hidden[\s\S]*?<\/label>/gi, " ");
  let out = "";
  let i = 0;
  while (i < withoutHidden.length) {
    if (withoutHidden[i] === "<") {
      const end = tagEnd(withoutHidden, i);
      if (end === -1) break;
      const raw = withoutHidden.slice(i, end + 1);
      if (HIDDEN_CLASS.test(attrValue(raw, "className") ?? "")) {
        const name = /^<([A-Za-z][\w.:-]*)/.exec(raw)?.[1];
        if (name && !/\/\s*>$/.test(raw)) {
          const close = withoutHidden.indexOf(`</${name}>`, end + 1);
          if (close !== -1) {
            i = close + name.length + 3;
            continue;
          }
        }
        i = end + 1;
        continue;
      }
      i = end + 1;
      continue;
    }
    if (withoutHidden[i] === "{") {
      // balanced braces
      let depth = 0;
      let quote = null;
      let escaped = false;
      let j = i;
      for (; j < withoutHidden.length; j += 1) {
        const ch = withoutHidden[j];
        if (quote) {
          if (escaped) escaped = false;
          else if (ch === "\\") escaped = true;
          else if (ch === quote) quote = null;
          continue;
        }
        if (ch === '"' || ch === "'" || ch === "`") {
          quote = ch;
          continue;
        }
        if (ch === "{") depth += 1;
        else if (ch === "}") {
          depth -= 1;
          if (depth === 0) break;
        }
      }
      const expr = withoutHidden.slice(i + 1, j).trim();
      // Only a bare string literal is static text; expressions are data the renderer formats.
      const lit = /^(["'])([^"'\\]*(?:\\.[^"'\\]*)*)\1$/.exec(expr);
      if (lit) out += `${lit[2]} `;
      i = j + 1;
      continue;
    }
    const next = withoutHidden.slice(i).search(/[<{]/);
    if (next === -1) {
      out += `${withoutHidden.slice(i)} `;
      break;
    }
    out += `${withoutHidden.slice(i, i + next)} `;
    i += next;
  }
  return normaliseText(out);
}

function extractTableCellFragments(source) {
  const out = [];
  const re = /<(td|th|TableCell|TableHead)\b([^>]*)>/g;
  let m;
  while ((m = re.exec(source))) {
    const name = m[1];
    const openStart = m.index;
    if (/\/\s*>$/.test(m[0])) continue;
    const attrText = m[2] ?? "";
    if (HIDDEN_CLASS.test(attrValue(`<${name} ${attrText}>`, "className") ?? "")) continue;
    const openEnd = m.index + m[0].length;
    const close = new RegExp(`</${name}\\s*>`, "g");
    close.lastIndex = openEnd;
    const endMatch = close.exec(source);
    if (!endMatch) continue;
    const fragment = source.slice(openStart, endMatch.index + endMatch[0].length);
    out.push({
      tag: name,
      start: openStart,
      end: endMatch.index + endMatch[0].length,
      attrs: attrText,
      inner: source.slice(openEnd, endMatch.index),
      fragment,
      line: lineAt(source, openStart),
    });
    re.lastIndex = Math.max(m.index + 1, openEnd);
  }
  return out;
}

function extractTableRows(source) {
  const tables = [];
  const tableRe = /<(table|Table)\b[^>]*>/g;
  let m;
  while ((m = tableRe.exec(source))) {
    const tagName = m[1];
    const openStart = m.index;
    const closeRe = new RegExp(`</${tagName}\\s*>`, "g");
    closeRe.lastIndex = m.index + m[0].length;
    const closeMatch = closeRe.exec(source);
    if (!closeMatch) continue;
    const body = source.slice(m.index + m[0].length, closeMatch.index);
    const headerRow = [];
    const thRe = /<(th|TableHead)\b[^>]*>([\s\S]*?)<\/\1\s*>/g;
    let th;
    while ((th = thRe.exec(body))) {
      if (headerRow.length < 20) headerRow.push(staticText(th[0], source));
    }
    const rows = [];
    const trRe = /<(tr|TableRow)\b[^>]*>([\s\S]*?)<\/\1\s*>/g;
    let tr;
    while ((tr = trRe.exec(body))) {
      const cells = [];
      const cellRe = /<(td|TableCell)\b[^>]*>([\s\S]*?)<\/\1\s*>/g;
      let cell;
      while ((cell = cellRe.exec(tr[2]))) {
        cells.push({
          inner: cell[2],
          fragment: cell[0],
          text: staticText(cell[0], source),
          line: lineAt(source, openStart + m[0].length + tr.index + cell.index),
        });
      }
      if (cells.length) rows.push({ cells, line: lineAt(source, openStart + m[0].length + tr.index) });
    }
    tables.push({ headers: headerRow, rows, line: lineAt(source, openStart), tag: `file ${lineAt(source, openStart)}` });
    tableRe.lastIndex = closeMatch.index + closeMatch[0].length;
  }
  return tables;
}

/** Collect string literals and JSX text chunks, with source positions. */
function textChunks(source) {
  const chunks = [];
  // Quoted / template literals on one line (template literals may span lines). Line-limited so an
  // apostrophe in JSX prose never pairs with one paragraphs later.
  const litRe = /"([^"\n]{12,})"|'([^'\n]{12,})'|`([^`]{12,})`/g;
  let m;
  while ((m = litRe.exec(source))) {
    const value = m[1] ?? m[2] ?? m[3] ?? "";
    if (value.includes("${")) continue;
    chunks.push({ value, index: m.index, line: lineAt(source, m.index), kind: "string" });
  }
  // JSX text nodes: the characters between an opening tag and the next < or {.
  for (const tag of openingTags(source)) {
    if (tag.selfClosing) continue;
    let i = tag.openEnd;
    let text = "";
    while (i < source.length && source[i] !== "<" && source[i] !== "{") {
      text += source[i];
      i += 1;
    }
    const cleaned = normaliseText(text);
    if (cleaned.length >= 12 && /[a-z]/i.test(cleaned) && !/[;=]\s*$/.test(cleaned)) {
      chunks.push({ value: cleaned, index: tag.openEnd, line: lineAt(source, tag.openEnd), kind: "jsx" });
    }
  }
  return chunks;
}
function isAbsenceSentence(value) {
  const text = normaliseText(value);
  return text.length >= 20 && ABSENCE.test(text) && /\s/.test(text);
}

function cardElements(source) {
  const cards = [];
  for (const tag of openingTags(source)) {
    if (!/^(div|section|article|li|a|Link)$/.test(tag.name)) continue;
    const attrCls = attrValue(tag.attrs, "className") ?? attrValue(tag.attrs, "class") ?? "";
    if (/[?]|&&|\+|\.map\b/.test(attrCls)) continue;
    const classes = classNames(tag.attrs);
    const isCard = classes.some((c) => c === "card" || c.endsWith("-card"));
    if (!isCard) continue;
    // A nested sub-element named *-card-* is not the card itself.
    const subtree = balancedSubtree(source, tag);
    const nestedTags = openingTags(subtree).slice(1);
    const text = staticText(subtree, source);
    const hasTitle =
      nestedTags.some((t) => /^h[1-6]$/i.test(t.name) || /(Head|Title|Heading)$/.test(t.name)) ||
      nestedTags.some((t) => classNames(t.attrs).some((c) => /(^|-)(title|heading|section)($|-)/i.test(c))) ||
      /\bdata-card-title\b/.test(subtree);
    const hasMeta =
      nestedTags.some((t) => classNames(t.attrs).some((c) => /(^|-)(meta|sub|note|hint|caption|as-of|window|scope|lead)($|-)/i.test(c))) ||
      /\bdata-(?:card-)?meta\b/.test(subtree) ||
      /<(p|dl|figcaption)\b/i.test(subtree);
    cards.push({
      line: lineAt(source, tag.start),
      classes,
      hasTitle,
      hasMeta,
      text: text.slice(0, 80),
    });
  }
  return cards;
}

function cssRules(source) {
  const clean = stripComments(source);
  // Custom properties for variable resolution.
  const vars = new Map();
  for (const m of clean.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;{}]+);/gi)) {
    if (!vars.has(m[1])) vars.set(m[1], m[2].trim());
  }
  const rules = [];
  // Walk block declarations; nested at-rules are flattened with their selectors.
  let i = 0;
  const stack = [];
  let selectorStart = 0;
  while (i < clean.length) {
    const open = clean.indexOf("{", i);
    if (open === -1) break;
    const selector = normaliseText(clean.slice(selectorStart, open));
    if (selector.startsWith("@") && !/^@(media|supports|layer|container)/i.test(selector)) {
      // keyframes etc — skip their contents
      let depth = 0;
      let j = open;
      for (; j < clean.length; j += 1) {
        if (clean[j] === "{") depth += 1;
        else if (clean[j] === "}") {
          depth -= 1;
          if (depth === 0) break;
        }
      }
      i = j + 1;
      selectorStart = i;
      continue;
    }
    let depth = 0;
    let j = open;
    for (; j < clean.length; j += 1) {
      if (clean[j] === "{") depth += 1;
      else if (clean[j] === "}") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    const body = clean.slice(open + 1, j);
    if (/@(media|supports|layer|container)/i.test(selector)) {
      stack.push({ selector, bodyStart: open + 1, bodyEnd: j });
      i = open + 1;
      selectorStart = i;
      continue;
    }
    if (!selector.includes(":root") && !selector.startsWith("@")) {
      rules.push({ selector, body: body.split(";")[0] === body.trim() ? "" : body, line: lineAt(clean, selectorStart) });
    }
    i = j + 1;
    selectorStart = i;
  }
  // Include nested rules inside media queries: re-scan each at-rule body.
  for (const block of stack) {
    const inner = clean.slice(block.bodyStart, block.bodyEnd);
    for (const m of inner.matchAll(/([^{}@][^{}]*)\{([^{}]*)\}/g)) {
      const sel = normaliseText(m[1]);
      if (!sel || sel.startsWith(":")) continue;
      rules.push({ selector: sel, body: m[2], line: lineAt(clean, block.bodyStart + m.index) });
    }
  }
  return { rules, vars };
}

function resolveFontPx(value, vars, depth = 0) {
  const raw = String(value ?? "").trim();
  const v = /^var\((--[a-z0-9-]+)\)$/i.exec(raw);
  if (v && depth < 5 && vars.has(v[1])) return resolveFontPx(vars.get(v[1]), vars, depth + 1);
  const px = /^(-?[\d.]+)px$/i.exec(raw);
  if (px) return Number(px[1]);
  const rem = /^(-?[\d.]+)rem$/i.exec(raw);
  if (rem) return Number(rem[1]) * 16;
  if (/^0$/.test(raw)) return 0;
  return null;
}

const LABEL_SELECTOR =
  /(badge|chip|eyebrow|label|meta|note|hint|sub|subtitle|head|caption|tag|status|legend|axis|monogram|role|kicker|topline|source|prov|flag|count|n\b|nav|menu|date|time|asof|track|field-label|unit|missing|empty|side|aside|chip|loop|bound|badge|token|kbd|code)/i;

function isBodySelector(selector) {
  return (
    /(^|[\s,>+~])(body|p|li|td|dd|blockquote|article|main)(\s|,|\{|$|:|\.|#|\[)/i.test(selector) ||
    /\.(lp-body|lp-lead|lp-prose|admin-lead|admin-dl\s+dd|prose|body)/i.test(selector)
  );
}

/** A key/value row (<th>…</th><td>…</td>) is a definition list, not a data table cell. */
function inDefinitionRow(source, index) {
  const trStart = source.lastIndexOf("<tr", index);
  if (trStart === -1) return false;
  const trEnd = source.indexOf("</tr>", index);
  const row = source.slice(trStart, trEnd === -1 ? index : trEnd);
  return /<th\b/.test(row);
}

/** The five checks over one file's source. */
export function lintFile(file, source, root) {
  const findings = [];
  const rel = root ? relative(root, file) || file : file;
  const clean = stripComments(source);
  if (isJsx(file)) {
    // 1 · table cell > 40 characters
    for (const cell of extractTableCellFragments(clean)) {
      if (cell.tag !== "th" && inDefinitionRow(clean, cell.start)) continue;
      const text = staticText(cell.fragment, clean);
      if (text.length > RULES.tableCellLength) {
        findings.push({
          rule: "table-cell-length",
          file: rel,
          line: cell.line,
          message: `table cell is ${text.length} characters (max ${RULES.tableCellLength}): "${text.slice(0, 60)}${text.length > 60 ? "…" : ""}"`,
        });
      }
    }

    // 2 · enum column holding free prose
    for (const table of extractTableRows(clean)) {
      table.headers.forEach((header, index) => {
        if (!ENUM_HEADERS.test(header)) return;
        for (const row of table.rows) {
          const cell = row.cells[index];
          if (!cell) continue;
          const text = cell.text;
          const proseText =
            text.length > 18 ||
            (/[.;]/.test(text) && text.length > 8) ||
            text.split(/\s+/).filter(Boolean).length > 2;
          const rawProseField = PROSE_FIELD.test(cell.inner);
          if (proseText || rawProseField) {
            findings.push({
              rule: "enum-column-prose",
              file: rel,
              line: cell.line,
              message: `enum column "${header}" holds free prose${text ? `: "${text.slice(0, 60)}"` : rawProseField ? " (raw prose field)" : ""}`,
            });
          }
        }
      });
    }

    // 3 · the same absence sentence in more than one panel
    const seen = new Map();
    for (const chunk of textChunks(clean)) {
      if (!isAbsenceSentence(chunk.value)) continue;
      const key = normaliseText(chunk.value).toLowerCase();
      const entry = seen.get(key) ?? [];
      entry.push({ line: chunk.line, kind: chunk.kind });
      seen.set(key, entry);
    }
    for (const [sentence, hits] of seen) {
      if (hits.length < 2) continue;
      findings.push({
        rule: "repeated-absence-sentence",
        file: rel,
        line: hits[1].line,
        message: `the same absence sentence appears ${hits.length} times: "${sentence.slice(0, 90)}"`,
      });
    }
    // A sentence defined once as a constant and rendered in two panels is still the same
    // absence copy repeated in more than one panel.
    for (const m of clean.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(["'`])([^"'`]{20,})\2/g)) {
      const [, name, , sentence] = m;
      if (!isAbsenceSentence(sentence)) continue;
      const uses = [...clean.matchAll(new RegExp(`\\{\\s*${name}\\s*\\}`, "g"))].length;
      if (uses >= 2) {
        findings.push({
          rule: "repeated-absence-sentence",
          file: rel,
          line: lineAt(clean, m.index),
          message: `absence constant ${name} is rendered in ${uses} panels: "${sentence.slice(0, 90)}"`,
        });
      }
    }

    // 4 · card with no title or no meta
    for (const card of cardElements(clean)) {
      if (!card.hasTitle) {
        findings.push({
          rule: "card-no-title",
          file: rel,
          line: card.line,
          message: `card (${card.classes.join(" ")}) has no title heading`,
        });
      }
      if (!card.hasMeta) {
        findings.push({
          rule: "card-no-meta",
          file: rel,
          line: card.line,
          message: `card (${card.classes.join(" ")}) has no meta line`,
        });
      }
    }

    // 5 · inline body text below 12px (CSS rules are checked separately)
    for (const tag of openingTags(clean)) {
      if (!/^(p|li|td|dd|body|article)$/i.test(tag.name)) continue;
      const style = attrValue(tag.attrs, "style") ?? "";
      const sm = /fontSize\s*:\s*["']?([^"',;}]+)/.exec(style);
      if (sm) {
        const raw = sm[1].trim();
        const px = /^[\d.]+$/.test(raw) ? Number(raw) : resolveFontPx(raw, new Map());
        if (px !== null && px < RULES.bodyMinPx) {
          findings.push({
            rule: "body-text-too-small",
            file: rel,
            line: lineAt(clean, tag.start),
            message: `<${tag.name}> body text is ${px}px (min ${RULES.bodyMinPx}px)`,
          });
        }
      }
      const classes = classNames(tag.attrs);
      for (const cls of classes) {
        const tm = /^text-\[([\d.]+)px\]$/.exec(cls);
        if (tm && Number(tm[1]) < RULES.bodyMinPx) {
          findings.push({
            rule: "body-text-too-small",
            file: rel,
            line: lineAt(clean, tag.start),
            message: `<${tag.name}> body text class ${cls} is ${tm[1]}px (min ${RULES.bodyMinPx}px)`,
          });
        }
      }
    }
  }

  if (isCss(file)) {
    const { rules, vars } = cssRules(clean);
    for (const rule of rules) {
      const declaration = /font-size\s*:\s*([^;]+)(?:;|$)/i.exec(rule.body);
      if (!declaration) continue;
      const value = declaration[1].trim().replace(/!important/i, "").trim();
      if (!/^(?:[\d.]+px|[\d.]+rem|var\()/i.test(value)) continue;
      const px = resolveFontPx(value, vars);
      if (px === null || px >= RULES.bodyMinPx) continue;
      if (!isBodySelector(rule.selector)) continue;
      if (LABEL_SELECTOR.test(rule.selector)) continue;
      findings.push({
        rule: "body-text-too-small",
        file: rel,
        line: rule.line,
        message: `body selector "${rule.selector.trim()}" is ${px}px (min ${RULES.bodyMinPx}px)`,
      });
    }
  }

  return findings;
}

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BASELINE_PATH = join(REPO_ROOT, "scripts/design-baseline.json");

function loadBaseline() {
  if (!existsSync(BASELINE_PATH)) return [];
  try {
    const parsed = JSON.parse(readFileSync(BASELINE_PATH, "utf8"));
    return Array.isArray(parsed.entries) ? parsed.entries : [];
  } catch {
    return [];
  }
}

function baselineKey(finding) {
  return `${finding.rule}|${finding.file}|${normaliseText(finding.message)}`;
}

export function lintDesign({ root, files, baseline = true } = {}) {
  const base = root ? resolve(root) : REPO_ROOT;
  const targets = files?.length
    ? files.map((f) => (f.startsWith("/") ? f : resolve(base, f)))
    : (() => {
        const consoleSrc = join(base, "apps/console/src");
        if (existsSync(consoleSrc)) return walk(consoleSrc);
        return walk(base);
      })();
  const existing = targets.filter((f) => existsSync(f) && statSync(f).isFile());
  if (existing.length === 0) throw new Error(`no UI source files found under ${base}`);
  const findings = [];
  for (const file of existing) {
    findings.push(...lintFile(file, readFileSync(file, "utf8"), base));
  }
  // Deduplicate exact messages while keeping order.
  const seen = new Set();
  let unique = findings.filter((f) => {
    const key = `${f.rule}:${f.file}:${f.line}:${f.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  // The pre-existing design debt is recorded once, by rule + file + message. The floor only
  // lowers: an entry not matching an existing violation stays visible in the baseline file but
  // does nothing; a new or altered violation is not in the file and fails.
  const allowed = baseline && (root === undefined || resolve(root) === REPO_ROOT) && !files?.length
    ? new Set(loadBaseline().map((e) => `${e.rule}|${e.file}|${normaliseText(e.message)}`))
    : new Set();
  const waived = unique.filter((f) => allowed.has(baselineKey(f)));
  unique = unique.filter((f) => !allowed.has(baselineKey(f)));
  // Every admin and property route carries a committed baseline screenshot (#1199). A route added
  // without one fails here before it can be merged, and the rendered comparison in check-visual
  // fails when its pixels move by more than 2%.
  if (baseline && (root === undefined || resolve(root) === REPO_ROOT) && !files?.length) {
    const baselineDir = join(REPO_ROOT, "docs/design/baselines");
    const manifestPath = join(baselineDir, "manifest.json");
    if (!existsSync(manifestPath)) {
      unique.push({ rule: "missing-visual-baseline", file: "docs/design/baselines/manifest.json", line: 1, message: "visual baseline manifest is missing" });
    } else {
      let manifest = null;
      try {
        manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
      } catch (error) {
        unique.push({ rule: "missing-visual-baseline", file: "docs/design/baselines/manifest.json", line: 1, message: `manifest is not valid JSON: ${error.message}` });
      }
      if (manifest) {
        const byId = new Map((manifest.routes ?? []).map((route) => [route.id, route]));
        for (const route of deriveVisualRoutes()) {
          const entry = byId.get(route.id);
          if (!entry) {
            unique.push({ rule: "missing-visual-baseline", file: "docs/design/baselines/manifest.json", line: 1, message: `route ${route.group}:${route.path} has no baseline entry` });
            continue;
          }
          for (const viewport of VIEWPORTS) {
            const file = baselineFilename(route, viewport);
            if (!existsSync(join(baselineDir, file))) {
              unique.push({ rule: "missing-visual-baseline", file: `docs/design/baselines/${file}`, line: 1, message: `route ${route.group}:${route.path} ${viewport.width}x${viewport.height} baseline image is missing` });
            }
          }
        }
      }
    }
  }
  return {
    checked: existing.length,
    findings: unique,
    waived: waived.length,
    violations: unique.length,
  };
}

function main(argv = process.argv.slice(2)) {
  const flag = (name) => {
    const i = argv.indexOf(`--${name}`);
    return i > -1 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : null;
  };
  const json = argv.includes("--json");
  const root = flag("root");
  try {
    if (argv.includes("--write-baseline") && !root) {
      const all = lintDesign({ baseline: false });
      const entries = all.findings.map(({ rule, file, line: _line, message }) => ({ rule, file, message }));
      writeFileSync(BASELINE_PATH, `${JSON.stringify({
        note: "Pre-existing design debt recorded by #1199. The floor only lowers: fix entries out; a new or altered violation is not in this file and fails the build.",
        entries,
      }, null, 2)}\n`);
      console.log(`design: wrote ${entries.length} baseline entr${entries.length === 1 ? "y" : "ies"} to ${relative(REPO_ROOT, BASELINE_PATH)}`);
      process.exitCode = 0;
      return;
    }
    const result = lintDesign({ root: root ?? undefined });
    if (json) {
      console.log(JSON.stringify(result, null, 2));
    } else if (result.violations === 0) {
      console.log(`design: ${result.checked} file(s) clean — table cells, enum columns, absence copy, cards and body text`);
    } else {
      console.error(`design: ${result.violations} violation(s) in ${result.checked} file(s)`);
      for (const f of result.findings) {
        console.error(`  ${f.file}:${f.line} [${f.rule}] ${f.message}`);
      }
      console.error("  Fix the layout/copy: the rendered consequence is the screenshot defect #1199 exists to stop.");
    }
    process.exitCode = result.violations === 0 ? 0 : 1;
  } catch (error) {
    console.error(`design: ${error.message}`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
