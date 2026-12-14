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
 *  - the literal `null`, `undefined`, `NaN` or `[object Object]` in visible text;
 *  - a page that is suspiciously empty (no `expected` sentinel from the target list);
 *  - a JSON endpoint that does not parse.
 */
import { readFileSync, existsSync } from 'node:fs';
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
const JSON_OUT = process.argv.includes('--json');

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
const BAD = [/\bnull\b/i, /\bundefined\b/i, /\bNaN\b/, /\[object Object\]/];
const strip = (html) => html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/gi, ' ').replace(/\s+/g, ' ').trim();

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
      for (const re of BAD) {
        const m = text.match(re);
        if (m) r.problems.push(`visible "${m[0]}"${text.slice(Math.max(0, m.index - 40), m.index + 20).trim() ? ` near "${text.slice(Math.max(0, m.index - 40), m.index + 20).trim()}"` : ''}`);
      }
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
