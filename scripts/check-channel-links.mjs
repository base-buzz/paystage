#!/usr/bin/env node
/**
 * Every outbound link in our own copy that points at PayStage or at one of our listings carries `?channel=<name>` (#1152).
 *
 * The channel parameter is what makes a directory rankable: a link we publish without it arrives at PayStage as
 * `unknown`, and an unknown call cannot be credited to the channel that sent it. The API accepts `?channel=` (and the
 * legacy `?from=` from #326) and stores it on `events.channel`; `/lab` reads it back by channel and by day.
 *
 * Scope — the copy a stranger reads, not internal research or generated snapshots:
 *   - root and package READMEs, `llms-install.md`, `starter/`, `docs/launch/` submissions and the seller-note template;
 *   - the repository's own client manifests and MCP registry `server.json` files;
 *   - the landing and Chinese landing link tables (`LogoBanner.tsx`, `page.tsx`, `zh/page.tsx`);
 *   - the generated integrations table and its JSON source.
 *
 * A URL is checked when it points at one of our properties or at one of our listing pages (Glama, mcp.so, LobeHub,
 * x402scan, npm @paystage/*, the GitHub repository, the MCP registry, Arcade). Third-party references (the x402
 * spec, Base, Coinbase docs, GitHub file links) are not channel links and are left alone.
 *
 * Markdown: fenced code blocks and inline code are stripped first, so an endpoint inside a command is not mistaken for
 * a link; then every https URL in the remaining prose is read. JSON: every string value that is an https URL. TSX:
 * every literal `href` attribute/field. The generated `.well-known` discovery files are excluded on purpose: they are
 * discovery documents served on our own host, not links we place on a channel.
 *
 *   node scripts/check-channel-links.mjs
 *
 * Exit 0 every channel link carries a valid `channel` · 1 a link is missing it or the value is invalid · 2 the tree
 * cannot be read.
 */
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The API's normalisation rule, repeated here so the guard rejects exactly what the server would drop. */
export const CHANNEL_TOKEN_RE = /^[a-z0-9._-]{1,32}$/;

const PROPERTY_HOSTS = new Set([
  "paystage.xyz",
  "api.paystage.xyz",
  "sepolia.api.paystage.xyz",
  "402board.com",
  "402board.xyz",
  "intel402.xyz",
  "the402pump.fun",
  "awatere.pages.dev",
  "vouchguard.app",
]);

const LISTING_PATHS = [
  // host (no www) -> path prefix/regex that identifies one of our listings
  { host: "registry.modelcontextprotocol.io", test: () => true },
  { host: "glama.ai", test: (p) => p.startsWith("/mcp/servers/base-buzz/paystage") },
  { host: "mcp.so", test: (p) => p.startsWith("/servers/paystage") || p.startsWith("/server/paystage") },
  { host: "lobehub.com", test: (p) => p === "/mcp/paystage" || p.startsWith("/mcp/paystage/") },
  { host: "x402scan.com", test: (p) => p.startsWith("/server/71d358eb") },
  { host: "npmjs.com", test: (p) => p.startsWith("/package/@paystage/") || p === "/org/paystage" },
  { host: "github.com", test: (p) => p === "/base-buzz/paystage" || p === "/base-buzz/paystage/" },
  { host: "arcade.dev", test: (p) => p === "" || p === "/" },
];

/** True when a URL is an outbound link to PayStage or one of our listings, so it must name a channel. */
export function isChannelLink(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  if (url.protocol === "http:") return false;
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (PROPERTY_HOSTS.has(host)) return true;
  const path = url.pathname.replace(/\/+$/, "") || "/";
  return LISTING_PATHS.some((entry) => entry.host === host && entry.test(path));
}

function trimUrl(raw) {
  // Strip sentence punctuation, never `!` or `?`: a channel token can end in punctuation a link legitimately carries,
  // and stripping it would turn an invalid token into a valid one (and hide the failure).
  return raw.replace(/[.,;:]+$/, "");
}

