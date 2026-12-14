#!/usr/bin/env node
/**
 * `llms.txt` is the first thing an agent reads, and nothing was checking it (#465).
 *
 * The format is small enough to validate exactly: an H1 with the project name, one blockquote summary, H2 sections, and
 * link lists under them. We wrote the file and then told agents to read it — which is a claim about a file that nothing
 * parsed. A malformed one is worse than a missing one, because the agent gets a partial map and no error.
 *
 * Two extra assertions beyond the format, because they are the failure modes this site actually has:
 *   * every internal link must answer 200 from the **built** route table (a 404 in a map is a dead end);
 *   * the pages the site map calls canonical must be listed, so a new page cannot exist without being discoverable.
 *
 * Exit 0 clean · 1 malformed or a dead link · 2 the file is missing (which is a finding, not a pass).
 */
import { existsSync, readFileSync } from "node:fs";

/** Rendered from a route handler, so the words live in source; the check reads the same source the route serves. */
/** Both maps are checked (#465): the brand site got its own, and a check that covers one domain is half a check. */
const MAPS = [
  { route: "apps/console/src/app/llms.txt/route.ts", full: "apps/console/src/app/llms-full.txt/route.ts", app: "apps/console/src/app", label: "paystage.xyz" },
  { route: "apps/vouchguard/src/app/llms.txt/route.ts", full: null, app: "apps/vouchguard/src/app", label: "vouchguard.app" },
];

/** Canonical pages per site. Add to these lists when a page becomes canonical. */
const CANONICAL = {
  "paystage.xyz": ["/glossary", "/lab", "/lists", "/state-of-x402", "/try", "/docs", "/pricing", "/directory", "/unclaimed"],
  "vouchguard.app": ["/brand", "/pricing", "/ask", "/privacy", "/terms"],
};

/**
 * #1068 moved `/backlog`, `/manifest` and `/mocks` to `admin.paystage.xyz`, where they need the
 * operator session. A public map that lists one promises an agent a page that answers 404 on the
 * marketing host (or 401 on the admin one), so the map must not name it.
 */
const MOVED_DEV_ROOTS = ["/backlog", "/manifest", "/mocks"];

const problems = [];

