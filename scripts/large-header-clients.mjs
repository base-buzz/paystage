#!/usr/bin/env node
/**
 * Does a 9.9 KB response header survive the client our users actually run? (#587)
 *
 * The x402 challenge travels in a response header (`Payment-Required`). Cloudflare passes about 9,925 bytes of header intact, so the edge is not the
 * question — the **client** is, and a truncated header turns a valid challenge into an unparseable one while looking like a server fault.
 *
 *   node scripts/large-header-clients.mjs              # every client available here
 *   node scripts/large-header-clients.mjs --bytes 4096
 *
 * Exit 0 every available client round-tripped the header · 10 one truncated or errored · 2 the server could not start.
 *
 * ## The bug this script shipped with, kept because it is the interesting part
 *
 * The first version answered with a local server and then called `execFileSync("curl", …)`. That **deadlocks**: a synchronous child process blocks the
 * event loop, so the server in the same process can never write the response the child is waiting for. `fetch` and `axios` worked (they are asynchronous
 * and yield), `curl` and python hung forever — and the whole script looked broken rather than the one line that was. Every external call here is
 * asynchronous for that reason, and the header value carries a marker at the end so truncation is visible rather than merely shorter.
 */
import { createServer, request } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";

const run = promisify(execFile);
const require = createRequire(import.meta.url);

const bytesArg = process.argv.indexOf("--bytes");
const BYTES = bytesArg > 0 ? Number(process.argv[bytesArg + 1]) : 9_925;

/** A marker at the end, so a truncated copy is visibly wrong and not just shorter. */
const value = `${"a".repeat(Math.max(0, BYTES - 7))}ENDMARK`;

const server = createServer((req, res) => {
  res.setHeader("Payment-Required", value);
  res.writeHead(200, { "content-type": "application/json" });
  res.end('{"ok":true}');
});

await new Promise((resolve, reject) => server.listen(0, "127.0.0.1", resolve).on("error", reject));
const url = `http://127.0.0.1:${server.address().port}/`;
const rows = [];

const judge = (client, version, got, error) => {
  const ok = typeof got === "string" && got === value;
  rows.push({
    client,
    version,
    bytes: typeof got === "string" ? got.length : 0,
    ok,
    note: error ? String(error).slice(0, 70) : ok ? "intact" : `truncated (${typeof got === "string" ? got.length : 0} of ${value.length})`,
  });
};

// 1. undici via the global fetch — what an x402 client in Node uses today.
try {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  judge("undici (fetch)", process.version, res.headers.get("payment-required"));
} catch (error) {
  judge("undici (fetch)", process.version, null, error.message);
}

// 2. node:http, the low-level path a custom client takes.
await new Promise((resolve) => {
  const req = request(url, { timeout: 15_000 }, (res) => {
    judge("node:http", process.version, res.headers["payment-required"]);
    res.resume();
    resolve();
  });
  req.on("timeout", () => { judge("node:http", process.version, null, "timeout"); req.destroy(); resolve(); });
  req.on("error", (error) => { judge("node:http", process.version, null, error.message); resolve(); });
  req.end();
});

// 3. axios, if it is installed — many MCP clients ship it.
try {
  const axios = require("axios");
  const res = await axios.get(url, { timeout: 15_000, validateStatus: () => true });
  judge("axios", axios.VERSION ?? "unknown", res.headers["payment-required"]);
} catch (error) {
  if (error?.code === "MODULE_NOT_FOUND") judge("axios", "not installed", null, "skipped");
  else judge("axios", "unknown", null, error.message);
}

// 4. curl, the shell path.
try {
  const version = (await run("curl", ["--version"])).stdout.split(" ")[1];
  const { stdout } = await run("curl", ["-sS", "-D", "-", "-o", "/dev/null", "--max-time", "15", url], { maxBuffer: 1 << 22 });
  judge("curl", version, /^payment-required:\s*(.*)$/im.exec(stdout)?.[1]?.trim());
} catch (error) {
  if (error?.code === "ENOENT") judge("curl", "not installed", null, "skipped");
  else judge("curl", "unknown", null, error.stderr || error.message);
}

// 5. python — stdlib urllib, because `requests` is often absent and adding a dependency to answer a question about dependencies is absurd.
try {
  const version = (await run("python3", ["--version"])).stdout.trim().replace("Python ", "");
  const script = `
import urllib.request, sys
req = urllib.request.Request(${JSON.stringify(url)})
with urllib.request.urlopen(req, timeout=15) as r:
    sys.stdout.write(r.headers.get("Payment-Required") or "")
`;
  const { stdout } = await run("python3", ["-c", script], { maxBuffer: 1 << 22 });
  judge("python urllib", version, stdout);
} catch (error) {
  if (error?.code === "ENOENT") judge("python urllib", "not installed", null, "skipped");
  else judge("python urllib", "?", null, error.stderr || error.message);
}

server.close();

/**
 * The result is committed, so the page can show what the run measured instead of what the script would measure if it ran on the reader's machine. The
 * date travels with it: a client matrix is true of the versions in it and nothing else.
 */
const snapshot = {
  measuredAt: new Date().toISOString().slice(0, 10),
  headerBytes: value.length,
  marker: "a header value ending ENDMARK, so truncation is visible rather than merely shorter",
  clients: rows.map((r) => ({ client: r.client, version: r.version, bytes: r.bytes, intact: r.ok, note: r.ok ? undefined : r.note })),
};
writeFileSync(new URL("../apps/console/src/lib/header-clients.generated.json", import.meta.url), JSON.stringify(snapshot, null, 2) + "\n");

const width = Math.max(...rows.map((r) => r.client.length));
console.log(`\nheader of ${BYTES.toLocaleString("en-US")} bytes (${value.length} chars), ${rows.length} client(s)\n`);
for (const r of rows) console.log(`${r.client.padEnd(width)}  ${String(r.version).padEnd(12)}  ${String(r.bytes).padStart(6)}  ${r.ok ? "intact" : r.note}`);
console.log("");
process.exit(rows.every((r) => r.ok) ? 0 : 10);