function urlsFromMarkdown(source) {
  // Code is not a link. Strip fences then inline spans, keeping the surrounding prose (and markdown link targets).
  const prose = source
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/<code>[\s\S]*?<\/code>/g, " ")
    .replace(/`[^`\n]*`/g, "");
  return [...prose.matchAll(/https?:\/\/[^\s)\]"'<>]+/g)].map((m) => trimUrl(m[0]));
}

function urlsFromJson(source, file) {
  let value;
  try {
    value = JSON.parse(source);
  } catch (error) {
    throw new Error(`${file}: not valid JSON — ${String(error instanceof Error ? error.message : error).slice(0, 80)}`);
  }
  const out = [];
  const walk = (node) => {
    if (typeof node === "string") {
      if (/^https?:\/\//.test(node)) out.push(node);
    } else if (Array.isArray(node)) {
      for (const item of node) walk(item);
    } else if (node && typeof node === "object") {
      for (const item of Object.values(node)) walk(item);
    }
  };
  walk(value);
  return out;
}

function urlsFromTsx(source) {
  const out = [];
  for (const match of source.matchAll(/\bhref\s*[=:]\s*["'](https?:\/\/[^"']+)["']/g)) out.push(match[1]);
  return out;
}

export function urlsInFile(file, source) {
  if (file.endsWith(".md")) return urlsFromMarkdown(source);
  if (file.endsWith(".json")) return urlsFromJson(source, file);
  if (file.endsWith(".tsx")) return urlsFromTsx(source);
  return [];
}

/** Check one in-memory copy of the tree. Pure over the map so the fixture test can break a single link. */
export function evaluateChannelLinks(files) {
  const problems = [];
  let checked = 0;
  for (const [file, source] of files) {
    let urls;
    try {
      urls = urlsInFile(file, source);
    } catch (error) {
      problems.push(String(error instanceof Error ? error.message : error));
      continue;
    }
    for (const raw of new Set(urls)) {
      if (!isChannelLink(raw)) continue;
      checked += 1;
      let url;
      try {
        url = new URL(raw);
      } catch {
        continue;
      }
      const channel = url.searchParams.get("channel");
      if (channel === null) {
        const legacy = url.searchParams.get("from");
        problems.push(
          legacy !== null
            ? `${file}: link carries legacy ?from=${legacy} but no ?channel= — ${raw}`
            : `${file}: link has no ?channel= — ${raw}`,
        );
        continue;
      }
      if (!CHANNEL_TOKEN_RE.test(channel.toLowerCase())) {
        problems.push(`${file}: channel ${JSON.stringify(channel)} is not a valid token ([a-z0-9._-]{1,32}) — ${raw}`);
      }
    }
  }
  return { problems, checked };
}

/** The copy surfaces this guard owns, resolved from the repo root. */
export function copyFiles(root) {
  const files = [
    "README.md",
    "README.zh-CN.md",
    "llms-install.md",
    "mcp.json",
    ".claude-plugin/plugin.json",
    ".cursor-plugin/plugin.json",
    "gemini-extension.json",
    "starter/README.md",
    "starter/cursor/mcp.json",
    "starter/claude-code/.mcp.json",
    "docs/integrations/README.md",
    "docs/state/integrations.json",
    "apps/console/src/components/LogoBanner.tsx",
    "apps/console/src/app/page.tsx",
    "apps/console/src/app/zh/page.tsx",
  ];
  const addGlob = (dir, predicate) => {
    const abs = join(root, dir);
    if (!existsSync(abs) || !statSync(abs).isDirectory()) return;
    for (const entry of readdirSync(abs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isFile() && predicate(entry.name)) files.push(join(dir, entry.name));
    }
  };
  addGlob("docs/launch", (name) => name.endsWith(".md"));
  addGlob("packages", () => false);
  const packages = join(root, "packages");
  if (existsSync(packages) && statSync(packages).isDirectory()) {
    for (const entry of readdirSync(packages, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory()) continue;
      for (const name of ["README.md", "server.json"]) {
        const rel = join("packages", entry.name, name);
        if (existsSync(join(root, rel))) files.push(rel);
      }
    }
  }
  return files.filter((rel) => {
    const abs = join(root, rel);
    return existsSync(abs) && statSync(abs).isFile();
  });
}

export function loadCopyFiles(root) {
  const files = new Map();
  for (const rel of copyFiles(root)) files.set(rel, readFileSync(join(root, rel), "utf8"));
  return files;
}

export function main() {
  if (!existsSync(join(ROOT, "README.md"))) {
    console.error(`check-channel-links: cannot read ${ROOT}`);
    process.exit(2);
  }
  let files;
  try {
    files = loadCopyFiles(ROOT);
  } catch (error) {
    console.error(`check-channel-links: cannot read copy — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
  const { problems, checked } = evaluateChannelLinks(files);
  if (problems.length > 0) {
    console.error("check-channel-links: FAIL");
    for (const message of problems.slice(0, 60)) console.error(`  - ${message}`);
    if (problems.length > 60) console.error(`  … and ${problems.length - 60} more`);
    process.exit(1);
  }
  console.log(`check-channel-links: ok — ${checked} outbound link(s) across ${files.size} copy file(s) carry ?channel=`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
