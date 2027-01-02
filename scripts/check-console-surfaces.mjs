#!/usr/bin/env node
/**
 * Verify the built console's machine-readable surfaces (used by #2098's shared check list).
 *
 * This is the same assertion both push/PR workflows used to run inline after building the
 * console: start `next start` on a free port, require `/`, `/console`, `/llms.txt`,
 * `/llms-full.txt`, `/.well-known/paystage.json` and `/api/build` to answer 200, and require
 * the manifest to carry holds_keys:false, a non-empty tools array and the MCP package version.
 *
 *   node scripts/check-console-surfaces.mjs
 *
 * Exit 0 all surfaces pass · 1 any surface failed or the server could not start · 2 cannot measure.
 *
 * **The input is the Next production build (2027-01-01).** `next start` only serves a built app:
 * without `apps/console/.next/BUILD_ID` it refuses to start, which this check used to report as
 * "the console server did not answer" — the same failure a genuinely broken page produces. In a
 * gate worktree where `console-build` has not run (or failed) the check cannot pass whatever the
 * change under test is, so an absent build is now exit 2 with the reason, and `ci/checks.json` marks
 * it `allowExit2` for local CI. deploy-console.yml and console-ci.yml run it after `console-build`,
 * where the build exists and a failed surface still fails.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const APP_DIR = join(ROOT, "apps", "console");

function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : null;
      server.close(() => (port ? resolvePort(port) : reject(new Error("could not pick a free port"))));
    });
  });
}

const nextBin = join(APP_DIR, "node_modules", ".bin", process.platform === "win32" ? "next.cmd" : "next");

function startServer(port) {
  const command = existsSync(nextBin) ? nextBin : "npx";
  const args = existsSync(nextBin) ? ["start", "-p", String(port)] : ["next", "start", "-p", String(port)];
  const child = spawn(command, args, {
    cwd: APP_DIR,
    env: process.env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  const collect = (chunk) => {
    output += chunk.toString();
    if (output.length > 16_000) output = output.slice(-16_000);
  };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);
  return { child, output: () => output };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = { child: null };
let stopped = false;
function signalServer(signal) {
  if (!server.child || server.child.exitCode !== null) return;
  try {
    server.child.kill(signal);
  } catch {
    /* already gone */
  }
}
async function stopServer() {
  if (stopped || !server.child) return;
  stopped = true;
  const child = server.child;
  signalServer("SIGTERM");
  await Promise.race([
    new Promise((resolveExit) => child.once("exit", resolveExit)),
    sleep(1_000),
  ]);
  if (child.exitCode === null) signalServer("SIGKILL");
}
process.on("exit", () => signalServer("SIGTERM"));
process.on("SIGINT", () => {
  signalServer("SIGTERM");
  process.exit(130);
});
process.on("SIGTERM", () => {
  signalServer("SIGTERM");
  process.exit(143);
});

async function main() {
  const buildId = join(APP_DIR, ".next", "BUILD_ID");
  if (!existsSync(buildId)) {
    console.error(`check-console-surfaces: expected the Next production build at ${buildId}`);
    console.error(
      "check-console-surfaces: cannot measure — no next build in this tree; the deploy-console workflow runs this check after console-build",
    );
    process.exit(2);
  }

  const port = await freePort();
  const started = startServer(port);
  server.child = started.child;
  const base = `http://127.0.0.1:${port}`;
  let up = false;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (started.child.exitCode !== null) break;
    try {
      const response = await fetch(`${base}/`, { redirect: "manual" });
      if (response.status < 500) {
        up = true;
        break;
      }
    } catch {
      /* not listening yet */
    }
    await sleep(500);
  }
  if (!up) {
    console.error("check-console-surfaces: the console server did not answer");
    console.error(started.output().trim().split("\n").slice(-12).join("\n"));
    await stopServer();
    process.exit(1);
  }

  const paths = ["/", "/console", "/llms.txt", "/llms-full.txt", "/.well-known/paystage.json", "/api/build"];
  let failed = false;
  for (const path of paths) {
    const response = await fetch(`${base}${path}`);
    if (response.status !== 200) {
      console.error(`FAIL ${path} -> ${response.status} (expected 200)`);
      failed = true;
      continue;
    }
    console.log(`ok   ${path} -> 200`);
  }

  const manifestResponse = await fetch(`${base}/.well-known/paystage.json`);
  if (manifestResponse.status !== 200) {
    failed = true;
  } else {
    try {
      const manifest = await manifestResponse.json();
      if (manifest.holds_keys !== false) {
        console.error("FAIL manifest must state holds_keys: false");
        failed = true;
      }
      if (!Array.isArray(manifest.tools) || manifest.tools.length === 0) {
        console.error("FAIL manifest lists no tools");
        failed = true;
      }
      if (!manifest.package_versions || !manifest.package_versions["@paystage/mcp"]) {
        console.error("FAIL manifest is missing package versions");
        failed = true;
      }
      if (!failed) {
        console.log(`ok   manifest: ${manifest.tools.length} tools, mcp@${manifest.package_versions["@paystage/mcp"]}`);
      }
    } catch (error) {
      console.error(`FAIL manifest is not readable JSON: ${error.message}`);
      failed = true;
    }
  }

  await stopServer();
  process.exit(failed ? 1 : 0);
}

main().catch(async (error) => {
  console.error(`check-console-surfaces: ${error instanceof Error ? error.message : String(error)}`);
  await stopServer();
  process.exit(1);
});
