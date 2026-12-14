#!/usr/bin/env node
/**
 * The pages, read the way a stranger reads them.
 *
 * On 2026-12-01 `/lab` rendered `versions producing traffic: 15538 ×null, 0.8.15 ×null` — a missing field printed raw into the
 * page. Every check we had looked at the *tree* (files present), the *queue* (rows filed) or *distribution* (npm vs tags); none
 * fetched a public page and read it. A page can be 200 OK and still be wrong, and that is the failure this catches.
 *
 *   node bin/check-live-pages.mjs            # human output
 *   node bin/check-live-pages.mjs --json
 *
 * Exit 0 all pages clean · 10 a page is broken · 2 unreadable config.
 *
 * What counts as broken:
 *  - a non-200 (or a 404 on a URL we publish ourselves);
 *  - the literal `undefined`, `NaN` or `[object Object]` in visible text;
 *  - a `null` rendered as a value — an element whose text is just `null`, or a `null` glued to a
 *    value symbol like `×null` or `price: null`. The word "null" inside an explanatory sentence is
 *    prose, not a broken page (#1986: state-of-x402 and 402board both explain a null field);
 *  - a page that is suspiciously empty (no `expected` sentinel from the target list);
 *  - a JSON endpoint that does not parse.
 */
import { readFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const BAD_STRICT = [/\bundefined\b/i, /\bNaN\b/, /\[object Object\]/];
const NULL_RE = /\bnull\b/gi;
const VALUE_SYMBOL = /[×:%$=|/\\[\]{}<>"']/;
const VOID_ELEMENTS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const INLINE_ELEMENTS = new Set(['a', 'abbr', 'b', 'bdi', 'bdo', 'br', 'button', 'cite', 'code', 'data', 'dfn', 'em', 'i', 'kbd', 'label', 'mark', 'option', 'q', 'rp', 'rt', 'ruby', 's', 'samp', 'select', 'small', 'span', 'strong', 'sub', 'sup', 'textarea', 'time', 'u', 'var', 'wbr']);

export const strip = (html) =>
  String(html)
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const decode = (text) =>
  text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#x27;|&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&[a-z]+;/gi, ' ');

function appendText(node, text) {
  if (!text) return;
  if (node.text && !/\s$/.test(node.text) && !/^\s/.test(text)) node.text += ' ';
  node.text += text;
}

/**
 * Visible text per element, so a value cannot borrow words from the cell next to it and a prose
 * sentence stays whole. Inline elements (code, span, strong…) are evaluated through their block
 * parent, which is how "<p>The value is <code>null</code> when …</p>" keeps its sentence.
 */
function visibleSegments(html) {
  const cleaned = String(html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  const root = { tag: '#root', text: '' };
  const stack = [root];
  const segments = [];
  const tagRe = /<\/?([a-zA-Z][\w:-]*)\b[^>]*>|[^<]+/g;
  let match;
  const pop = (node) => {
    const text = node.text.replace(/\s+/g, ' ').trim();
    if (text && node.tag !== '#root' && !INLINE_ELEMENTS.has(node.tag)) segments.push({ tag: node.tag, text });
    appendText(stack[stack.length - 1], text);
  };
  while ((match = tagRe.exec(cleaned))) {
    const token = match[0];
    const name = match[1]?.toLowerCase();
    if (name) {
      if (token.startsWith('</')) {
        for (let i = stack.length - 1; i > 0; i--) {
          if (stack[i].tag === name) {
            while (stack.length > i) pop(stack.pop());
            break;
          }
        }
      } else if (/\/>$/.test(token) || VOID_ELEMENTS.has(name)) {
        stack[stack.length - 1].text += ' ';
      } else {
        stack.push({ tag: name, text: '' });
      }
    } else if (!token.startsWith('<')) {
      stack[stack.length - 1].text += decode(token);
    }
  }
  while (stack.length > 1) pop(stack.pop());
  const rootText = root.text.replace(/\s+/g, ' ').trim();
  if (rootText) segments.push({ tag: '#root', text: rootText });
  return segments;
}

/** True when `null` at [start,end) is a word in an explanatory sentence rather than a printed value. */
function isProseNull(text, start, end) {
  let i = start - 1;
  while (i >= 0 && /\s/.test(text[i])) i--;
  let j = end;
  while (j < text.length && /\s/.test(text[j])) j++;
  const prev = i >= 0 ? text[i] : '';
  const next = j < text.length ? text[j] : '';
  if (VALUE_SYMBOL.test(prev) || VALUE_SYMBOL.test(next)) return false;
  const before = text.slice(Math.max(0, start - 80), start);
  const after = text.slice(end, Math.min(text.length, end + 80));
  if (!/[A-Za-z]{2,}[)\]}"'’.,;:!?\-–—]*\s*$/.test(before)) return false;
  if (/^[\s)\]}"'’.,;:!?\-–—(\[{]*[A-Za-z]{2,}/.test(after)) return true;
  // The sentence may end at the end of this element ("… rows (all null)").
  const wordsBefore = before.match(/[A-Za-z]{2,}/g) ?? [];
  return /^[\s)\]}"'’.,;:!?]*$/.test(after) && wordsBefore.length >= 3;
}

