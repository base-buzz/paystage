#!/usr/bin/env node
/**
 * Tell Bing / Yandex / Seznam (and any IndexNow consumer) that 402board.com's pages exist — without a Search Console login.
 *
 *   node scripts/indexnow-submit.mjs [--site https://402board.com] [--dry-run]
 *
 * The key is public by design: IndexNow requires the key to be served at `<host>/<key>.txt`, so the key file lives in
 * `apps/console/public/<key>.txt` and is committed. The script reads the site's own sitemap for the URL list, so the
 * submitted URLs are the ones the site advertises (never a hand-typed list).
 *
 * Exit 0 accepted (200/202) · 1 rejected · 2 unreadable key/sitemap.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = join(ROOT, "apps", "console", "public");
const args = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : fallback;
};
const site = flag("site", "https://402board.com").replace(/\/+$/, "");
const host = new URL(site).host;
const dry = args.includes("--dry-run");

const keyFile = readdirSync(PUBLIC).find((name) => /^[0-9a-f]{32}\.txt$/.test(name));
if (!keyFile) {
  console.error("indexnow-submit: no 32-hex key file in apps/console/public");
  process.exit(2);
}
const key = readFileSync(join(PUBLIC, keyFile), "utf8").trim();
if (!key) {
  console.error("indexnow-submit: the key file is empty");
  process.exit(2);
}

let xml;
try {
  const res = await fetch(`${site}/sitemap.xml`, { headers: { "user-agent": "PayStage-IndexNow/1.0" }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`sitemap HTTP ${res.status}`);
  xml = await res.text();
} catch (error) {
  console.error(`indexnow-submit: cannot read ${site}/sitemap.xml — ${String(error.message).slice(0, 120)}`);
  process.exit(2);
}
const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => decodeURIComponent(m[1].trim())).filter((u) => u.startsWith(site));
if (urls.length === 0) {
  console.error("indexnow-submit: the sitemap lists no URLs for this site");
  process.exit(2);
}
const body = { host, key, keyLocation: `${site}/${keyFile}`, urlList: urls };
if (dry) {
  console.log(JSON.stringify({ ...body, urlList: `${urls.length} URLs (dry run)` }, null, 1));
  process.exit(0);
}
const res = await fetch("https://api.indexnow.org/indexnow", {
  method: "POST",
  headers: { "content-type": "application/json; charset=utf-8" },
  body: JSON.stringify(body),
  signal: AbortSignal.timeout(25_000),
});
console.log(`indexnow-submit: HTTP ${res.status} for ${urls.length} URLs on ${host}; key at ${site}/${keyFile}`);
process.exit(res.status === 200 || res.status === 202 ? 0 : 1);