for (const map of MAPS) {
  if (!existsSync(map.route)) {
    problems.push(`${map.label}: no /llms.txt route (${map.route}) — an agent landing there has only HTML`);
    continue;
  }
  if (map.full && !existsSync(map.full)) problems.push(`${map.label}: ${map.full} is missing — the full text is what an agent reads second`);

  /*
   * The route builds its body from template literals, so a full render is not available without running Next. What *is*
   * checkable is the structure of the literal: the H1, the blockquote, the H2 headings and the links are all in the source,
   * and a template is compiled from them in order. So this asserts on the source's own text.
   */
  const source = readFileSync(map.route, "utf8");
  const body = source.slice(source.indexOf("export function GET") >= 0 ? source.indexOf("export function GET") : source.indexOf("export const dynamic"));

  /**
   * #1068: a moved dev root in the public map is a promise the marketing host cannot keep. The
   * boundary check stops `/manifests` and `/backlogged` from counting as the root itself.
   */
  for (const root of MOVED_DEV_ROOTS) {
    const mentions = new RegExp(
      `(^|[\\s\`("'=])(?:https?:\\/\\/[^\\s\`)"']*)?${root}([/\\s\`)"'?]|$)`,
      "m",
    );
    if (mentions.test(body)) {
      problems.push(
        `${map.label}: names ${root}, a dev root moved to admin.paystage.xyz (#1068) — a public map must not list a private page`,
      );
    }
  }

  const h1 = body.match(/(?:^|[`\n])# ([^\n`]+)/m);
  if (!h1) problems.push(`${map.label}: no H1 — the first line must be \`# <project name>\``);
  else if (!/paystage|vouchguard/i.test(h1[1]) && !/^\$\{/.test(h1[1].trim())) problems.push(`${map.label}: the H1 is "${h1[1].slice(0, 40)}" — it should name the product`);

  if (!/^> .+/m.test(body)) problems.push(`${map.label}: no blockquote summary — the format requires one line under the H1`);

  const sections = [...body.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  if (sections.length < 2) problems.push(`${map.label}: only ${sections.length} H2 section(s) — a map with fewer than two is a stub`);

  const site = /paystage\.xyz/;
  const links = [
    ...body.matchAll(/\]\((https?:\/\/[^)\s]+|\/[^)\s]*)\)/g),
    ...body.matchAll(/(?:^|[\s(])(https?:\/\/(?:paystage\.xyz|vouchguard\.app)[^\s)`]*)/g),
    ...body.matchAll(/\$\{site\}(\/[\w./-]+)/g),
    /**
     * Paths written as inline code rather than links — \`/directory\` — because that is how the machine-readable section lists
     * endpoints. Without this branch a canonical page can be *mentioned* in the map and still reported as missing, which would be a
     * check failing on a true statement.
     */
  ]
    .map((m) => m[1])
    .filter((url) => !/^https?:/.test(url) || site.test(url) || /vouchguard\.app/.test(url));
  const paths = links.map((url) => url.replace(/^https?:\/\/[^/]+/, "").replace(/[.,)]$/, "") || "/");

  /**
   * Paths *mentioned* as inline code rather than linked, e.g. \`/directory\` in the machine-readable section. Only the canonical
   * check uses them: an inline-code path may be an endpoint on another host (`/health`, `/v1/public/status` are api.paystage.xyz),
   * so treating every one as a site route would fail the check on true statements — the failure mode that gets a check disabled.
   */
  const mentions = [...body.matchAll(/\\?`(\/[\w./-]+)\\?`/g)].map((m) => m[1].replace(/\/$/, ""));

  const routeExists = (path) => {
    const clean = path.replace(/[?#].*$/, "").replace(/\/$/, "");
    if (clean === "") return true;
    return [`${map.app}${clean}/page.tsx`, `${map.app}${clean}/page.ts`, `${map.app}${clean}.tsx`, `${map.app}${clean}/route.ts`].some((c) => existsSync(c));
  };
  for (const path of new Set(paths)) {
    if (path.startsWith("http")) continue;
    if (!routeExists(path)) problems.push(`${map.label}: link to ${path} has no route — a map with a dead end is worse than no map`);
  }

  /**
   * An empty section is a heading an agent reads and learns nothing from (#465). Its patch proposed a second script; the
   * assertion belongs here, where the map is already parsed.
   *
   * The body is inside a template literal, so the end of the map is the backtick-semicolon — **not** `$`, which under the `m` flag
   * matches every line end and silently produced seventeen false "empty section" reports on real content the first time this was
   * written.
   */
  for (const [, title, textContent] of body.matchAll(/^## (.+)$([\s\S]*?)(?=^## |\n`;)/gm)) {
    const meaningful = textContent.replace(/[\s`]+/g, "");
    if (meaningful === "") {
      problems.push(`${map.label}: the section "${title.trim()}" has no body — a heading with nothing under it is worse than no heading`);
    }
  }

  for (const page of CANONICAL[map.label] ?? []) {
    if (!new Set([...paths, ...mentions]).has(page)) problems.push(`${map.label}: the canonical page ${page} is not in the map — an agent will never find it`);
  }

  /**
   * #952: the backlog figures are counted from the committed mirror at render time and dated from the mirror, never
   * typed and never stamped with the build clock. The source check is the cheap half; `apps/console/tests/loop-counts.test.ts`
   * renders both routes and compares them to a fresh derivation. This one still matters: it runs before the build, on
   * every local gate, without the console's dependencies installed.
   */
  if (map.label === "paystage.xyz") {
    const countsLine = /^## Backlog status\n\n([^\n]+)/m.exec(body)?.[1] ?? "";
    if (!countsLine) {
      problems.push(`${map.label}: no "## Backlog status" line — the open and closed row counts are not published`);
    } else {
      if (!/\$\{loopCountsLine\(counts\)\}/.test(countsLine)) {
        problems.push(`${map.label}: the backlog line is not built from the derivation — a typed count drifts silently`);
      }
      if (/\b\d+\b/.test(countsLine)) {
        problems.push(`${map.label}: the backlog line contains a literal number — the counts must be derived, not typed`);
      }
    }
    if (!/@\/lib\/loop-counts/.test(source)) {
      problems.push(`${map.label}: llms.txt does not import the loop-counts derivation`);
    }
  }
}

if (problems.length > 0) {
  console.error(`llms-txt: ${problems.length} problem(s)`);
  for (const problem of problems) console.error("  " + problem);
  process.exit(1);
}
console.log(`llms-txt: ${MAPS.length} map(s) with an H1, a blockquote, non-empty sections, live links and their canonical pages`);