function problemFor(token, text, index) {
  const near = text.slice(Math.max(0, index - 40), index + 20).trim();
  return `visible "${token}"${near ? ` near "${near}"` : ''}`;
}

export function findBrokenTokens(body, { text = false } = {}) {
  const problems = [];
  const segments = text
    ? [{ tag: '#text', text: String(body).replace(/\s+/g, ' ').trim() }]
    : visibleSegments(body);
  let nullFound = false;
  for (const segment of segments) {
    for (const match of segment.text.matchAll(NULL_RE)) {
      if (!isProseNull(segment.text, match.index, match.index + match[0].length)) {
        problems.push(problemFor(match[0], segment.text, match.index));
        nullFound = true;
        break;
      }
    }
    if (nullFound) break;
  }
  for (const re of BAD_STRICT) {
    for (const segment of segments) {
      const match = segment.text.match(re);
      if (match) {
        problems.push(problemFor(match[0], segment.text, match.index));
        break;
      }
    }
  }
  return problems;
}

async function main() {
  const ROOT = process.cwd();
  const TARGETS = process.env.LIVE_PAGES || existsSync(`${ROOT}/docs/state/live-pages.json`)
    ? JSON.parse(readFileSync(`${ROOT}/docs/state/live-pages.json`, 'utf8'))
    : [
      { url: 'https://paystage.xyz/', expect: ['PayStage'] },
      { url: 'https://paystage.xyz/lab', expect: ['Discovery', 'Decision'] },
      { url: 'https://paystage.xyz/directory', expect: ['directory'] },
      { url: 'https://paystage.xyz/unclaimed', expect: ['Unclaimed-property screening', 'per query, never per hit'] },
      { url: 'https://paystage.xyz/status', expect: ['status'] },
      { url: 'https://vouchguard.app/', expect: ['VouchGuard'] },
      { url: 'https://intel402.xyz/', expect: ['intel402'] },
      { url: 'https://402board.com/', expect: ['board'] },
      { url: 'https://awatere.pages.dev/', expect: ['Awatere'] },
      { url: 'https://api.paystage.xyz/openapi.json', json: true },
      { url: 'https://paystage.xyz/llms.txt', text: true, expect: ['paystage'] },
    ];
  /**
   * #1068 moved `/backlog`, `/manifest` and `/mocks` to `admin.paystage.xyz`. This check reads public pages only, so a target under one
   * of those roots is either a dead promise (the marketing host answers 404) or an admin page fetched without a session (401). Either
   * way it does not belong in this list: fail on the configuration rather than reporting a gated page as a page defect.
   */
  const MOVED_DEV_ROOTS = ['/backlog', '/manifest', '/mocks'];
  const movedTargets = TARGETS.filter((t) => {
    try {
      const pathname = new URL(t.url).pathname;
      return MOVED_DEV_ROOTS.some((root) => pathname === root || pathname.startsWith(`${root}/`));
    } catch {
      return false;
    }
  });
  if (movedTargets.length > 0) {
    console.error(
      `live pages: ${movedTargets.length} target(s) name a dev root moved to admin (#1068) — ` +
        `${movedTargets.map((t) => t.url).join(', ')}. Remove them; the admin host needs a session and is not a live-pages target.`,
    );
    process.exit(2);
  }

  const JSON_OUT = process.argv.includes('--json');

  const results = [];
  for (const t of TARGETS) {
    const r = { url: t.url, ok: true, status: 0, problems: [] };
    try {
      // A transient blip is not a broken page: try twice, and only report what the second read also sees.
      let res;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          res = await fetch(t.url, { headers: { 'user-agent': 'paystage-pagecheck/1.0 (+https://paystage.xyz)' }, signal: AbortSignal.timeout(20000) });
          if (res.status === 200 || attempt === 1) break;
        } catch (e) { if (attempt === 1) throw e; }
        await new Promise((r) => setTimeout(r, 3000));
      }
      r.status = res.status;
      const body = await res.text();
      if (res.status === 401) {
        r.problems.push(
          "gated: 401 — this page is behind the dev-surface login (#682); add the operator session or remove it from the public list",
        );
      } else if (res.status !== 200) r.problems.push(`HTTP ${res.status}`);
      if (t.json) { try { JSON.parse(body); } catch { r.problems.push('JSON does not parse'); } }
      if (!t.json) {
        const text = t.text ? body : strip(body);
        r.problems.push(...findBrokenTokens(body, { text: Boolean(t.text) }));
        for (const want of t.expect ?? []) if (!text.toLowerCase().includes(want.toLowerCase())) r.problems.push(`missing expected text "${want}"`);
        if (text.length < 200) r.problems.push(`suspiciously empty (${text.length} chars)`);
      }
    } catch (e) { r.problems.push(`unreachable: ${e.name}`); }
    r.ok = r.problems.length === 0;
    results.push(r);
  }
  const broken = results.filter((r) => !r.ok);
  if (JSON_OUT) console.log(JSON.stringify({ checked: results.length, broken: broken.length, results }, null, 1));
  else {
    console.log(`live pages: ${results.length} checked · ${broken.length} broken`);
    for (const r of broken) console.log(`  BROKEN ${r.url} (${r.status}) — ${r.problems.join(' · ')}`);
  }
  process.exit(broken.length ? 10 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
