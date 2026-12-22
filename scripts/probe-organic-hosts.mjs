#!/usr/bin/env node
/**
 * Probe the organic-bar hosts' root pages for reachability and a contact channel (#1883).
 *
 *   node scripts/probe-organic-hosts.mjs [--input data/organic-hosts/bar-2026-12-20.json] [--out data/organic-hosts/probe-<date>.json] [--limit N]
 *
 * One GET per host root (`https://<host>/`, redirects followed, 9 s timeout, a normal
 * user-agent). Nothing is sent anywhere else and no form is submitted. A root that answers
 * < 400 is `serves`; anything else is `no-root` with its status kept. Signals are read from
 * the served body only, and each carries the URL it was read from:
 *
 *   mailto:       a `mailto:` address on the page
 *   x:            an x.com/twitter.com account (navigation verbs excluded)
 *   contact-page: the word "contact" on the page (R813's rule; a word, not a verified form)
 *   discord:      a discord.gg / discord.com/invite link
 */
import { readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i > -1 ? args[i + 1] : fallback;
};
const INPUT = arg("input", "data/organic-hosts/bar-2026-12-20.json");
const TODAY = new Date().toISOString().slice(0, 10);
const OUT = arg("out", `data/organic-hosts/probe-${TODAY}.json`);
const LIMIT = Number(arg("limit", Infinity));
const TIMEOUT_MS = 9_000;
const CONCURRENCY = 8;
const UA = "Mozilla/5.0 (compatible; PayStageResearch/1.0; +https://paystage.xyz)";

const RESERVED_X = new Set([
  "about", "account", "compose", "download", "en", "explore", "hashtag", "hashtags", "help",
  "home", "i", "intent", "jobs", "login", "logout", "messages", "notifications", "privacy",
  "search", "settings", "share", "signup", "tos", "trending",
]);

function readSignals(body, pageUrl) {
  const signals = [];
  const mail = /mailto:([\w.+-]+@[\w.-]+\.[a-z]{2,})/i.exec(body);
  if (mail) signals.push({ type: "mailto", value: `mailto:${mail[1]}`, url: pageUrl });
  const x = [...body.matchAll(/https?:\/\/(?:www\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})(?![A-Za-z0-9_/])/g)]
    .map((m) => m[1])
    .find((handle) => !RESERVED_X.has(handle.toLowerCase()));
  if (x) signals.push({ type: "x", value: `@${x}`, url: pageUrl });
  if (/contact/i.test(body)) signals.push({ type: "contact-page", value: "contact", url: pageUrl });
  const discord = /https?:\/\/(?:www\.)?discord\.(?:gg|com\/invite)\/([A-Za-z0-9-]+)/i.exec(body);
  if (discord) signals.push({ type: "discord", value: discord[0], url: pageUrl });
  return signals;
}

async function probe(host) {
  const rootUrl = `https://${host}/`;
  try {
    const res = await fetch(rootUrl, {
      redirect: "follow",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "user-agent": UA },
    });
    const serves = res.status < 400;
    const body = serves ? (await res.text()).slice(0, 2_000_000) : "";
    return {
      host,
      rootUrl,
      finalUrl: res.url || rootUrl,
      status: res.status,
      serves,
      signals: serves ? readSignals(body, res.url || rootUrl) : [],
    };
  } catch (error) {
    return { host, rootUrl, finalUrl: null, status: null, serves: false, error: String(error?.cause?.code ?? error?.name ?? error), signals: [] };
  }
}

const input = JSON.parse(readFileSync(INPUT, "utf8"));
const hosts = input.hosts.slice(0, LIMIT);
const rows = new Array(hosts.length);
let next = 0;
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    while (next < hosts.length) {
      const i = next++;
      rows[i] = await probe(hosts[i].host);
      process.stderr.write(`${i + 1}/${hosts.length} ${rows[i].host} ${rows[i].status ?? rows[i].error}\n`);
    }
  }),
);

const count = (predicate) => rows.filter(predicate).length;
const summary = {
  hosts: rows.length,
  serves: count((r) => r.serves),
  anySignal: count((r) => r.signals.length > 0),
  mailto: count((r) => r.signals.some((s) => s.type === "mailto")),
  x: count((r) => r.signals.some((s) => s.type === "x")),
  contactPage: count((r) => r.signals.some((s) => s.type === "contact-page")),
  discord: count((r) => r.signals.some((s) => s.type === "discord")),
  servesNoSignal: count((r) => r.serves && r.signals.length === 0),
  noRoot: count((r) => !r.serves),
};
const out = {
  schema: "paystage-organic-host-probe/v1",
  at: new Date().toISOString(),
  source: { input: INPUT, snapshot: input.snapshot },
  method: "one GET per host root (https://<host>/, redirects followed, 9 s timeout); signals read from a served body only; nothing sent",
  summary,
  rows,
};
writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify(summary));
console.error(`→ ${OUT}`);
