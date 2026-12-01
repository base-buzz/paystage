#!/usr/bin/env node
/**
 * The intel402 copy in the console must match its source (#622).
 *
 * `apps/console/public/intel402-static/` is generated from `apps/intel402/` because the Worker serves those pages now. A copy that silently drifts is a site
 * that says one thing in the repo and another on the wire — so this runs in `ci-local` and exits 10 when the copy is stale.
 */
import { execFileSync } from "node:child_process";
try {
  const out = execFileSync("node", [new URL("./sync-intel402.mjs", import.meta.url).pathname, "--check"], { encoding: "utf8" });
  console.log(out.trim());
  process.exit(0);
} catch (error) {
  process.stderr.write(String(error.stdout ?? "") + String(error.stderr ?? ""));
  process.exit(10);
}
